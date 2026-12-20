import { buildUserPrompt, IDEA_BATCH_SIZE, SYSTEM_PROMPT } from "@/lib/ai/prompts";
import {
  normalizeIdeaKey,
  parseIdeasPayload,
  parseSingleIdea,
  sanitizeDetectedDomain,
  type RawIdea,
  type TasteProfile,
} from "@/lib/ideas/schema";

const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
const DEFAULT_NVIDIA_FALLBACKS: string[] = [];

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-lightning:free";
const DEFAULT_OPENROUTER_FALLBACKS = [
  "google/gemma-4-26b-a4b-it:free",
  "openai/gpt-4.1-mini",
  "google/gemini-3.5-flash-lite",
  "google/gemma-4-31b-it:free",
];

const REQUEST_TIMEOUT_MS = 22_000;

const COOLDOWN_404_MS = 60 * 60 * 1000;
const COOLDOWN_402_MS = 5 * 60 * 1000;
const COOLDOWN_429_MS = 5 * 60 * 1000;
const COOLDOWN_5XX_MS = 45 * 1000;

const globalForCooldowns = globalThis as typeof globalThis & {
  __slopwopModelCooldowns?: Map<string, number>;
};

function getCooldownMap(): Map<string, number> {
  if (!globalForCooldowns.__slopwopModelCooldowns) {
    globalForCooldowns.__slopwopModelCooldowns = new Map();
  }
  return globalForCooldowns.__slopwopModelCooldowns;
}

function setModelCooldown(key: string, durationMs: number) {
  getCooldownMap().set(key, Date.now() + durationMs);
}

function isModelCoolingDown(key: string): boolean {
  const until = getCooldownMap().get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    getCooldownMap().delete(key);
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

interface ProviderCompletionBody {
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

interface CandidateTarget {
  provider: "nvidia" | "openrouter";
  url: string;
  apiKey: string;
  model: string;
}

function getCandidateTargets(): CandidateTarget[] {
  const targets: CandidateTarget[] = [];

  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();
  if (nvidiaKey) {
    const primary = process.env.NVIDIA_MODEL?.trim() || DEFAULT_NVIDIA_MODEL;
    const fallbacks = process.env.NVIDIA_FALLBACK_MODELS?.trim()
      ? process.env.NVIDIA_FALLBACK_MODELS.split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      : DEFAULT_NVIDIA_FALLBACKS;
    for (const model of new Set([primary, ...fallbacks])) {
      targets.push({
        provider: "nvidia",
        url: NVIDIA_URL,
        apiKey: nvidiaKey,
        model,
      });
    }
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    const list: string[] = [];
    if (process.env.OPENROUTER_MODEL?.trim()) {
      list.push(process.env.OPENROUTER_MODEL.trim());
    }
    if (process.env.OPENROUTER_FREE_FALLBACK_MODEL?.trim()) {
      list.push(process.env.OPENROUTER_FREE_FALLBACK_MODEL.trim());
    }
    if (process.env.OPENROUTER_FALLBACK_MODELS?.trim()) {
      for (const m of process.env.OPENROUTER_FALLBACK_MODELS.split(",")) {
        const trimmed = m.trim();
        if (trimmed) list.push(trimmed);
      }
    }
    for (const model of new Set([
      ...list,
      DEFAULT_OPENROUTER_MODEL,
      ...DEFAULT_OPENROUTER_FALLBACKS,
    ])) {
      targets.push({
        provider: "openrouter",
        url: OPENROUTER_URL,
        apiKey: openRouterKey,
        model,
      });
    }
  }

  const ready = targets.filter(
    (t) => !isModelCoolingDown(`${t.provider}:${t.model}`)
  );
  return ready.length > 0 ? ready : targets.slice(0, 2);
}

function extractContentText(body: ProviderCompletionBody): string {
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
  const targets = getCandidateTargets();
  if (targets.length === 0) {
    throw new OpenRouterConfigError(
      "Set NVIDIA_API_KEY or OPENROUTER_API_KEY in environment."
    );
  }

  let lastError: Error | null = null;

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const cooldownKey = `${target.provider}:${target.model}`;
    const isNemotron = target.model.includes("nemotron");
    const isGemma = target.model.includes("gemma");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const payload = {
        model: target.model,
        temperature: 0.85,
        max_tokens: isNemotron ? 1800 : 1500,
        // Disable hidden thinking tokens so Nemotron outputs JSON directly and fast.
        ...(target.provider === "nvidia" && isNemotron
          ? { chat_template_kwargs: { enable_thinking: false } }
          : {}),
        ...(target.provider === "openrouter" && isNemotron
          ? { reasoning: { enabled: false } }
          : {}),
        // Gemma endpoints handle prompted JSON more reliably than strict json_object mode.
        ...(target.provider === "openrouter" && !isGemma
          ? { response_format: { type: "json_object" as const } }
          : {}),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: buildUserPrompt(input, count, avoidIdeas, taste),
          },
        ],
      };

      const headers: Record<string, string> = {
        Authorization: `Bearer ${target.apiKey}`,
        "Content-Type": "application/json",
      };
      if (target.provider === "openrouter") {
        headers["HTTP-Referer"] =
          process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
        headers["X-Title"] = "Slopwop";
      }

      const res = await fetch(target.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
      });

      const body = (await res.json().catch(() => ({}))) as ProviderCompletionBody;

      if (!res.ok) {
        const msg = body.error?.message || `${target.provider} error (${res.status})`;
        if (res.status === 404) setModelCooldown(cooldownKey, COOLDOWN_404_MS);
        else if (res.status === 402) setModelCooldown(cooldownKey, COOLDOWN_402_MS);
        else if (res.status === 429) setModelCooldown(cooldownKey, COOLDOWN_429_MS);
        else if (res.status >= 500) setModelCooldown(cooldownKey, COOLDOWN_5XX_MS);

        lastError = new OpenRouterRequestError(msg, res.status);
        if (i < targets.length - 1) {
          await sleep(150);
          continue;
        }
        break;
      }

      if (body.error?.message) {
        setModelCooldown(cooldownKey, COOLDOWN_5XX_MS);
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
          `Model ${cooldownKey} returned unparseable ideas JSON.`,
          502
        );
        continue;
      }

      return {
        domain: detectedDomain,
        ideas: deduped,
        modelUsed: cooldownKey,
      };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setModelCooldown(cooldownKey, COOLDOWN_5XX_MS);
        lastError = new OpenRouterRequestError(`${target.provider} timed out.`, 504);
      } else if (error instanceof OpenRouterRequestError) {
        lastError = error;
      } else {
        lastError = new OpenRouterRequestError(
          `Failed to reach ${target.provider}.`,
          502
        );
      }
      if (i < targets.length - 1) {
        await sleep(150);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw (
    lastError ??
    new OpenRouterRequestError("All AI models are currently unavailable.", 503)
  );
}
