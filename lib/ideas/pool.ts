import { generateIdeasFromOpenRouter } from "@/lib/ai/openrouter";
import { IDEA_BATCH_SIZE } from "@/lib/ai/prompts";
import {
  createIdeaId,
  normalizeDomainSlug,
  sanitizeDomainInput,
  type IdeaCard,
  type IdeasApiResponse,
} from "@/lib/ideas/schema";

interface DomainPoolEntry {
  ideas: IdeaCard[];
  updatedAt: number;
}

interface PoolStore {
  domains: Map<string, DomainPoolEntry>;
  inFlight: Map<string, Promise<IdeaCard[]>>;
  rateLimits: Map<string, number[]>;
}

const POOL_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_DOMAINS = 200;
const MAX_IDEAS_PER_DOMAIN = 80;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_GENERATIONS_PER_WINDOW = 15;

// Phase 1 in-memory store. For Phase 2/3 (100k -> 10M users), replace these
// maps with Upstash Redis (hot slices, single-flight lock, rate limits) and
// Postgres + async queue workers while keeping getIdeasBatch's contract intact.
const globalForPool = globalThis as typeof globalThis & {
  __slopwopPoolStore?: PoolStore;
};

function getStore(): PoolStore {
  if (!globalForPool.__slopwopPoolStore) {
    globalForPool.__slopwopPoolStore = {
      domains: new Map(),
      inFlight: new Map(),
      rateLimits: new Map(),
    };
  }
  return globalForPool.__slopwopPoolStore;
}

function getFreshEntry(domainSlug: string): DomainPoolEntry | null {
  const store = getStore();
  const entry = store.domains.get(domainSlug);
  if (!entry) return null;

  if (Date.now() - entry.updatedAt > POOL_TTL_MS) {
    store.domains.delete(domainSlug);
    return null;
  }

  return entry;
}

function evictOldestIfNeeded(store: PoolStore) {
  while (store.domains.size > MAX_CACHED_DOMAINS) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, entry] of store.domains) {
      if (entry.updatedAt < oldestTime) {
        oldestTime = entry.updatedAt;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    store.domains.delete(oldestKey);
  }
}

export function checkGenerationRateLimit(clientKey: string): boolean {
  const store = getStore();
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const recent = (store.rateLimits.get(clientKey) ?? []).filter(
    (timestamp) => timestamp > windowStart
  );

  if (recent.length >= MAX_GENERATIONS_PER_WINDOW) {
    store.rateLimits.set(clientKey, recent);
    return false;
  }

  recent.push(now);
  store.rateLimits.set(clientKey, recent);

  if (store.rateLimits.size > 5000) {
    for (const [key, timestamps] of store.rateLimits) {
      const active = timestamps.filter((t) => t > windowStart);
      if (active.length === 0) store.rateLimits.delete(key);
      else store.rateLimits.set(key, active);
    }
  }

  return true;
}

async function generateAndMerge(
  domain: string,
  domainSlug: string
): Promise<IdeaCard[]> {
  const store = getStore();
  const existing = store.inFlight.get(domainSlug);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    const current = getFreshEntry(domainSlug);
    const avoidIdeas = current
      ? current.ideas.slice(-14).map((item) => item.idea)
      : [];

    const rawIdeas = await generateIdeasFromOpenRouter(
      domain,
      avoidIdeas,
      IDEA_BATCH_SIZE
    );

    const freshCards: IdeaCard[] = rawIdeas.map((item) => ({
      id: createIdeaId(domainSlug, item.idea),
      ...item,
    }));

    const existingList = current?.ideas ?? [];
    const seenIds = new Set(existingList.map((item) => item.id));
    const merged = [...existingList];

    for (const card of freshCards) {
      if (seenIds.has(card.id)) continue;
      seenIds.add(card.id);
      merged.push(card);
    }

    store.domains.set(domainSlug, {
      ideas: merged.slice(-MAX_IDEAS_PER_DOMAIN),
      updatedAt: Date.now(),
    });
    evictOldestIfNeeded(store);

    return freshCards;
  })();

  store.inFlight.set(domainSlug, task);
  try {
    return await task;
  } finally {
    store.inFlight.delete(domainSlug);
  }
}

export interface GetIdeasBatchOptions {
  rawDomain: string;
  excludeIds?: string[];
  clientKey: string;
  batchSize?: number;
}

export type GetIdeasBatchResult =
  | { ok: true; data: IdeasApiResponse }
  | { ok: false; status: number; error: string };

export async function getIdeasBatch({
  rawDomain,
  excludeIds = [],
  clientKey,
  batchSize = IDEA_BATCH_SIZE,
}: GetIdeasBatchOptions): Promise<GetIdeasBatchResult> {
  const domain = sanitizeDomainInput(rawDomain);
  if (!domain) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a domain or problem statement.",
    };
  }

  const domainSlug = normalizeDomainSlug(domain);
  const excluded = new Set(excludeIds);
  const cached = getFreshEntry(domainSlug);
  const unseenCached = cached
    ? cached.ideas.filter((item) => !excluded.has(item.id))
    : [];

  if (unseenCached.length >= Math.min(batchSize, 5)) {
    return {
      ok: true,
      data: {
        ideas: unseenCached.slice(0, batchSize),
        domainSlug,
        source: "cache",
      },
    };
  }

  if (!checkGenerationRateLimit(clientKey)) {
    if (unseenCached.length > 0) {
      return {
        ok: true,
        data: {
          ideas: unseenCached.slice(0, batchSize),
          domainSlug,
          source: "cache",
        },
      };
    }
    return {
      ok: false,
      status: 429,
      error: "Too many idea generations right now. Wait a moment and retry.",
    };
  }

  const generated = await generateAndMerge(domain, domainSlug);
  const freshUnseen = generated.filter((item) => !excluded.has(item.id));
  const combined: IdeaCard[] = [];
  const usedIds = new Set<string>();

  for (const card of [...freshUnseen, ...unseenCached]) {
    if (usedIds.has(card.id)) continue;
    usedIds.add(card.id);
    combined.push(card);
    if (combined.length >= batchSize) break;
  }

  return {
    ok: true,
    data: {
      ideas: combined.length > 0 ? combined : generated.slice(0, batchSize),
      domainSlug,
      source: "openrouter",
    },
  };
}
