import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getPool, withMysqlTransaction } from "@/lib/mysql";
import { getRequestIp } from "@/lib/server-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AdminUserRow = RowDataPacket & {
  id: number | string | bigint;
  ad_username: string;
  email: string;
  display_name: string;
  role: "user" | "admin";
  status: "active" | "suspended";
  credit_score: number | string;
  created_at: Date | string;
  last_login_at: Date | string | null;
  uploaded_files_count: number | string;
  successful_analyses: number | string;
  failed_analyses: number | string;
  transaction_count: number | string;
  last_analysis_at: Date | string | null;
};

function isDuplicateEntry(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ER_DUP_ENTRY"
  );
}

function toIsoString(value: Date | string | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const [rows] = await getPool().execute<AdminUserRow[]>(
      `SELECT u.id, u.ad_username, u.email, u.display_name, u.role, u.status,
              u.credit_score, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM analyzed_statement_reports r WHERE r.user_id = u.id)
                AS uploaded_files_count,
              (SELECT COUNT(*) FROM analyzed_statement_reports r
               WHERE r.user_id = u.id AND r.status = 'success') AS successful_analyses,
              (SELECT COUNT(*) FROM analyzed_statement_reports r
               WHERE r.user_id = u.id AND r.status = 'failed') AS failed_analyses,
              (SELECT COALESCE(SUM(r.transaction_count), 0)
               FROM analyzed_statement_reports r WHERE r.user_id = u.id) AS transaction_count,
              (SELECT MAX(r.analyzed_at)
               FROM analyzed_statement_reports r WHERE r.user_id = u.id) AS last_analysis_at
       FROM users u
       ORDER BY u.created_at DESC`
    );

    return NextResponse.json(
      rows.map((row) => ({
        uid: String(row.id),
        email: row.email,
        displayName: row.display_name,
        photoURL: "",
        role: row.role,
        status: row.status,
        creditScore: Number(row.credit_score),
        createdAt: toIsoString(row.created_at),
        lastActiveAt: toIsoString(row.last_login_at),
        uploadedFilesCount: Number(row.uploaded_files_count),
        successfulAnalyses: Number(row.successful_analyses),
        failedAnalyses: Number(row.failed_analyses),
        transactionCount: Number(row.transaction_count),
        lastAnalysisAt: toIsoString(row.last_analysis_at),
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin] Could not load provisioned users:", error);
    return NextResponse.json({ message: "Could not load provisioned users." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json({ message: "A valid JSON request is required." }, { status: 400 });
    }

    if (!payload || typeof payload !== "object") {
      return NextResponse.json({ message: "User details are required." }, { status: 400 });
    }

    const body = payload as Record<string, unknown>;
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const role = body.role === "admin" ? "admin" : "user";
    const creditScore = body.creditScore === undefined ? 650 : body.creditScore;

    if (
      !username ||
      username.length > 64 ||
      username.includes("@") ||
      !email ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !displayName ||
      displayName.length > 160 ||
      (body.role !== undefined && body.role !== "user" && body.role !== "admin") ||
      typeof creditScore !== "number" ||
      !Number.isInteger(creditScore) ||
      creditScore < 0 ||
      creditScore > 850
    ) {
      return NextResponse.json(
        { message: "Enter a valid AD username (sAMAccountName), email, and display name." },
        { status: 400 }
      );
    }

    const createdUser = await withMysqlTransaction(async (connection) => {
      const [insertResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO users (ad_username, email, display_name, role, status, credit_score)
         VALUES (?, ?, ?, ?, 'active', ?)`,
        [username, email, displayName, role, creditScore]
      );
      const userId = String(insertResult.insertId);
      await connection.execute<ResultSetHeader>(
        `INSERT INTO audit (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES (?, 'admin.provision_user', 'users', ?, ?, ?)`,
        [
          admin.id,
          userId,
          JSON.stringify({ adUsername: username, email, role, creditScore }),
          getRequestIp(request),
        ]
      );

      return {
        uid: userId,
        email,
        displayName,
        photoURL: "",
        role,
        status: "active" as const,
        creditScore,
        createdAt: new Date().toISOString(),
        lastActiveAt: "",
        uploadedFilesCount: 0,
        successfulAnalyses: 0,
        failedAnalyses: 0,
        transactionCount: 0,
        lastAnalysisAt: "",
      };
    });

    return NextResponse.json(createdUser, { status: 201 });
  } catch (error) {
    if (isDuplicateEntry(error)) {
      return NextResponse.json(
        { message: "A user with that AD username or email already exists." },
        { status: 409 }
      );
    }
    console.error("[Admin] Could not provision user:", error);
    return NextResponse.json({ message: "Could not provision the AD user." }, { status: 500 });
  }
}
