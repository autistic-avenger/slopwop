import { buildUserPrompt, IDEA_BATCH_SIZE, SYSTEM_PROMPT } from "@/lib/ai/prompts";
import {
  normalizeIdeaKey,
  parseIdeasPayload,
  parseSingleIdea,
  type RawIdea,
} from "@/lib/ideas/schema";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "openai/gpt-4.1-mini";
const DEFAULT_FALLBACK_MODELS = ["google/gemini-3.5-flash-lite"];
const REQUEST_TIMEOUT_MS = 20_000;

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

interface OpenRouterStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string;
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJsonFallback(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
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
    return null;
  }
}

class StreamingIdeaScanner {
  private buffer = "";
  private scanIndex = 0;
  private depth = 0;
  private inString = false;
  private escape = false;
  private objectStart = -1;
  private fullText = "";

  push(chunk: string): unknown[] {
    this.fullText += chunk;
    this.buffer += chunk;

    const extracted: unknown[] = [];

    for (let i = this.scanIndex; i < this.buffer.length; i++) {
      const ch = this.buffer[i];

      if (this.inString) {
        if (this.escape) {
          this.escape = false;
        } else if (ch === "\\") {
          this.escape = true;
        } else if (ch === '"') {
          this.inString = false;
        }
        continue;
      }

      if (ch === '"') {
        this.inString = true;
        continue;
      }

      if (ch === "{") {
        this.depth++;
        if (this.depth === 2) {
          this.objectStart = i;
        }
      } else if (ch === "}") {
        if (this.depth === 2 && this.objectStart !== -1) {
          const slice = this.buffer.slice(this.objectStart, i + 1);
          this.objectStart = -1;
          try {
            extracted.push(JSON.parse(slice));
          } catch {
            // Skip malformed partial slice; fallback parse handles end of stream.
          }
        }
        if (this.depth > 0) {
          this.depth--;
        }
      }
    }

    if (this.objectStart !== -1) {
      this.buffer = this.buffer.slice(this.objectStart);
      this.objectStart = 0;
      this.scanIndex = this.buffer.length;
    } else {
      this.buffer = "";
      this.scanIndex = 0;
    }

    return extracted;
  }

  getFullText() {
    return this.fullText;
  }
}

export async function streamIdeasFromOpenRouter(
  domain: string,
  avoidIdeas: string[] = [],
  count: number = IDEA_BATCH_SIZE,
  onIdea?: (idea: RawIdea) => void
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
    stream: true,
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
    const emitted: RawIdea[] = [];
    const seen = new Set<string>();

    const emitIfNew = (item: RawIdea) => {
      const key = normalizeIdeaKey(item.idea);
      if (!key || seen.has(key)) return;
      seen.add(key);
      emitted.push(item);
      onIdea?.(item);
    };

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

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as OpenRouterStreamChunk;
        const safeMsg =
          body.error?.message || `OpenRouter request failed (${res.status}).`;
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt === 0) {
          lastError = new OpenRouterRequestError(safeMsg, res.status);
          await sleep(300 + Math.random() * 250);
          continue;
        }
        throw new OpenRouterRequestError(safeMsg, res.status);
      }

      if (!res.body) {
        throw new OpenRouterRequestError("OpenRouter returned an empty stream.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const scanner = new StreamingIdeaScanner();
      let sseBuffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        let newlineIdx: number;

        while ((newlineIdx = sseBuffer.indexOf("\n")) !== -1) {
          const line = sseBuffer.slice(0, newlineIdx).trim();
          sseBuffer = sseBuffer.slice(newlineIdx + 1);

          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;

          let parsedChunk: OpenRouterStreamChunk;
          try {
            parsedChunk = JSON.parse(data) as OpenRouterStreamChunk;
          } catch {
            continue;
          }

          if (parsedChunk.error?.message) {
            throw new OpenRouterRequestError(parsedChunk.error.message, 502);
          }

          const delta = parsedChunk.choices?.[0]?.delta?.content;
          if (!delta) continue;

          const objects = scanner.push(delta);
          for (const obj of objects) {
            const valid = parseSingleIdea(obj, domain);
            if (valid) emitIfNew(valid);
          }
        }
      }

      // Flush any remaining objects if the model omitted outer wrapping or closed late.
      if (emitted.length === 0) {
        const fallbackParsed = parseJsonFallback(scanner.getFullText());
        for (const item of parseIdeasPayload(fallbackParsed, domain)) {
          emitIfNew(item);
        }
      }

      if (emitted.length === 0) {
        throw new OpenRouterRequestError(
          "OpenRouter did not return any valid ideas matching { field, idea, stack }."
        );
      }

      return emitted;
    } catch (error) {
      if (error instanceof OpenRouterConfigError) {
        throw error;
      }
      if (emitted.length > 0) {
        // Return already-streamed ideas instead of failing a partially succeeded stream.
        return emitted;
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
        await sleep(300 + Math.random() * 200);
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

export async function generateIdeasFromOpenRouter(
  domain: string,
  avoidIdeas: string[] = [],
  count: number = IDEA_BATCH_SIZE
): Promise<RawIdea[]> {
  return streamIdeasFromOpenRouter(domain, avoidIdeas, count);
}
