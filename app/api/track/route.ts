import { extractRequestMeta } from "@/lib/analytics/geo";
import { recordAnalyticsEvent } from "@/lib/analytics/store";

interface TrackPayload {
  visitorId?: unknown;
  path?: unknown;
  referrer?: unknown;
  timezone?: unknown;
  eventType?: unknown;
}

export async function POST(request: Request) {
  let body: TrackPayload = {};
  try {
    body = (await request.json()) as TrackPayload;
  } catch {
    body = {};
  }

  const visitorId =
    typeof body.visitorId === "string" ? body.visitorId : undefined;
  const referrer =
    typeof body.referrer === "string" ? body.referrer : undefined;
  const timezone =
    typeof body.timezone === "string" ? body.timezone : undefined;
  const path =
    typeof body.path === "string" && body.path.startsWith("/")
      ? body.path.slice(0, 160)
      : "/";

  const meta = extractRequestMeta(request, { visitorId, referrer, timezone });

  try {
    await recordAnalyticsEvent(meta, "page_view", {
      path,
      incrementHit: true,
      data: {
        region: meta.region,
        timezone: meta.timezone,
        referrer: meta.referrer,
      },
    });
  } catch (err) {
    console.error("Failed to record page view:", err);
  }

  return Response.json(
    { ok: true, visitorId: meta.visitorId },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": `sw_vid=${encodeURIComponent(meta.visitorId)}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`,
      },
    }
  );
}
