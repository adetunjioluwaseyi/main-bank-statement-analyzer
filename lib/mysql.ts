import mysql, { type Pool, type PoolConnection } from "mysql2/promise";
import type { RowDataPacket } from "mysql2";

const globalForMysql = globalThis as typeof globalThis & {
  statementAnalyzerPool?: Pool;
};

export interface PersistedUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: "user" | "admin";
  status: "active" | "suspended";
}

type PersistedUserRow = RowDataPacket & {
  id: number | string | bigint;
  ad_username: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
};

function getPool(): Pool {
  if (globalForMysql.statementAnalyzerPool) {
    return globalForMysql.statementAnalyzerPool;
  }

  const required = ["MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER"] as const;
  const missing: string[] = required.filter((key) => !process.env[key]?.trim());
  if (process.env.MYSQL_PASSWORD === undefined) missing.push("MYSQL_PASSWORD");
  if (missing.length) {
    throw new Error(`Missing MySQL configuration: ${missing.join(", ")}`);
  }

  const port = Number(process.env.MYSQL_PORT || "3306");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MYSQL_PORT must be a valid TCP port.");
  }

  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST,
    port,
    database: process.env.MYSQL_DATABASE,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: "utf8mb4",
    timezone: "Z",
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  globalForMysql.statementAnalyzerPool = pool;
  return pool;
}

export async function getPersistedUser(username: string): Promise<PersistedUser | null> {
  const [rows] = await getPool().execute<PersistedUserRow[]>(
    `SELECT id, ad_username, email, display_name, role, status
     FROM users WHERE ad_username = ? LIMIT 1`,
    [username.trim().toLowerCase()]
  );
  const user = rows[0];
  if (!user) return null;

  return {
    id: String(user.id),
    username: user.ad_username,
    email: user.email,
    displayName: user.display_name,
    role: user.role === "admin" ? "admin" : "user",
    status: user.status === "suspended" ? "suspended" : "active",
  };
}

export { getPool };

export async function withMysqlTransaction<T>(
  callback: (connection: PoolConnection) => Promise<T>
): Promise<T> {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
