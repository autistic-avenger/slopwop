import { streamIdeasFromOpenRouter } from "@/lib/ai/openrouter";
import { IDEA_BATCH_SIZE, PROMPT_VERSION } from "@/lib/ai/prompts";
import { getDb } from "@/lib/db";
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
import { getSeedDomain, SEED_DOMAINS } from "@/lib/ideas/seed";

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
  seededDb: boolean;
  aliases: Map<string, DomainAlias>;
  domains: Map<string, DomainPoolEntry>;
  ideaStats: Map<string, IdeaStat>;
  feedback: Map<string, DomainFeedback>;
  inFlight: Map<string, InFlightStream>;
  rateLimits: Map<string, number[]>;
}

const POOL_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_DOMAINS = 200;
const MAX_IDEAS_PER_DOMAIN = 250;
const MAX_STORED_FEEDBACK = 30;
const MAX_ALIASES = 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_GENERATIONS_PER_WINDOW = 20;
const REFILL_LOW_WATERMARK = 16;

// L1 in-memory cache + single-flight fan-out backed durably by Neon Postgres (L2).
const globalForPool = globalThis as typeof globalThis & {
  __slopwopPoolStore?: PoolStore;
};

function getStore(): PoolStore {
  if (!globalForPool.__slopwopPoolStore) {
    const domains = new Map<string, DomainPoolEntry>();
    const now = Date.now();
    for (const seed of SEED_DOMAINS) {
      domains.set(seed.domainSlug, {
        domain: seed.domain,
        ideas: [...seed.ideas],
        updatedAt: now,
      });
    }

    globalForPool.__slopwopPoolStore = {
      seededDb: false,
      aliases: new Map(),
      domains,
      ideaStats: new Map(),
      feedback: new Map(),
      inFlight: new Map(),
      rateLimits: new Map(),
    };
  }
  return globalForPool.__slopwopPoolStore;
}

export async function ensureSeededInDb() {
  const sql = getDb();
  const store = getStore();
  if (!sql || store.seededDb) return;

  try {
    const existing = await sql`SELECT COUNT(*)::int AS cnt FROM ideas WHERE source = 'seed'`;
    if (Number(existing[0]?.cnt ?? 0) >= 60) {
      store.seededDb = true;
      return;
    }

    const domainSlugs = SEED_DOMAINS.map((s) => s.domainSlug);
    const domainNames = SEED_DOMAINS.map((s) => s.domain);
    await sql`
      INSERT INTO domains (slug, name)
      SELECT * FROM unnest(${domainSlugs}::text[], ${domainNames}::text[])
      ON CONFLICT (slug) DO NOTHING
    `;

    const ids: string[] = [];
    const ideaSlugs: string[] = [];
    const fields: string[] = [];
    const ideas: string[] = [];
    const stacks: string[] = [];
    const versions: string[] = [];
    for (const seed of SEED_DOMAINS) {
      for (const item of seed.ideas) {
        ids.push(item.id);
        ideaSlugs.push(seed.domainSlug);
        fields.push(item.field);
        ideas.push(item.idea);
        stacks.push(item.stack);
        versions.push(PROMPT_VERSION);
      }
    }

    await sql`
      INSERT INTO ideas (id, domain_slug, field, idea, stack, source, prompt_version)
      SELECT id, domain_slug, field, idea, stack, 'seed', prompt_version
      FROM unnest(
        ${ids}::text[],
        ${ideaSlugs}::text[],
        ${fields}::text[],
        ${ideas}::text[],
        ${stacks}::text[],
        ${versions}::text[]
      ) AS t(id, domain_slug, field, idea, stack, prompt_version)
      ON CONFLICT (id) DO NOTHING
    `;

    store.seededDb = true;
  } catch (err) {
    console.error("Failed to seed Neon DB:", err);
  }
}

