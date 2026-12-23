import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getPool } from "@/lib/mysql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AdminReportRow = RowDataPacket & {
  id: number | string | bigint;
  user_id: number | string | bigint;
  email: string;
  display_name: string;
  file_name: string;
  file_size: number | string | null;
  transaction_count: number | string;
  opening_balance: number | string | null;
  closing_balance: number | string | null;
  net_cash_flow: number | string | null;
  total_inflow: number | string | null;
  total_outflow: number | string | null;
  integrity_score: number | string | null;
  analyzed_at: Date | string;
};

function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const [rows] = await getPool().execute<AdminReportRow[]>(
      `SELECT r.id, r.user_id, u.email, u.display_name, r.file_name, r.file_size,
              r.transaction_count, r.opening_balance, r.closing_balance, r.net_cash_flow,
              r.total_inflow, r.total_outflow, r.integrity_score, r.analyzed_at
       FROM analyzed_statement_reports r
       INNER JOIN users u ON u.id = r.user_id
       ORDER BY r.analyzed_at DESC
       LIMIT 500`
    );

    return NextResponse.json(
      rows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        userEmail: row.email,
        userName: row.display_name,
        fileName: row.file_name,
        fileSize: Number(row.file_size || 0),
        rowCount: Number(row.transaction_count),
        openingBalance: Number(row.opening_balance || 0),
        closingBalance: Number(row.closing_balance || 0),
        netCashFlow: Number(row.net_cash_flow || 0),
        totalInflow: Number(row.total_inflow || 0),
        totalOutflow: Number(row.total_outflow || 0),
        healthScore: Number(row.integrity_score || 0),
        uploadedAt: toIsoString(row.analyzed_at),
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin] Could not load statement reports:", error);
    return NextResponse.json({ message: "Could not load statement reports." }, { status: 500 });
  }
}
