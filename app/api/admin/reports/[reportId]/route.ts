import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { withMysqlTransaction } from "@/lib/mysql";
import { getRequestIp } from "@/lib/server-session";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ reportId: string }>;
};

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const { reportId: rawReportId } = await context.params;
    const reportId = Number(rawReportId);
    if (!Number.isSafeInteger(reportId) || reportId < 1) {
      return NextResponse.json({ message: "Invalid report ID." }, { status: 400 });
    }

    const deleted = await withMysqlTransaction(async (connection) => {
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT file_name, user_id FROM analyzed_statement_reports WHERE id = ? FOR UPDATE",
        [reportId]
      );
      if (!rows[0]) return false;

      await connection.execute<ResultSetHeader>(
        `INSERT INTO audit (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES (?, 'admin.delete_report', 'statement_report', ?, ?, ?)`,
        [
          admin.id,
          String(reportId),
          JSON.stringify({ fileName: rows[0].file_name, reportUserId: String(rows[0].user_id) }),
          getRequestIp(request),
        ]
      );
      await connection.execute("DELETE FROM analyzed_statement_reports WHERE id = ?", [reportId]);
      return true;
    });

    if (!deleted) return NextResponse.json({ message: "Report not found." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[Admin] Could not delete statement report:", error);
    return NextResponse.json({ message: "Could not delete statement report." }, { status: 500 });
  }
}
