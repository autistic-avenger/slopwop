import {
  OpenRouterConfigError,
  OpenRouterRequestError,
} from "@/lib/ai/openrouter";
import { getIdeasBatch } from "@/lib/ideas/pool";

const MAX_EXCLUDE_IDS = 500;

interface RequestPayload {
  domain?: unknown;
  excludeIds?: unknown;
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

  const excludeIds = Array.isArray(body.excludeIds)
    ? body.excludeIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(-MAX_EXCLUDE_IDS)
    : [];

  try {
    const result = await getIdeasBatch({
      rawDomain: body.domain,
      excludeIds,
      clientKey: getClientKey(request),
    });

    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }

    return Response.json(result.data, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof OpenRouterConfigError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof OpenRouterRequestError) {
      return Response.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return Response.json(
      { error: "Unexpected error while generating ideas." },
      { status: 500 }
    );
  }
}
