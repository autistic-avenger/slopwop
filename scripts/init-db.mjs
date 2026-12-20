import fs from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(filePath)) continue;
    for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key === "DATABASE_URL" && val) return val;
    }
  }
  throw new Error("DATABASE_URL is not set in environment or .env/.env.local");
}

function splitSqlStatements(sqlText) {
  return sqlText
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

const sql = neon(loadDatabaseUrl());
const schemaPath = path.resolve(process.cwd(), "lib/db/schema.sql");
const statements = splitSqlStatements(fs.readFileSync(schemaPath, "utf8"));

for (const stmt of statements) {
  await sql.query(stmt);
}

const tables = await sql`
  SELECT table_name
  FROM information_schema.tables
  WHERE table_schema = 'public'
  ORDER BY table_name
`;

console.log("Initialized tables:", tables.map((t) => t.table_name).join(", "));
