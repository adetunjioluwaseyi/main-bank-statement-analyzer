import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getPool } from "@/lib/mysql";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AuditRow = RowDataPacket & {
  id: number | string | bigint;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string | Record<string, unknown> | null;
  created_at: Date | string;
  actor_name: string | null;
  actor_email: string | null;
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

    const [rows] = await getPool().execute<AuditRow[]>(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
              u.display_name AS actor_name, u.email AS actor_email
       FROM audit a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC
       LIMIT 200`
    );

    return NextResponse.json(
      rows.map((row) => ({
        id: String(row.id),
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        details:
          typeof row.details === "string"
            ? (() => {
                try {
                  return JSON.parse(row.details);
                } catch {
                  return row.details;
                }
              })()
            : row.details,
        createdAt: toIsoString(row.created_at),
        actorName: row.actor_name || "Deleted user",
        actorEmail: row.actor_email || "",
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin] Could not load audit activity:", error);
    return NextResponse.json({ message: "Could not load audit activity." }, { status: 500 });
  }
}