async function upsertDomainInDb(
  domainSlug: string,
  name: string,
  inputSlug?: string,
  incrementView = false
) {
  const sql = getDb();
  if (!sql) return;

  try {
    await sql`
      INSERT INTO domains (slug, name, view_count, updated_at)
      VALUES (${domainSlug}, ${name}, ${incrementView ? 1 : 0}, NOW())
      ON CONFLICT (slug) DO UPDATE SET
        view_count = domains.view_count + ${incrementView ? 1 : 0},
        updated_at = NOW()
    `;
    if (inputSlug && inputSlug !== domainSlug) {
      await sql`
        INSERT INTO domain_aliases (input_slug, domain_slug)
        VALUES (${inputSlug}, ${domainSlug})
        ON CONFLICT (input_slug) DO UPDATE SET
          domain_slug = EXCLUDED.domain_slug
      `;
    }
  } catch (err) {
    console.error("Failed to upsert domain in Neon:", err);
  }
}

async function persistIdeaInDb(
  domainSlug: string,
  domainName: string,
  card: IdeaCard
) {
  const sql = getDb();
  if (!sql) return;

  try {
    await sql`
      INSERT INTO domains (slug, name, updated_at)
      VALUES (${domainSlug}, ${domainName}, NOW())
      ON CONFLICT (slug) DO NOTHING
    `;
    await sql`
      INSERT INTO ideas (id, domain_slug, field, idea, stack, source, prompt_version)
      VALUES (${card.id}, ${domainSlug}, ${card.field}, ${card.idea}, ${card.stack}, 'openrouter', ${PROMPT_VERSION})
      ON CONFLICT (id) DO NOTHING
    `;
  } catch (err) {
    console.error("Failed to persist idea in Neon:", err);
  }
}

async function resolveDomainAlias(inputSlug: string): Promise<{
  domain: string | null;
  domainSlug: string;
}> {
  const store = getStore();
  const cached = store.aliases.get(inputSlug);
  if (cached && Date.now() - cached.updatedAt <= POOL_TTL_MS) {
    return { domain: cached.domain, domainSlug: cached.domainSlug };
  }

  const sql = getDb();
  if (sql) {
    try {
      const rows = await sql`
        SELECT d.slug, d.name
        FROM domains d
        WHERE d.slug = ${inputSlug}
        UNION ALL
        SELECT d.slug, d.name
        FROM domain_aliases a
        JOIN domains d ON d.slug = a.domain_slug
        WHERE a.input_slug = ${inputSlug}
        LIMIT 1
      `;
      if (rows[0]) {
        const domain = String(rows[0].name);
        const domainSlug = String(rows[0].slug);
        store.aliases.set(inputSlug, {
          domain,
          domainSlug,
          updatedAt: Date.now(),
        });
        return { domain, domainSlug };
      }
    } catch (err) {
      console.error("Failed to resolve alias from Neon:", err);
    }
  }

  const seed = getSeedDomain(inputSlug);
  if (seed) {
    return { domain: seed.domain, domainSlug: seed.domainSlug };
  }

  return { domain: null, domainSlug: inputSlug };
}

async function loadDomainFromDb(domainSlug: string): Promise<DomainPoolEntry | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    const [domainRows, ideaRows] = await Promise.all([
      sql`SELECT name FROM domains WHERE slug = ${domainSlug} LIMIT 1`,
      sql`
        SELECT id, field, idea, stack, likes::int, passes::int
        FROM ideas
        WHERE domain_slug = ${domainSlug}
          AND NOT (passes >= 2 AND likes = 0)
          AND (likes - passes) > -2
        ORDER BY (likes - passes) DESC, created_at DESC
        LIMIT ${MAX_IDEAS_PER_DOMAIN}
      `,
    ]);

    if (ideaRows.length === 0) return null;

    const store = getStore();
    const ideas: IdeaCard[] = [];
    for (const row of ideaRows) {
      const card: IdeaCard = {
        id: String(row.id),
        field: String(row.field),
        idea: String(row.idea),
        stack: String(row.stack),
      };
      ideas.push(card);
      store.ideaStats.set(card.id, {
        likes: Number(row.likes ?? 0),
        passes: Number(row.passes ?? 0),
      });
    }

    const domainName = domainRows[0]?.name
      ? String(domainRows[0].name)
      : getSeedDomain(domainSlug)?.domain || domainSlug;

    const entry: DomainPoolEntry = {
      domain: domainName,
      ideas,
      updatedAt: Date.now(),
    };
    store.domains.set(domainSlug, entry);
    return entry;
  } catch (err) {
    console.error("Failed to load domain ideas from Neon:", err);
    return null;
  }
}

