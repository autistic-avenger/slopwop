import { buildUserPrompt, IDEA_BATCH_SIZE, SYSTEM_PROMPT } from "@/lib/ai/prompts";
import {
  normalizeIdeaKey,
  parseIdeasPayload,
  parseSingleIdea,
  sanitizeDetectedDomain,
  type RawIdea,
  type TasteProfile,
} from "@/lib/ideas/schema";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "openai/gpt-4.1-mini";
const DEFAULT_FALLBACK_MODELS = ["google/gemini-3.5-flash-lite"];
const DEFAULT_FREE_FALLBACK_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
];
const REQUEST_TIMEOUT_MS = 28_000;
const PAID_COOLDOWN_MS = 5 * 60 * 1000;

const globalForBilling = globalThis as typeof globalThis & {
  __slopwopPaidExhaustedUntil?: number;
};

const RESPONSE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "slopwop_ideas",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["domain", "ideas"],
      properties: {
        domain: { type: "string" },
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
  private domainEmitted = false;
  private detectedDomain: string | null = null;

  push(chunk: string): { domain: string | null; objects: unknown[] } {
    this.fullText += chunk;
    this.buffer += chunk;

    let newDomain: string | null = null;
    if (!this.domainEmitted && this.fullText.length <= 600) {
      const match = this.fullText.match(/"domain"\s*:\s*"((?:\\.|[^"\\])*)"/);
      if (match?.[1] !== undefined) {
        try {
          const decoded = JSON.parse(`"${match[1]}"`) as string;
          const sanitized = sanitizeDetectedDomain(decoded);
          if (sanitized) {
            this.domainEmitted = true;
            this.detectedDomain = sanitized;
            newDomain = sanitized;
          }
        } catch {
          // Wait for complete escaped sequence.
        }
      }
    }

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
            // Skip malformed slice; fallback parse handles end of stream.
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

    return { domain: newDomain, objects: extracted };
  }

  getDetectedDomain() {
    return this.detectedDomain;
  }

  getFullText() {
    return this.fullText;
  }
}

export interface StreamOpenRouterOptions {
  input: string;
  avoidIdeas?: string[];
  taste?: TasteProfile;
  count?: number;
  onDomain?: (domain: string) => void;
  onIdea?: (idea: RawIdea) => void;
}

export interface StreamOpenRouterResult {
  domain: string | null;
  ideas: RawIdea[];
}

export async function streamIdeasFromOpenRouter({
  input,
  avoidIdeas = [],
  taste,
  count = IDEA_BATCH_SIZE,
  onDomain,
  onIdea,
}: StreamOpenRouterOptions): Promise<StreamOpenRouterResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new OpenRouterConfigError(
      "OPENROUTER_API_KEY is not set. Add it to .env or .env.local and restart the dev server."
    );
  }

  const models = getModelList();
  const freeRaw = process.env.OPENROUTER_FREE_FALLBACK_MODEL?.trim();
  const freeFallbacks = freeRaw
    ? [freeRaw, ...DEFAULT_FREE_FALLBACK_MODELS.filter((m) => m !== freeRaw)]
    : DEFAULT_FREE_FALLBACK_MODELS;

  const paidSkipped =
    Date.now() < (globalForBilling.__slopwopPaidExhaustedUntil ?? 0);
  const attempts: Array<{ freeModel: string | null }> = paidSkipped
    ? freeFallbacks.map((m) => ({ freeModel: m }))
    : [{ freeModel: null }, ...freeFallbacks.map((m) => ({ freeModel: m }))];

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < attempts.length; attempt++) {
    const activeFreeModel = attempts[attempt].freeModel;
    const isLastAttempt = attempt === attempts.length - 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const emitted: RawIdea[] = [];
    const seen = new Set<string>();
    let detectedDomain: string | null = null;

    const payload = activeFreeModel
      ? {
          model: activeFreeModel,
          stream: true,
          temperature: 0.9,
          max_tokens: 1800,
          response_format: { type: "json_object" as const },
          // Disable hidden thinking on Nemotron so tokens go straight to JSON content.
          ...(activeFreeModel.includes("nemotron")
            ? { reasoning: { enabled: false } }
            : {}),
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: buildUserPrompt(input, count, avoidIdeas, taste),
            },
          ],
        }
      : {
          model: models[0],
          models: models.length > 1 ? models : undefined,
          stream: true,
          temperature: 0.9,
          max_tokens: 1350,
          response_format: RESPONSE_SCHEMA,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: buildUserPrompt(input, count, avoidIdeas, taste),
            },
          ],
        };

    const emitDomainOnce = (domain: string | null) => {
      if (!domain || detectedDomain) return;
      detectedDomain = domain;
      onDomain?.(domain);
    };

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
        if (res.status === 402 && !activeFreeModel) {
          globalForBilling.__slopwopPaidExhaustedUntil =
            Date.now() + PAID_COOLDOWN_MS;
          lastError = new OpenRouterRequestError(safeMsg, res.status);
          continue;
        }
        const retryable =
          res.status === 429 || res.status >= 500 || res.status === 404;
        if (retryable && !isLastAttempt) {
          lastError = new OpenRouterRequestError(safeMsg, res.status);
          await sleep(200 + Math.random() * 200);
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

          const { domain, objects } = scanner.push(delta);
          if (domain) emitDomainOnce(domain);

          for (const obj of objects) {
            const valid = parseSingleIdea(obj, detectedDomain || input);
            if (valid) emitIfNew(valid);
          }
        }
      }

      emitDomainOnce(scanner.getDetectedDomain());

      if (emitted.length === 0) {
        const fallbackParsed = parseJsonFallback(scanner.getFullText());
        if (
          fallbackParsed &&
          typeof fallbackParsed === "object" &&
          "domain" in fallbackParsed &&
          typeof fallbackParsed.domain === "string"
        ) {
          emitDomainOnce(sanitizeDetectedDomain(fallbackParsed.domain));
        }
        for (const item of parseIdeasPayload(
          fallbackParsed,
          detectedDomain || input
        )) {
          emitIfNew(item);
        }
      }

      if (emitted.length === 0) {
        throw new OpenRouterRequestError(
          "OpenRouter did not return any valid ideas matching { field, idea, stack }."
        );
      }

      return { domain: detectedDomain, ideas: emitted };
    } catch (error) {
      if (error instanceof OpenRouterConfigError) {
        throw error;
      }
      if (emitted.length > 0) {
        return { domain: detectedDomain, ideas: emitted };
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

      if (!isLastAttempt) {
        await sleep(200 + Math.random() * 200);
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
