import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getPool } from "@/lib/mysql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DailyActivityRow = RowDataPacket & {
  activity_date: string;
  successful: number | string;
  failed: number | string;
  total_transactions: number | string;
};

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      return NextResponse.json({ message: "Active administrator access is required." }, { status: 403 });
    }

    const [rows] = await getPool().execute<DailyActivityRow[]>(
      `SELECT DATE_FORMAT(analyzed_at, '%Y-%m-%d') AS activity_date,
              SUM(status = 'success') AS successful,
              SUM(status = 'failed') AS failed,
              COALESCE(SUM(transaction_count), 0) AS total_transactions
       FROM analyzed_statement_reports
       WHERE analyzed_at >= UTC_DATE() - INTERVAL 13 DAY
       GROUP BY DATE(analyzed_at)
       ORDER BY activity_date`
    );

    return NextResponse.json(
      rows.map((row) => ({
        date: row.activity_date,
        successful: Number(row.successful),
        failed: Number(row.failed),
        transactions: Number(row.total_transactions),
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin] Could not load analysis activity:", error);
    return NextResponse.json({ message: "Could not load analysis activity." }, { status: 500 });
  }
}
