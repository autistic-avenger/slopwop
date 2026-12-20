import { streamIdeasFromOpenRouter } from "@/lib/ai/openrouter";
import { IDEA_BATCH_SIZE } from "@/lib/ai/prompts";
import {
  createIdeaId,
  normalizeDomainSlug,
  normalizeIdeaKey,
  sanitizeDomainInput,
  type FeedbackSample,
  type IdeaCard,
  type IdeasApiResponse,
  type SwipeDirection,
  type TasteProfile,
} from "@/lib/ideas/schema";

interface DomainAlias {
  domain: string;
  domainSlug: string;
  updatedAt: number;
}

interface DomainPoolEntry {
  domain: string;
  ideas: IdeaCard[];
  updatedAt: number;
}

interface IdeaStat {
  likes: number;
  passes: number;
}

interface DomainFeedback {
  liked: FeedbackSample[];
  rejected: FeedbackSample[];
  fieldScores: Map<string, number>;
}

interface InFlightStream {
  domain: string | null;
  cards: IdeaCard[];
  domainListeners: Set<(domain: string) => void>;
  ideaListeners: Set<(card: IdeaCard) => void>;
  done: Promise<{ domain: string; cards: IdeaCard[] }>;
}

interface PoolStore {
  aliases: Map<string, DomainAlias>;
  domains: Map<string, DomainPoolEntry>;
  ideaStats: Map<string, IdeaStat>;
  feedback: Map<string, DomainFeedback>;
  inFlight: Map<string, InFlightStream>;
  rateLimits: Map<string, number[]>;
}

const POOL_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_DOMAINS = 200;
const MAX_IDEAS_PER_DOMAIN = 80;
const MAX_STORED_FEEDBACK = 30;
const MAX_ALIASES = 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_GENERATIONS_PER_WINDOW = 15;

// Phase 1 in-memory store (resets on server restart; not shared across instances).
// Phase 2/3 swap target: Postgres (`domains`, `domain_aliases`, `ideas`, `swipes`,
// `idea_stats`) + Upstash Redis (hot deck slices, single-flight pub/sub, rate limits).
const globalForPool = globalThis as typeof globalThis & {
  __slopwopPoolStore?: PoolStore;
};

