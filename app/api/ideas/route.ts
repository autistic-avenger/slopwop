import { after } from "next/server";
import { extractRequestMeta } from "@/lib/analytics/geo";
import { recordAnalyticsEvent } from "@/lib/analytics/store";
import {
  OpenRouterConfigError,
  OpenRouterRequestError,
} from "@/lib/ai/openrouter";
import {
  getIdeasBatch,
  refillDomainPoolInBackground,
  streamIdeasBatch,
} from "@/lib/ideas/pool";
import { parseTasteProfile } from "@/lib/ideas/schema";

const MAX_EXCLUDE_IDS = 500;

interface RequestPayload {
  visitorId?: unknown;
  domain?: unknown;
  excludeIds?: unknown;
  taste?: unknown;
  preferFresh?: unknown;
  stream?: unknown;
}

function getClientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "local";
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function getErrorInfo(error: unknown): { message: string; status: number } {
  if (error instanceof OpenRouterConfigError) {
    return { message: error.message, status: 503 };
  }
  if (error instanceof OpenRouterRequestError) {
    return { message: error.message, status: error.status };
  }
  return {
    message: "Unexpected error while generating ideas.",
    status: 500,
  };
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

  const wantsStream =
    body.stream === true ||
    request.headers.get("accept")?.includes("application/x-ndjson") === true;

  if (wantsStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const send = (event: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            closed = true;
          }
        };

        try {
          const result = await streamIdeasBatch({
            rawDomain,
            excludeIds,
            taste,
            preferFresh,
            clientKey,
            onMeta: (m) => {
              send({ type: "meta", ...m });
            },
            onDomain: (info) => {
              send({ type: "domain", ...info });
            },
            onIdea: (idea) => {
              send({ type: "idea", idea });
            },
          });

          if (!result.ok) {
            send({ type: "error", error: result.error, status: result.status });
            await recordAnalyticsEvent(meta, "ideas_error", {
              path: "/",
              data: { status: result.status, input: rawDomain.slice(0, 80) },
            }).catch(() => undefined);
          } else {
            send({
              type: "done",
              domain: result.domain,
              domainSlug: result.domainSlug,
              count: result.count,
              source: result.source,
            });
            await recordAnalyticsEvent(
              meta,
              result.source === "openrouter" ? "ideas_generated" : "ideas_served",
              {
                path: "/",
                domainSlug: result.domainSlug,
                data: {
                  domain: result.domain,
                  count: result.count,
                  source: result.source,
                },
              }
            ).catch(() => undefined);

            if (result.needsRefill) {
              if (!closed) {
                closed = true;
                try {
                  controller.close();
                } catch {
                  // Stream may already be closed by client abort.
                }
              }
              await refillDomainPoolInBackground(rawDomain, taste);
            }
          }
        } catch (error) {
          const info = getErrorInfo(error);
          send({ type: "error", error: info.message, status: info.status });
          await recordAnalyticsEvent(meta, "ideas_error", {
            path: "/",
            data: { status: info.status, input: rawDomain.slice(0, 80) },
          }).catch(() => undefined);
        } finally {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // Stream may already be closed by client abort.
            }
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  try {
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
  } catch (error) {
    const info = getErrorInfo(error);
    return Response.json({ error: info.message }, { status: info.status });
  }
}
