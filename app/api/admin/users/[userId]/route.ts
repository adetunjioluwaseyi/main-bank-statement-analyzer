import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getPool, withMysqlTransaction } from "@/lib/mysql";
import { getRequestIp } from "@/lib/server-session";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

function isMysqlError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

async function getTargetId(context: RouteContext): Promise<number | null> {
  const { userId } = await context.params;
  const id = Number(userId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const targetId = await getTargetId(context);
    if (targetId === null) {
      return NextResponse.json({ message: "Invalid user ID." }, { status: 400 });
    }
    if (String(targetId) === admin.id) {
      return NextResponse.json({ message: "You cannot change your own account access." }, { status: 400 });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json({ message: "A valid JSON request is required." }, { status: 400 });
    }
    if (!payload || typeof payload !== "object") {
      return NextResponse.json({ message: "A role or status update is required." }, { status: 400 });
    }

    const body = payload as Record<string, unknown>;
    const role = body.role;
    const status = body.status;
    const creditScore = body.creditScore;
    if (
      (role !== undefined && role !== "user" && role !== "admin") ||
      (status !== undefined && status !== "active" && status !== "suspended") ||
      (creditScore !== undefined &&
        (typeof creditScore !== "number" ||
          !Number.isInteger(creditScore) ||
          creditScore < 0 ||
          creditScore > 850)) ||
      (role === undefined && status === undefined && creditScore === undefined)
    ) {
      return NextResponse.json({ message: "The role or status value is invalid." }, { status: 400 });
    }

    const updatedUser = await withMysqlTransaction(async (connection) => {
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT role, status, credit_score FROM users WHERE id = ? FOR UPDATE",
        [targetId]
      );
      if (!rows[0]) return null;

      const nextRole = role === undefined ? String(rows[0].role) : role;
      const nextStatus = status === undefined ? String(rows[0].status) : status;
      const nextCreditScore =
        typeof creditScore === "number" ? creditScore : Number(rows[0].credit_score);
      const removingActiveAdmin =
        rows[0].role === "admin" &&
        rows[0].status === "active" &&
        (nextRole !== "admin" || nextStatus !== "active");

      if (removingActiveAdmin) {
        const [adminRows] = await connection.execute<RowDataPacket[]>(
          `SELECT COUNT(*) AS active_admins FROM users
           WHERE role = 'admin' AND status = 'active' AND id <> ?`,
          [targetId]
        );
        if (Number(adminRows[0]?.active_admins || 0) === 0) {
          throw new Error("Cannot suspend or demote the last active administrator.");
        }
      }

      await connection.execute(
        "UPDATE users SET role = ?, status = ?, credit_score = ? WHERE id = ?",
        [nextRole, nextStatus, nextCreditScore, targetId]
      );
      await connection.execute<ResultSetHeader>(
        `INSERT INTO audit (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES (?, 'admin.update_user', 'users', ?, ?, ?)`,
        [
          admin.id,
          String(targetId),
          JSON.stringify({ role: nextRole, status: nextStatus, creditScore: nextCreditScore }),
          getRequestIp(request),
        ]
      );
      return {
        id: String(targetId),
        role: nextRole,
        status: nextStatus,
        creditScore: nextCreditScore,
      };
    });

    if (!updatedUser) {
      return NextResponse.json({ message: "User not found." }, { status: 404 });
    }
    return NextResponse.json(updatedUser);
  } catch (error) {
    if (error instanceof Error && error.message.includes("last active administrator")) {
      return NextResponse.json({ message: error.message }, { status: 409 });
    }
    console.error("[Admin] Could not update user:", error);
    return NextResponse.json({ message: "Could not update the user." }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const targetId = await getTargetId(context);
    if (targetId === null) {
      return NextResponse.json({ message: "Invalid user ID." }, { status: 400 });
    }
    if (String(targetId) === admin.id) {
      return NextResponse.json({ message: "You cannot delete your own account." }, { status: 400 });
    }

    const deleted = await withMysqlTransaction(async (connection) => {
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT role, status FROM users WHERE id = ? FOR UPDATE",
        [targetId]
      );
      if (!rows[0]) return false;

      if (rows[0].role === "admin" && rows[0].status === "active") {
        const [adminRows] = await connection.execute<RowDataPacket[]>(
          `SELECT COUNT(*) AS active_admins FROM users
           WHERE role = 'admin' AND status = 'active' AND id <> ?`,
          [targetId]
        );
        if (Number(adminRows[0]?.active_admins || 0) === 0) {
          throw new Error("Cannot delete the last active administrator.");
        }
      }

      await connection.execute<ResultSetHeader>(
        `INSERT INTO audit (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES (?, 'admin.delete_user', 'users', ?, NULL, ?)`,
        [admin.id, String(targetId), getRequestIp(request)]
      );
      await connection.execute("DELETE FROM analyzed_statement_reports WHERE user_id = ?", [targetId]);
      await connection.execute("DELETE FROM users WHERE id = ?", [targetId]);
      return true;
    });

    if (!deleted) return NextResponse.json({ message: "User not found." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes("last active administrator")) {
      return NextResponse.json({ message: error.message }, { status: 409 });
    }
    if (isMysqlError(error, "ER_ROW_IS_REFERENCED_2")) {
      return NextResponse.json(
        { message: "This user has report history and cannot be deleted." },
        { status: 409 }
      );
    }
    console.error("[Admin] Could not delete user:", error);
    return NextResponse.json({ message: "Could not delete the user." }, { status: 500 });
  }
}