function getStore(): PoolStore {
  if (!globalForPool.__slopwopPoolStore) {
    globalForPool.__slopwopPoolStore = {
      aliases: new Map(),
      domains: new Map(),
      ideaStats: new Map(),
      feedback: new Map(),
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

function resolveDomainAlias(inputSlug: string): {
  domain: string | null;
  domainSlug: string;
} {
  const store = getStore();
  const alias = store.aliases.get(inputSlug);
  if (!alias) {
    return { domain: null, domainSlug: inputSlug };
  }
  if (Date.now() - alias.updatedAt > POOL_TTL_MS) {
    store.aliases.delete(inputSlug);
    return { domain: null, domainSlug: inputSlug };
  }
  return { domain: alias.domain, domainSlug: alias.domainSlug };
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

  while (store.aliases.size > MAX_ALIASES) {
    const oldest = store.aliases.keys().next().value;
    if (!oldest) break;
    store.aliases.delete(oldest);
  }
}

function mergeCardIntoPool(
  store: PoolStore,
  domainSlug: string,
  domainLabel: string,
  card: IdeaCard
) {
  const current = store.domains.get(domainSlug);
  const existingList = current?.ideas ?? [];
  if (existingList.some((item) => item.id === card.id)) {
    return;
  }

  store.domains.set(domainSlug, {
    domain: domainLabel,
    ideas: [...existingList, card].slice(-MAX_IDEAS_PER_DOMAIN),
    updatedAt: Date.now(),
  });
  evictOldestIfNeeded(store);
}

function getIdeaScore(store: PoolStore, ideaId: string): number {
  const stat = store.ideaStats.get(ideaId);
  if (!stat) return 0;
  return stat.likes - stat.passes;
}

function isIdeaSuppressed(store: PoolStore, ideaId: string): boolean {
  const stat = store.ideaStats.get(ideaId);
  if (!stat) return false;
  if (stat.passes >= 2 && stat.likes === 0) return true;
  return stat.likes - stat.passes <= -2;
}

function getOrCreateFeedback(
  store: PoolStore,
  domainSlug: string
): DomainFeedback {
  let entry = store.feedback.get(domainSlug);
  if (!entry) {
    entry = { liked: [], rejected: [], fieldScores: new Map() };
    store.feedback.set(domainSlug, entry);
  }
  return entry;
}

function pushUniqueSample(list: FeedbackSample[], sample: FeedbackSample) {
  const key = normalizeIdeaKey(sample.idea);
  const existingIdx = list.findIndex(
    (item) => normalizeIdeaKey(item.idea) === key
  );
  if (existingIdx !== -1) {
    list.splice(existingIdx, 1);
  }
  list.unshift(sample);
  if (list.length > MAX_STORED_FEEDBACK) {
    list.length = MAX_STORED_FEEDBACK;
  }
}

export interface RecordSwipeFeedbackInput {
  domainSlug: string;
  ideaId: string;
  field: string;
  idea: string;
  stack: string;
  direction: SwipeDirection;
}

export function recordSwipeFeedback(input: RecordSwipeFeedbackInput) {
  const store = getStore();
  const resolved = resolveDomainAlias(normalizeDomainSlug(input.domainSlug));
  const canonicalSlug = resolved.domainSlug;

  const stat = store.ideaStats.get(input.ideaId) ?? { likes: 0, passes: 0 };
  if (input.direction === "right") stat.likes++;
  else stat.passes++;
  store.ideaStats.set(input.ideaId, stat);

  const feedback = getOrCreateFeedback(store, canonicalSlug);
  const sample: FeedbackSample = {
    field: input.field,
    idea: input.idea,
    stack: input.stack,
  };

  const prevScore = feedback.fieldScores.get(input.field) ?? 0;
  feedback.fieldScores.set(
    input.field,
    prevScore + (input.direction === "right" ? 1 : -1)
  );

  if (input.direction === "right") {
    pushUniqueSample(feedback.liked, sample);
  } else {
    pushUniqueSample(feedback.rejected, sample);
  }

  return { canonicalSlug, stat };
}

function buildMergedTaste(
  store: PoolStore,
  domainSlug: string,
  clientTaste?: TasteProfile
): TasteProfile | undefined {
  const serverFeedback = store.feedback.get(domainSlug);

  const mergeSamples = (
    primary: FeedbackSample[],
    secondary: FeedbackSample[],
    limit: number
  ): FeedbackSample[] => {
    const seen = new Set<string>();
    const out: FeedbackSample[] = [];
    for (const item of [...primary, ...secondary]) {
      const key = normalizeIdeaKey(item.idea);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  };

  const liked = mergeSamples(
    clientTaste?.liked ?? [],
    serverFeedback?.liked ?? [],
    10
  );
  const rejected = mergeSamples(
    clientTaste?.rejected ?? [],
    serverFeedback?.rejected ?? [],
    14
  );

  const preferredSet = new Set<string>(clientTaste?.preferredFields ?? []);
  const dislikedSet = new Set<string>(clientTaste?.dislikedFields ?? []);

  if (serverFeedback) {
    const sortedFields = [...serverFeedback.fieldScores.entries()].sort(
      (a, b) => b[1] - a[1]
    );
    for (const [field, score] of sortedFields) {
      if (score >= 2) preferredSet.add(field);
      else if (score <= -2) dislikedSet.add(field);
    }
  }

  const preferredFields = [...preferredSet].slice(0, 8);
  const dislikedFields = [...dislikedSet]
    .filter((f) => !preferredSet.has(f))
    .slice(0, 8);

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

function getOrStartInFlight(
  rawInput: string,
  inputSlug: string,
  initialSlug: string,
  taste?: TasteProfile,
  bypassCoalesce = false
): InFlightStream {
  const store = getStore();
  if (!bypassCoalesce) {
    const existing = store.inFlight.get(initialSlug);
    if (existing) {
      return existing;
    }
  }

  const current = getFreshEntry(initialSlug);
  const avoidIdeas = current
    ? current.ideas.slice(-14).map((item) => item.idea)
    : [];

  let resolvedDomain = current?.domain ?? null;
  let resolvedSlug = initialSlug;

  const entry: InFlightStream = {
    domain: resolvedDomain,
    cards: [],
    domainListeners: new Set(),
    ideaListeners: new Set(),
    done: Promise.resolve({ domain: initialSlug, cards: [] }),
  };

  const seenIds = new Set<string>();

  const done = (async () => {
    try {
      const result = await streamIdeasFromOpenRouter({
        input: rawInput,
        avoidIdeas,
        taste,
        count: IDEA_BATCH_SIZE,
        onDomain: (detectedDomain) => {
          resolvedDomain = detectedDomain;
          resolvedSlug = normalizeDomainSlug(detectedDomain);
          entry.domain = detectedDomain;

          store.aliases.set(inputSlug, {
            domain: detectedDomain,
            domainSlug: resolvedSlug,
            updatedAt: Date.now(),
          });
          evictOldestIfNeeded(store);

          for (const listener of entry.domainListeners) {
            listener(detectedDomain);
          }
        },
        onIdea: (rawIdea) => {
          const targetSlug = resolvedSlug || initialSlug;
          const label = resolvedDomain || rawInput;
          const card: IdeaCard = {
            id: createIdeaId(targetSlug, rawIdea.idea),
            ...rawIdea,
          };
          if (seenIds.has(card.id)) return;
          seenIds.add(card.id);
          entry.cards.push(card);
          mergeCardIntoPool(store, targetSlug, label, card);

          for (const listener of entry.ideaListeners) {
            listener(card);
          }
        },
      });

      const finalDomain = result.domain || resolvedDomain || rawInput;
      return { domain: finalDomain, cards: entry.cards };
    } finally {
      if (!bypassCoalesce && store.inFlight.get(initialSlug) === entry) {
        store.inFlight.delete(initialSlug);
      }
    }
  })();

  entry.done = done;
  if (!bypassCoalesce) {
    store.inFlight.set(initialSlug, entry);
  }
  return entry;
}

export interface StreamIdeasOptions {
  rawDomain: string;
  excludeIds?: string[];
  taste?: TasteProfile;
  preferFresh?: boolean;
  clientKey: string;
  batchSize?: number;
  onMeta?: (meta: {
    domain: string | null;
    domainSlug: string;
    source: "cache" | "openrouter";
  }) => void;
  onDomain?: (info: { domain: string; domainSlug: string }) => void;
  onIdea: (card: IdeaCard) => void;
}

export type StreamIdeasResult =
  | {
      ok: true;
      domain: string;
      domainSlug: string;
      source: "cache" | "openrouter";
      count: number;
    }
  | { ok: false; status: number; error: string };

export async function streamIdeasBatch({
  rawDomain,
  excludeIds = [],
  taste,
  preferFresh = false,
  clientKey,
  batchSize = IDEA_BATCH_SIZE,
  onMeta,
  onDomain,
  onIdea,
}: StreamIdeasOptions): Promise<StreamIdeasResult> {
  const input = sanitizeDomainInput(rawDomain);
  if (!input) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a domain or problem statement.",
    };
  }

  const store = getStore();
  const inputSlug = normalizeDomainSlug(input);
  const alias = resolveDomainAlias(inputSlug);
  const activeSlug = alias.domainSlug;

  const excluded = new Set(excludeIds);
  const emitted = new Set<string>();
  let emittedCount = 0;
  let activeDomain = alias.domain;

  const emitCard = (card: IdeaCard) => {
    if (emittedCount >= batchSize) return;
    if (excluded.has(card.id) || emitted.has(card.id)) return;
    emitted.add(card.id);
    emittedCount++;
    onIdea(card);
  };

  const cached = getFreshEntry(activeSlug);
  const mergedTaste = buildMergedTaste(store, activeSlug, taste);
  const dislikedFieldSet = new Set(
    (mergedTaste?.dislikedFields ?? []).map((f) => f.toLowerCase())
  );

  const unseenCached = cached
    ? cached.ideas
        .filter(
          (item) =>
            !excluded.has(item.id) &&
            !isIdeaSuppressed(store, item.id) &&
            !dislikedFieldSet.has(item.field.toLowerCase())
        )
        .sort((a, b) => getIdeaScore(store, b.id) - getIdeaScore(store, a.id))
    : [];

  const canServePureCache =
    !preferFresh && unseenCached.length >= Math.min(batchSize, 5);

  if (canServePureCache) {
    const label = activeDomain || cached?.domain || input;
    onMeta?.({ domain: label, domainSlug: activeSlug, source: "cache" });
    onDomain?.({ domain: label, domainSlug: activeSlug });
    for (const card of unseenCached) {
      emitCard(card);
    }
    return {
      ok: true,
      domain: label,
      domainSlug: activeSlug,
      source: "cache",
      count: emittedCount,
    };
  }

  const hasExistingInFlight = !preferFresh && store.inFlight.has(activeSlug);

  if (!hasExistingInFlight && !checkGenerationRateLimit(clientKey)) {
    if (unseenCached.length > 0) {
      const label = activeDomain || cached?.domain || input;
      onMeta?.({ domain: label, domainSlug: activeSlug, source: "cache" });
      onDomain?.({ domain: label, domainSlug: activeSlug });
      for (const card of unseenCached) {
        emitCard(card);
      }
      return {
        ok: true,
        domain: label,
        domainSlug: activeSlug,
        source: "cache",
        count: emittedCount,
      };
    }
    return {
      ok: false,
      status: 429,
      error: "Too many idea generations right now. Wait a moment and retry.",
    };
  }

  onMeta?.({
    domain: activeDomain,
    domainSlug: activeSlug,
    source: "openrouter",
  });

  if (activeDomain) {
    onDomain?.({ domain: activeDomain, domainSlug: activeSlug });
  }

  // Serve any un-suppressed warm partial-cache cards immediately unless user requested fresh taste calibration.
  if (!preferFresh) {
    for (const card of unseenCached) {
      emitCard(card);
    }
  }

  const bypassCoalesce = Boolean(
    preferFresh &&
      mergedTaste &&
      (mergedTaste.liked.length > 0 || mergedTaste.rejected.length > 0)
  );

  const inFlight = getOrStartInFlight(
    input,
    inputSlug,
    activeSlug,
    mergedTaste,
    bypassCoalesce
  );

  if (inFlight.domain && !activeDomain) {
    activeDomain = inFlight.domain;
    onDomain?.({
      domain: inFlight.domain,
      domainSlug: normalizeDomainSlug(inFlight.domain),
    });
  }

  for (const card of inFlight.cards) {
    emitCard(card);
  }

  const domainListener = (detected: string) => {
    activeDomain = detected;
    onDomain?.({
      domain: detected,
      domainSlug: normalizeDomainSlug(detected),
    });
  };
  const ideaListener = (card: IdeaCard) => {
    emitCard(card);
  };

  inFlight.domainListeners.add(domainListener);
  inFlight.ideaListeners.add(ideaListener);

  try {
    const result = await inFlight.done;
    const finalDomain = activeDomain || result.domain;
    const finalSlug = normalizeDomainSlug(finalDomain);

    if (emittedCount === 0 && result.cards.length > 0) {
      for (const card of result.cards) {
        if (emittedCount >= batchSize) break;
        if (emitted.has(card.id)) continue;
        emitted.add(card.id);
        emittedCount++;
        onIdea(card);
      }
    }

    return {
      ok: true,
      domain: finalDomain,
      domainSlug: finalSlug,
      source: "openrouter",
      count: emittedCount,
    };
  } finally {
    inFlight.domainListeners.delete(domainListener);
    inFlight.ideaListeners.delete(ideaListener);
  }
}

export interface GetIdeasBatchOptions {
  rawDomain: string;
  excludeIds?: string[];
  taste?: TasteProfile;
  preferFresh?: boolean;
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
  let domain = options.rawDomain;
  let domainSlug = "";
  let source: "cache" | "openrouter" = "openrouter";

  const result = await streamIdeasBatch({
    ...options,
    onMeta: (meta) => {
      if (meta.domain) domain = meta.domain;
      domainSlug = meta.domainSlug;
      source = meta.source;
    },
    onDomain: (info) => {
      domain = info.domain;
      domainSlug = info.domainSlug;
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
      domain: result.domain || domain,
      domainSlug: result.domainSlug || domainSlug,
      ideas,
      source,
    },
  };
}
