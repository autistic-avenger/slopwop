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
const DEFAULT_MODEL = "nvidia/nemotron-3.5-lightning:free";
const DEFAULT_FALLBACK_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "openai/gpt-4.1-mini",
  "google/gemini-3.5-flash-lite",
  "google/gemma-4-31b-it:free",
];
const REQUEST_TIMEOUT_MS = 25_000;

const COOLDOWN_404_MS = 60 * 60 * 1000; // dead model
const COOLDOWN_402_MS = 5 * 60 * 1000; // out of paid credits
const COOLDOWN_429_MS = 5 * 60 * 1000; // rate / daily free quota hit
const COOLDOWN_5XX_MS = 45 * 1000; // transient provider spike

const globalForCooldowns = globalThis as typeof globalThis & {
  __slopwopModelCooldowns?: Map<string, number>;
};

function getCooldownMap(): Map<string, number> {
  if (!globalForCooldowns.__slopwopModelCooldowns) {
    globalForCooldowns.__slopwopModelCooldowns = new Map();
  }
  return globalForCooldowns.__slopwopModelCooldowns;
}

function setModelCooldown(model: string, durationMs: number) {
  getCooldownMap().set(model, Date.now() + durationMs);
}

function isModelCoolingDown(model: string): boolean {
  const until = getCooldownMap().get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    getCooldownMap().delete(model);
    return false;
  }
  return true;
}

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

interface OpenRouterCompletionBody {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
  };
}

function getCandidateModels(): string[] {
  const envModels: string[] = [];
  if (process.env.OPENROUTER_MODEL?.trim()) {
    envModels.push(process.env.OPENROUTER_MODEL.trim());
  }
  if (process.env.OPENROUTER_FREE_FALLBACK_MODEL?.trim()) {
    envModels.push(process.env.OPENROUTER_FREE_FALLBACK_MODEL.trim());
  }
  if (process.env.OPENROUTER_FALLBACK_MODELS?.trim()) {
    for (const m of process.env.OPENROUTER_FALLBACK_MODELS.split(",")) {
      const trimmed = m.trim();
      if (trimmed) envModels.push(trimmed);
    }
  }

  const combined = [...new Set([...envModels, DEFAULT_MODEL, ...DEFAULT_FALLBACK_MODELS])];
  const ready = combined.filter((m) => !isModelCoolingDown(m));
  // If every model is temporarily cooling down, try the primary free/default ones anyway.
  return ready.length > 0 ? ready : combined.slice(0, 2);
}

function extractContentText(body: OpenRouterCompletionBody): string {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function parseJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // Fall through to object extraction.
      }
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    const arrStart = trimmed.indexOf("[");
    const arrEnd = trimmed.lastIndexOf("]");
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(trimmed.slice(arrStart, arrEnd + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GenerateIdeasOptions {
  input: string;
  avoidIdeas?: string[];
  taste?: TasteProfile;
  count?: number;
}

export interface GenerateIdeasResult {
  domain: string | null;
  ideas: RawIdea[];
  modelUsed: string;
}

export async function generateIdeasFromOpenRouter({
  input,
  avoidIdeas = [],
  taste,
  count = IDEA_BATCH_SIZE,
}: GenerateIdeasOptions): Promise<GenerateIdeasResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new OpenRouterConfigError(
      "OPENROUTER_API_KEY is not set in environment."
    );
  }

  const models = getCandidateModels();
  let lastError: Error | null = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const isNemotron = model.includes("nemotron");
    const isGemma = model.includes("gemma");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const payload = {
        model,
        temperature: 0.9,
        max_tokens: isNemotron ? 1800 : 1500,
        // Gemma BYOK handles plain prompted JSON more reliably than strict schema mode.
        ...(isGemma
          ? {}
          : { response_format: { type: "json_object" as const } }),
        // Disable hidden thinking on Nemotron so tokens go straight into JSON content.
        ...(isNemotron ? { reasoning: { enabled: false } } : {}),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: buildUserPrompt(input, count, avoidIdeas, taste),
          },
        ],
      };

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

      const body = (await res.json().catch(() => ({}))) as OpenRouterCompletionBody;

      if (!res.ok) {
        const msg = body.error?.message || `OpenRouter error (${res.status})`;
        if (res.status === 404) setModelCooldown(model, COOLDOWN_404_MS);
        else if (res.status === 402) setModelCooldown(model, COOLDOWN_402_MS);
        else if (res.status === 429) setModelCooldown(model, COOLDOWN_429_MS);
        else if (res.status >= 500) setModelCooldown(model, COOLDOWN_5XX_MS);

        lastError = new OpenRouterRequestError(msg, res.status);
        if (i < models.length - 1) {
          await sleep(150);
          continue;
        }
        break;
      }

      if (body.error?.message) {
        setModelCooldown(model, COOLDOWN_5XX_MS);
        lastError = new OpenRouterRequestError(body.error.message, 502);
        continue;
      }

      const rawText = extractContentText(body);
      const parsed = parseJsonFromText(rawText);

      let detectedDomain: string | null = null;
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        "domain" in parsed &&
        typeof parsed.domain === "string"
      ) {
        detectedDomain = sanitizeDetectedDomain(parsed.domain);
      }

      const normalizedIdeas = parseIdeasPayload(parsed, detectedDomain || input);
      const deduped: RawIdea[] = [];
      const seen = new Set<string>();
      for (const item of normalizedIdeas) {
        const valid = parseSingleIdea(item, detectedDomain || input);
        if (!valid) continue;
        const key = normalizeIdeaKey(valid.idea);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        deduped.push(valid);
      }

      if (deduped.length === 0) {
        lastError = new OpenRouterRequestError(
          `Model ${model} returned unparseable ideas JSON.`,
          502
        );
        continue;
      }

      return { domain: detectedDomain, ideas: deduped, modelUsed: model };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setModelCooldown(model, COOLDOWN_5XX_MS);
        lastError = new OpenRouterRequestError("OpenRouter timed out.", 504);
      } else if (error instanceof OpenRouterRequestError) {
        lastError = error;
      } else {
        lastError = new OpenRouterRequestError(
          "Failed to reach OpenRouter.",
          502
        );
      }
      if (i < models.length - 1) {
        await sleep(150);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw (
    lastError ??
    new OpenRouterRequestError("All OpenRouter models are currently unavailable.", 503)
  );
}
