import { streamIdeasFromOpenRouter } from "@/lib/ai/openrouter";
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

interface InFlightStream {
  cards: IdeaCard[];
  listeners: Set<(card: IdeaCard) => void>;
  done: Promise<IdeaCard[]>;
}

interface PoolStore {
  domains: Map<string, DomainPoolEntry>;
  inFlight: Map<string, InFlightStream>;
  rateLimits: Map<string, number[]>;
}

const POOL_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_DOMAINS = 200;
const MAX_IDEAS_PER_DOMAIN = 80;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_GENERATIONS_PER_WINDOW = 15;

// Phase 1 in-memory store. For Phase 2/3 (100k -> 10M users), replace these
// maps with Upstash Redis (hot slices, single-flight lock + pub/sub fan-out,
// rate limits) and Postgres + async queue workers.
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

function mergeCardIntoPool(store: PoolStore, domainSlug: string, card: IdeaCard) {
  const current = store.domains.get(domainSlug);
  const existingList = current?.ideas ?? [];
  if (existingList.some((item) => item.id === card.id)) {
    return;
  }

  store.domains.set(domainSlug, {
    ideas: [...existingList, card].slice(-MAX_IDEAS_PER_DOMAIN),
    updatedAt: Date.now(),
  });
  evictOldestIfNeeded(store);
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

function getOrStartInFlight(domain: string, domainSlug: string): InFlightStream {
  const store = getStore();
  const existing = store.inFlight.get(domainSlug);
  if (existing) {
    return existing;
  }

  const current = getFreshEntry(domainSlug);
  const avoidIdeas = current
    ? current.ideas.slice(-14).map((item) => item.idea)
    : [];

  const cards: IdeaCard[] = [];
  const listeners = new Set<(card: IdeaCard) => void>();
  const seenIds = new Set<string>();

  const done = (async () => {
    try {
      await streamIdeasFromOpenRouter(
        domain,
        avoidIdeas,
        IDEA_BATCH_SIZE,
        (rawIdea) => {
          const card: IdeaCard = {
            id: createIdeaId(domainSlug, rawIdea.idea),
            ...rawIdea,
          };
          if (seenIds.has(card.id)) return;
          seenIds.add(card.id);
          cards.push(card);
          mergeCardIntoPool(store, domainSlug, card);

          for (const listener of listeners) {
            listener(card);
          }
        }
      );
      return cards;
    } finally {
      store.inFlight.delete(domainSlug);
    }
  })();

  const entry: InFlightStream = { cards, listeners, done };
  store.inFlight.set(domainSlug, entry);
  return entry;
}

export interface StreamIdeasOptions {
  rawDomain: string;
  excludeIds?: string[];
  clientKey: string;
  batchSize?: number;
  onMeta?: (meta: { domainSlug: string; source: "cache" | "openrouter" }) => void;
  onIdea: (card: IdeaCard) => void;
}

export type StreamIdeasResult =
  | { ok: true; domainSlug: string; source: "cache" | "openrouter"; count: number }
  | { ok: false; status: number; error: string };

export async function streamIdeasBatch({
  rawDomain,
  excludeIds = [],
  clientKey,
  batchSize = IDEA_BATCH_SIZE,
  onMeta,
  onIdea,
}: StreamIdeasOptions): Promise<StreamIdeasResult> {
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
  const emitted = new Set<string>();
  let emittedCount = 0;

  const emitCard = (card: IdeaCard) => {
    if (emittedCount >= batchSize) return;
    if (excluded.has(card.id) || emitted.has(card.id)) return;
    emitted.add(card.id);
    emittedCount++;
    onIdea(card);
  };

  const cached = getFreshEntry(domainSlug);
  const unseenCached = cached
    ? cached.ideas.filter((item) => !excluded.has(item.id))
    : [];

  if (unseenCached.length >= Math.min(batchSize, 5)) {
    onMeta?.({ domainSlug, source: "cache" });
    for (const card of unseenCached) {
      emitCard(card);
    }
    return { ok: true, domainSlug, source: "cache", count: emittedCount };
  }

  const store = getStore();
  const hasExistingInFlight = store.inFlight.has(domainSlug);

  if (!hasExistingInFlight && !checkGenerationRateLimit(clientKey)) {
    if (unseenCached.length > 0) {
      onMeta?.({ domainSlug, source: "cache" });
      for (const card of unseenCached) {
        emitCard(card);
      }
      return { ok: true, domainSlug, source: "cache", count: emittedCount };
    }
    return {
      ok: false,
      status: 429,
      error: "Too many idea generations right now. Wait a moment and retry.",
    };
  }

  onMeta?.({ domainSlug, source: "openrouter" });

  // Serve any warm partial-cache cards immediately so the user never waits.
  for (const card of unseenCached) {
    emitCard(card);
  }

  const inFlight = getOrStartInFlight(domain, domainSlug);
  for (const card of inFlight.cards) {
    emitCard(card);
  }

  const listener = (card: IdeaCard) => {
    emitCard(card);
  };
  inFlight.listeners.add(listener);

  try {
    const allGenerated = await inFlight.done;
    if (emittedCount === 0 && allGenerated.length > 0) {
      // Fallback if every generated card matched excluded IDs.
      for (const card of allGenerated) {
        if (emittedCount >= batchSize) break;
        if (emitted.has(card.id)) continue;
        emitted.add(card.id);
        emittedCount++;
        onIdea(card);
      }
    }
  } finally {
    inFlight.listeners.delete(listener);
  }

  return { ok: true, domainSlug, source: "openrouter", count: emittedCount };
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

export async function getIdeasBatch(
  options: GetIdeasBatchOptions
): Promise<GetIdeasBatchResult> {
  const ideas: IdeaCard[] = [];
  let domainSlug = "";
  let source: "cache" | "openrouter" = "openrouter";

  const result = await streamIdeasBatch({
    ...options,
    onMeta: (meta) => {
      domainSlug = meta.domainSlug;
      source = meta.source;
    },
    onIdea: (card) => {
      ideas.push(card);
    },
  });

  if (!result.ok) {
    return result;
  }

  return {
    ok: true,
    data: {
      ideas,
      domainSlug: domainSlug || result.domainSlug,
      source,
    },
  };
}
