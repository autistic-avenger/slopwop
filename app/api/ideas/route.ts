import { after } from "next/server";
import { extractRequestMeta } from "@/lib/analytics/geo";
import { recordAnalyticsEvent } from "@/lib/analytics/store";
import {
  getIdeasBatch,
  refillDomainPoolInBackground,
} from "@/lib/ideas/pool";
import { parseTasteProfile } from "@/lib/ideas/schema";

const MAX_EXCLUDE_IDS = 500;

interface RequestPayload {
  visitorId?: unknown;
  domain?: unknown;
  excludeIds?: unknown;
  taste?: unknown;
  preferFresh?: unknown;
}

function getClientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "local";
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export async function POST(request: Request) {
  let body: RequestPayload;
  try {
    body = (await request.json()) as RequestPayload;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.domain !== "string") {
    return Response.json(
      { error: "Please provide a domain string." },
      { status: 400 }
    );
  }

  const rawDomain = body.domain;
  const excludeIds = Array.isArray(body.excludeIds)
    ? body.excludeIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(-MAX_EXCLUDE_IDS)
    : [];

  const taste = parseTasteProfile(body.taste);
  const preferFresh = body.preferFresh === true;
  const clientKey = getClientKey(request);
  const meta = extractRequestMeta(request, {
    visitorId: typeof body.visitorId === "string" ? body.visitorId : undefined,
  });

  const result = await getIdeasBatch({
    rawDomain,
    excludeIds,
    taste,
    preferFresh,
    clientKey,
  });

  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  after(async () => {
    await recordAnalyticsEvent(
      meta,
      result.data.source === "openrouter" ? "ideas_generated" : "ideas_served",
      {
        path: "/",
        domainSlug: result.data.domainSlug,
        data: {
          domain: result.data.domain,
          count: result.data.ideas.length,
          source: result.data.source,
        },
      }
    ).catch(() => undefined);

    if (result.needsRefill) {
      await refillDomainPoolInBackground(rawDomain, taste);
    }
  });

  return Response.json(result.data, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
