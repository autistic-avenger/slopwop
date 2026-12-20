import { neon } from "@neondatabase/serverless";

export type NeonSql = ReturnType<typeof neon<false, false>>;

const globalForDb = globalThis as typeof globalThis & {
  __slopwopNeonSql?: NeonSql;
};

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDb(): NeonSql | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;

  if (!globalForDb.__slopwopNeonSql) {
    globalForDb.__slopwopNeonSql = neon(url);
  }
  return globalForDb.__slopwopNeonSql;
}