async function loadDomainFeedbackFromDb(
  domainSlug: string
): Promise<DomainFeedback | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    const [likedRows, rejectedRows, fieldRows] = await Promise.all([
      sql`
        SELECT field, idea, stack
        FROM swipes
        WHERE domain_slug = ${domainSlug} AND direction = 'right'
        ORDER BY created_at DESC
        LIMIT 10
      `,
      sql`
        SELECT field, idea, stack
        FROM swipes
        WHERE domain_slug = ${domainSlug} AND direction = 'left'
        ORDER BY created_at DESC
        LIMIT 14
      `,
      sql`
        SELECT
          field,
          SUM(CASE WHEN direction = 'right' THEN 1 ELSE -1 END)::int AS score
        FROM swipes
        WHERE domain_slug = ${domainSlug}
        GROUP BY field
      `,
    ]);

    const fieldScores = new Map<string, number>();
    for (const row of fieldRows) {
      fieldScores.set(String(row.field), Number(row.score ?? 0));
    }

    const entry: DomainFeedback = {
      liked: likedRows.map((r) => ({
        field: String(r.field),
        idea: String(r.idea),
        stack: String(r.stack),
      })),
      rejected: rejectedRows.map((r) => ({
        field: String(r.field),
        idea: String(r.idea),
        stack: String(r.stack),
      })),
      fieldScores,
    };
    getStore().feedback.set(domainSlug, entry);
    return entry;
  } catch (err) {
    console.error("Failed to load feedback from Neon:", err);
    return null;
  }
}

function getFreshEntry(domainSlug: string): DomainPoolEntry | null {
  const store = getStore();
  const entry = store.domains.get(domainSlug);
  if (!entry) {
    const seed = getSeedDomain(domainSlug);
    if (!seed) return null;
    const hydrated: DomainPoolEntry = {
      domain: seed.domain,
      ideas: [...seed.ideas],
      updatedAt: Date.now(),
    };
    store.domains.set(domainSlug, hydrated);
    return hydrated;
  }

  if (Date.now() - entry.updatedAt > POOL_TTL_MS && !getSeedDomain(domainSlug)) {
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
  visitorId?: string;
  domainSlug: string;
  ideaId: string;
  field: string;
  idea: string;
  stack: string;
  direction: SwipeDirection;
}

export async function recordSwipeFeedback(input: RecordSwipeFeedbackInput) {
  const store = getStore();
  const resolved = await resolveDomainAlias(
    normalizeDomainSlug(input.domainSlug)
  );
  const canonicalSlug = resolved.domainSlug;
  const domainLabel = resolved.domain || canonicalSlug;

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

  const sql = getDb();
  if (sql) {
    try {
      await sql`
        INSERT INTO domains (slug, name, updated_at)
        VALUES (${canonicalSlug}, ${domainLabel}, NOW())
        ON CONFLICT (slug) DO NOTHING
      `;
      await sql`
        INSERT INTO swipes (visitor_id, domain_slug, idea_id, direction, field, idea, stack)
        VALUES (
          ${input.visitorId ?? null},
          ${canonicalSlug},
          ${input.ideaId},
          ${input.direction},
          ${input.field},
          ${input.idea},
          ${input.stack}
        )
      `;
      if (input.direction === "right") {
        await sql`
          UPDATE ideas SET likes = likes + 1 WHERE id = ${input.ideaId}
        `;
      } else {
        await sql`
          UPDATE ideas SET passes = passes + 1 WHERE id = ${input.ideaId}
        `;
      }
    } catch (err) {
      console.error("Failed to persist swipe feedback to Neon:", err);
    }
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
  const pendingWrites: Array<Promise<void>> = [];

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
          pendingWrites.push(
            upsertDomainInDb(resolvedSlug, detectedDomain, inputSlug, false)
          );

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
          pendingWrites.push(persistIdeaInDb(targetSlug, label, card));

          for (const listener of entry.ideaListeners) {
            listener(card);
          }
        },
      });

      const finalDomain = result.domain || resolvedDomain || rawInput;
      await Promise.allSettled(pendingWrites);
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

