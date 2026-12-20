import { buildUserPrompt, IDEA_BATCH_SIZE, SYSTEM_PROMPT } from "@/lib/ai/prompts";
import { parseIdeasPayload, type RawIdea } from "@/lib/ideas/schema";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-2.5-flash";
const DEFAULT_FALLBACK_MODELS = [
  "openai/gpt-4.1-mini",
  "anthropic/claude-haiku-4.5",
];
const REQUEST_TIMEOUT_MS = 18_000;

const RESPONSE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "slopwop_ideas",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["ideas"],
      properties: {
        ideas: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["field", "idea", "stack"],
            properties: {
              field: { type: "string" },
              idea: { type: "string" },
              stack: { type: "string" },
            },
          },
        },
      },
    },
  },
} as const;

export class OpenRouterConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpenRouterConfigError";
  }
}

export class OpenRouterRequestError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "OpenRouterRequestError";
    this.status = status;
  }
}

interface OpenRouterResponseBody {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: {
    message?: string;
  };
}

function getModelList(): string[] {
  const primary = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_MODEL;
  const fallbackRaw = process.env.OPENROUTER_FALLBACK_MODELS;
  const fallbacks =
    fallbackRaw !== undefined
      ? fallbackRaw
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      : DEFAULT_FALLBACK_MODELS;

  return [...new Set([primary, ...fallbacks])];
}

function extractContentText(body: OpenRouterResponseBody): string {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function parseJsonFromContent(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new OpenRouterRequestError("OpenRouter returned an empty response.");
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new OpenRouterRequestError(
      "Could not parse structured ideas JSON from OpenRouter."
    );
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateIdeasFromOpenRouter(
  domain: string,
  avoidIdeas: string[] = [],
  count: number = IDEA_BATCH_SIZE
): Promise<RawIdea[]> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new OpenRouterConfigError(
      "OPENROUTER_API_KEY is not set. Add it to .env or .env.local and restart the dev server."
    );
  }

  const models = getModelList();
  const payload = {
    model: models[0],
    models: models.length > 1 ? models : undefined,
    temperature: 0.9,
    max_tokens: 1200,
    response_format: RESPONSE_SCHEMA,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(domain, count, avoidIdeas) },
    ],
  };

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer":
            process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000",
          "X-Title": "Slopwop",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
      });

      const body = (await res.json().catch(() => ({}))) as OpenRouterResponseBody;

      if (!res.ok) {
        const safeMsg =
          body.error?.message || `OpenRouter request failed (${res.status}).`;
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt === 0) {
          lastError = new OpenRouterRequestError(safeMsg, res.status);
          await sleep(400 + Math.random() * 300);
          continue;
        }
        throw new OpenRouterRequestError(safeMsg, res.status);
      }

      const rawText = extractContentText(body);
      const parsedJson = parseJsonFromContent(rawText);
      const ideas = parseIdeasPayload(parsedJson, domain);

      if (ideas.length === 0) {
        throw new OpenRouterRequestError(
          "OpenRouter did not return any valid ideas matching { field, idea, stack }."
        );
      }

      return ideas;
    } catch (error) {
      if (error instanceof OpenRouterConfigError) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        lastError = new OpenRouterRequestError(
          "OpenRouter timed out. Please retry.",
          504
        );
      } else if (error instanceof OpenRouterRequestError) {
        lastError = error;
      } else {
        lastError = new OpenRouterRequestError(
          "Failed to reach OpenRouter. Please retry.",
          502
        );
      }

      if (attempt === 0) {
        await sleep(350 + Math.random() * 250);
        continue;
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw (
    lastError ??
    new OpenRouterRequestError("Failed to generate ideas from OpenRouter.", 502)
  );
}
