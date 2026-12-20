import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const LOG_AUTH_COOKIE = "sw_log_auth";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function getExpectedPassword(): string | null {
  const pw = process.env.LOG_PASSWORD;
  if (!pw || pw.length === 0) return null;
  return pw;
}

function getSigningKey(password: string): Buffer {
  const salt = process.env.ANALYTICS_SALT || "slopwop-log-v1";
  return createHash("sha256").update(`${salt}:${password}`).digest();
}

function safeEqualStrings(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function isLogPasswordConfigured(): boolean {
  return getExpectedPassword() !== null;
}

export function verifyLogPassword(candidate: string): boolean {
  const expected = getExpectedPassword();
  if (!expected) return false;
  return safeEqualStrings(candidate, expected);
}

export function createLogSessionToken(): string {
  const expected = getExpectedPassword();
  if (!expected) {
    throw new Error("LOG_PASSWORD is not configured.");
  }
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = String(expiresAt);
  const sig = createHmac("sha256", getSigningKey(expected))
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyLogSessionToken(token: string | undefined): boolean {
  const expected = getExpectedPassword();
  if (!expected || !token) return false;

  const dot = token.indexOf(".");
  if (dot <= 0) return false;

  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(payload) || !/^[0-9a-f]{64}$/.test(sig)) return false;

  const expiresAt = Number(payload);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const expectedSig = createHmac("sha256", getSigningKey(expected))
    .update(payload)
    .digest("hex");

  return timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expectedSig, "hex"));
}

export function buildLogAuthCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${LOG_AUTH_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; SameSite=Lax; HttpOnly${secure}`;
}

export function buildLogClearCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${LOG_AUTH_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${secure}`;
}

function readCookieFromHeader(header: string, name: string): string | undefined {
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) {
      try {
        return decodeURIComponent(trimmed.slice(eq + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function isLogAuthenticatedFromRequest(request: Request): boolean {
  const cookieHeader = request.headers.get("cookie") || "";
  const token = readCookieFromHeader(cookieHeader, LOG_AUTH_COOKIE);
  return verifyLogSessionToken(token);
}

export async function isLogAuthenticatedFromCookies(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(LOG_AUTH_COOKIE)?.value;
  return verifyLogSessionToken(token);
}