export async function refillDomainPoolInBackground(
  rawDomain: string,
  taste?: TasteProfile
) {
  const input = sanitizeDomainInput(rawDomain);
  if (!input) return;

  await ensureSeededInDb();
  const store = getStore();
  const inputSlug = normalizeDomainSlug(input);
  const alias = await resolveDomainAlias(inputSlug);
  const activeSlug = alias.domainSlug;

  if (store.inFlight.has(activeSlug)) {
    await store.inFlight.get(activeSlug)?.done.catch(() => undefined);
    return;
  }

  await loadDomainFeedbackFromDb(activeSlug);
  const mergedTaste = buildMergedTaste(store, activeSlug, taste);

  try {
    const task = getOrStartInFlight(input, inputSlug, activeSlug, mergedTaste, false);
    await task.done;
  } catch (err) {
    console.error("Background pool refill failed:", err);
  }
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
    needsRefill?: boolean;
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
      needsRefill: boolean;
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

  await ensureSeededInDb();

  const store = getStore();
  const inputSlug = normalizeDomainSlug(input);
  const alias = await resolveDomainAlias(inputSlug);
  const activeSlug = alias.domainSlug;

  // Always hydrate from Neon when L1 cache doesn't have enough unseen cards.
  let cached = getFreshEntry(activeSlug);
  const excluded = new Set(excludeIds);
  const countUnseen = (entry: DomainPoolEntry | null) =>
    entry
      ? entry.ideas.filter(
          (item) => !excluded.has(item.id) && !isIdeaSuppressed(store, item.id)
        ).length
      : 0;

  if (countUnseen(cached) < batchSize) {
    const fromDb = await loadDomainFromDb(activeSlug);
    if (fromDb) cached = fromDb;
  }

  if (!store.feedback.has(activeSlug)) {
    await loadDomainFeedbackFromDb(activeSlug);
  }

  const emitted = new Set<string>();
  let emittedCount = 0;
  let activeDomain = alias.domain || cached?.domain || null;

  const emitCard = (card: IdeaCard) => {
    if (emittedCount >= batchSize) return;
    if (excluded.has(card.id) || emitted.has(card.id)) return;
    emitted.add(card.id);
    emittedCount++;
    onIdea(card);
  };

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

  // Serve immediately from Neon/L1 whenever we have cards so swiping NEVER stalls!
  const remainingAfterServe = Math.max(0, unseenCached.length - batchSize);
  const needsRefill = remainingAfterServe < REFILL_LOW_WATERMARK;

  if (!preferFresh && unseenCached.length >= Math.min(batchSize, 6)) {
    const label = activeDomain || input;
    void upsertDomainInDb(activeSlug, label, inputSlug, true);
    onMeta?.({
      domain: label,
      domainSlug: activeSlug,
      source: "cache",
      needsRefill,
    });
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
      needsRefill,
    };
  }

  const hasExistingInFlight = !preferFresh && store.inFlight.has(activeSlug);

  if (!hasExistingInFlight && !checkGenerationRateLimit(clientKey)) {
    if (unseenCached.length > 0) {
      const label = activeDomain || input;
      onMeta?.({
        domain: label,
        domainSlug: activeSlug,
        source: "cache",
        needsRefill: false,
      });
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
        needsRefill: false,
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
    needsRefill: false,
  });

  if (activeDomain) {
    onDomain?.({ domain: activeDomain, domainSlug: activeSlug });
  }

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
    void upsertDomainInDb(finalSlug, finalDomain, inputSlug, true);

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
      needsRefill: false,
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
  | { ok: true; data: IdeasApiResponse; needsRefill: boolean }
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
    needsRefill: result.needsRefill,
  };
}
