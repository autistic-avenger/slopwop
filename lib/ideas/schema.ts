export type SwipeDirection = "left" | "right";

export interface RawIdea {
  field: string;
  idea: string;
  stack: string;
}

export interface IdeaCard extends RawIdea {
  id: string;
}

export interface FeedbackSample {
  field: string;
  idea: string;
  stack: string;
}

export interface TasteProfile {
  liked: FeedbackSample[];
  rejected: FeedbackSample[];
  preferredFields: string[];
  dislikedFields: string[];
}

export interface IdeasApiResponse {
  domain: string;
  domainSlug: string;
  ideas: IdeaCard[];
  source: "cache" | "openrouter";
}

const MAX_DOMAIN_LENGTH = 160;
const MAX_DETECTED_DOMAIN_LENGTH = 48;
const MAX_SLUG_LENGTH = 80;
const MAX_FIELD_LENGTH = 32;
const MAX_IDEA_LENGTH = 280;
const MAX_STACK_LENGTH = 120;
const MAX_FEEDBACK_SAMPLES = 20;
const MAX_FIELD_PREFS = 10;

export function sanitizeDomainInput(input: string): string {
  return input
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DOMAIN_LENGTH);
}

export function sanitizeDetectedDomain(input: string): string | null {
  const cleaned = input
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  if (cleaned.length <= MAX_DETECTED_DOMAIN_LENGTH) return cleaned;
  return cleaned.slice(0, MAX_DETECTED_DOMAIN_LENGTH).trimEnd();
}

export function normalizeDomainSlug(input: string): string {
  const cleaned = sanitizeDomainInput(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH);

  return cleaned || "general";
}

export function normalizeIdeaKey(idea: string): string {
  return idea
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function createIdeaId(domainSlug: string, idea: string): string {
  const input = `${domainSlug}:${normalizeIdeaKey(idea)}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${domainSlug.slice(0, 24)}-${(hash >>> 0).toString(36)}`;
}

function clampText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

export function parseSingleIdea(
  item: unknown,
  fallbackField: string
): RawIdea | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;

  const rawIdea =
    record.idea ?? record.pitch ?? record.description ?? record.summary;
  const rawStackValue =
    record.stack ?? record.tech_stack ?? record.techStack ?? record.technologies;
  const rawStack = Array.isArray(rawStackValue)
    ? rawStackValue.filter((v): v is string => typeof v === "string").join(", ")
    : rawStackValue;
  const rawField = record.field ?? record.category ?? record.sector;

  const idea = clampText(rawIdea, MAX_IDEA_LENGTH);
  const stack = clampText(rawStack, MAX_STACK_LENGTH);
  const field =
    clampText(rawField, MAX_FIELD_LENGTH) ??
    clampText(fallbackField, MAX_FIELD_LENGTH) ??
    "Startup";

  if (!idea || !stack) return null;
  return { field, idea, stack };
}

export function parseFeedbackSample(item: unknown): FeedbackSample | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const field = clampText(record.field, MAX_FIELD_LENGTH);
  const idea = clampText(record.idea, MAX_IDEA_LENGTH);
  const stack = clampText(record.stack, MAX_STACK_LENGTH) ?? "";
  if (!field || !idea) return null;
  return { field, idea, stack };
}

export function parseTasteProfile(raw: unknown): TasteProfile | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;

  const sanitizeSamples = (value: unknown): FeedbackSample[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const results: FeedbackSample[] = [];
    for (const item of value) {
      const sample = parseFeedbackSample(item);
      if (!sample) continue;
      const key = normalizeIdeaKey(sample.idea);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      results.push(sample);
      if (results.length >= MAX_FEEDBACK_SAMPLES) break;
    }
    return results;
  };

  const sanitizeFields = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const results: string[] = [];
    for (const item of value) {
      const field = clampText(item, MAX_FIELD_LENGTH);
      if (!field) continue;
      const key = field.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(field);
      if (results.length >= MAX_FIELD_PREFS) break;
    }
    return results;
  };

  const liked = sanitizeSamples(record.liked);
  const rejected = sanitizeSamples(record.rejected);
  const preferredFields = sanitizeFields(record.preferredFields);
  const dislikedFields = sanitizeFields(record.dislikedFields);

  if (
    liked.length === 0 &&
    rejected.length === 0 &&
    preferredFields.length === 0 &&
    dislikedFields.length === 0
  ) {
    return undefined;
  }

  return { liked, rejected, preferredFields, dislikedFields };
}

export function parseIdeasPayload(
  raw: unknown,
  fallbackField: string
): RawIdea[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && "ideas" in raw && Array.isArray(raw.ideas)
      ? raw.ideas
      : null;

  if (!list) return [];

  const seen = new Set<string>();
  const results: RawIdea[] = [];

  for (const item of list) {
    const parsed = parseSingleIdea(item, fallbackField);
    if (!parsed) continue;

    const dedupKey = normalizeIdeaKey(parsed.idea);
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    results.push(parsed);
  }

  return results;
}
