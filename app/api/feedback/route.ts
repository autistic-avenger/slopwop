import { extractRequestMeta } from "@/lib/analytics/geo";
import { recordAnalyticsEvent } from "@/lib/analytics/store";
import { recordSwipeFeedback } from "@/lib/ideas/pool";
import { parseFeedbackSample, type SwipeDirection } from "@/lib/ideas/schema";

interface FeedbackPayload {
  visitorId?: unknown;
  domainSlug?: unknown;
  ideaId?: unknown;
  field?: unknown;
  idea?: unknown;
  stack?: unknown;
  direction?: unknown;
}

export async function POST(request: Request) {
  let body: FeedbackPayload;
  try {
    body = (await request.json()) as FeedbackPayload;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const direction: SwipeDirection | null =
    body.direction === "left" || body.direction === "right"
      ? body.direction
      : null;

  if (
    !direction ||
    typeof body.domainSlug !== "string" ||
    typeof body.ideaId !== "string" ||
    !body.ideaId.trim()
  ) {
    return Response.json(
      { error: "Missing valid domainSlug, ideaId, or direction." },
      { status: 400 }
    );
  }

  const sample = parseFeedbackSample({
    field: body.field,
    idea: body.idea,
    stack: body.stack,
  });

  if (!sample) {
    return Response.json(
      { error: "Missing valid idea feedback payload." },
      { status: 400 }
    );
  }

  const meta = extractRequestMeta(request, {
    visitorId: typeof body.visitorId === "string" ? body.visitorId : undefined,
  });

  const result = await recordSwipeFeedback({
    visitorId: meta.visitorId,
    domainSlug: body.domainSlug,
    ideaId: body.ideaId.slice(0, 120),
    field: sample.field,
    idea: sample.idea,
    stack: sample.stack,
    direction,
  });

  await recordAnalyticsEvent(
    meta,
    direction === "right" ? "swipe_right" : "swipe_left",
    {
      path: "/",
      domainSlug: result.canonicalSlug,
      incrementSwipe: direction,
      data: {
        ideaId: body.ideaId.slice(0, 120),
        field: sample.field,
      },
    }
  ).catch((err) => {
    console.error("Failed to log swipe analytics:", err);
  });

  return Response.json({ ok: true, ...result }, { status: 200 });
}
