import { createHash } from "node:crypto";

export interface RequestMeta {
  visitorId: string;
  country: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  deviceType: string;
  browser: string;
  os: string;
  referrer: string | null;
  userAgent: string;
  ipHash: string;
}

function decodeHeader(value: string | null): string | null {
  if (!value) return null;
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded || null;
  } catch {
    return value.trim() || null;
  }
}

function parseCoord(value: string | null): number | null {
  if (!value) return null;
  const num = Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
}

export function parseUserAgent(ua: string): {
  deviceType: string;
  browser: string;
  os: string;
} {
  const lower = ua.toLowerCase();

  let deviceType = "desktop";
  if (/ipad|tablet|playbook|silk/.test(lower)) {
    deviceType = "tablet";
  } else if (/mobi|android|iphone|ipod|blackberry|opera mini/.test(lower)) {
    deviceType = "mobile";
  }

  let browser = "Other";
  if (/edg\//.test(lower)) browser = "Edge";
  else if (/opr\/|opera/.test(lower)) browser = "Opera";
  else if (/chrome\/|crios\//.test(lower)) browser = "Chrome";
  else if (/firefox\/|fxios\//.test(lower)) browser = "Firefox";
  else if (/safari\//.test(lower)) browser = "Safari";
  else if (/curl/.test(lower)) browser = "curl";
  else if (/bot|crawler|spider/.test(lower)) browser = "Bot";

  let os = "Other";
  if (/windows/.test(lower)) os = "Windows";
  else if (/iphone|ipad|ipod/.test(lower)) os = "iOS";
  else if (/mac os x|macintosh/.test(lower)) os = "macOS";
  else if (/android/.test(lower)) os = "Android";
  else if (/cros/.test(lower)) os = "ChromeOS";
  else if (/linux/.test(lower)) os = "Linux";

  return { deviceType, browser, os };
}

export function hashIp(ip: string): string {
  const salt = process.env.ANALYTICS_SALT || "slopwop-v1";
  return createHash("sha256")
    .update(`${salt}:${ip}`)
    .digest("hex")
    .slice(0, 16);
}

export function extractVisitorId(
  request: Request,
  fallbackId?: string
): string {
  if (fallbackId && /^[a-zA-Z0-9_-]{8,80}$/.test(fallbackId)) {
    return fallbackId;
  }

  const headerId = request.headers.get("x-visitor-id")?.trim();
  if (headerId && /^[a-zA-Z0-9_-]{8,80}$/.test(headerId)) {
    return headerId;
  }

  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/(?:^|;\s*)sw_vid=([a-zA-Z0-9_-]{8,80})/);
  if (match?.[1]) {
    return match[1];
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "local";
  const ua = request.headers.get("user-agent") || "unknown";
  return `anon-${hashIp(`${ip}|${ua}`)}`;
}

export function extractRequestMeta(
  request: Request,
  options?: { visitorId?: string; referrer?: string | null; timezone?: string | null }
): RequestMeta {
  const h = request.headers;
  const userAgent = (h.get("user-agent") || "").slice(0, 400);
  const { deviceType, browser, os } = parseUserAgent(userAgent);

  const rawIp =
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    "local";

  const isLocal =
    rawIp === "local" ||
    rawIp === "127.0.0.1" ||
    rawIp === "::1" ||
    rawIp.startsWith("::ffff:127.");

  const vercelCountry = decodeHeader(h.get("x-vercel-ip-country"));
  const cfCountry = decodeHeader(h.get("cf-ipcountry"));
  const countryCode = (vercelCountry || cfCountry || (isLocal ? "LOCAL" : null))
    ?.slice(0, 8)
    .toUpperCase() ?? null;

  const country = countryCode === "LOCAL" ? "Local Dev" : countryCode;
  const region = decodeHeader(h.get("x-vercel-ip-country-region"));
  const city =
    decodeHeader(h.get("x-vercel-ip-city")) ||
    decodeHeader(h.get("cf-ipcity")) ||
    (isLocal ? "Localhost" : null);

  const latitude =
    parseCoord(h.get("x-vercel-ip-latitude")) ??
    parseCoord(h.get("cf-iplatitude"));
  const longitude =
    parseCoord(h.get("x-vercel-ip-longitude")) ??
    parseCoord(h.get("cf-iplongitude"));

  const timezone =
    options?.timezone?.slice(0, 64) ||
    decodeHeader(h.get("x-vercel-ip-timezone"));

  const referrerRaw = options?.referrer || h.get("referer");
  const referrer = referrerRaw ? referrerRaw.slice(0, 300) : null;

  return {
    visitorId: extractVisitorId(request, options?.visitorId),
    country,
    countryCode,
    region: region?.slice(0, 64) ?? null,
    city: city?.slice(0, 80) ?? null,
    latitude,
    longitude,
    timezone: timezone ?? null,
    deviceType,
    browser,
    os,
    referrer,
    userAgent,
    ipHash: hashIp(rawIp),
  };
}
