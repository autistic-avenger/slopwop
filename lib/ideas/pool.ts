import { generateIdeasFromOpenRouter } from "@/lib/ai/openrouter";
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

interface PoolStore {
  seededDb: boolean;
  aliases: Map<string, DomainAlias>;
  domains: Map<string, DomainPoolEntry>;
  ideaStats: Map<string, IdeaStat>;
  feedback: Map<string, DomainFeedback>;
  inFlight: Map<string, Promise<{ domain: string; cards: IdeaCard[] }>>;
  rateLimits: Map<string, number[]>;
}

const POOL_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_DOMAINS = 200;
const MAX_IDEAS_PER_DOMAIN = 300;
const MAX_STORED_FEEDBACK = 30;
const MAX_ALIASES = 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_GENERATIONS_PER_WINDOW = 30;

// L1 in-memory cache + single-flight coalescing backed durably by Neon Postgres (L2).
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

function buildEmergencyFallbackIdeas(
  domainLabel: string,
  domainSlug: string,
  count: number
): IdeaCard[] {
  const cleanLabel = domainLabel.slice(0, 32).trim() || "Startup";
  const templates = [
    {
      field: cleanLabel,
      idea: `One-tap WhatsApp booking, automated reminders, and upfront deposit collection tailored for independent ${cleanLabel} businesses to cut no-shows and double repeat bookings.`,
      stack: "Next.js, WhatsApp API, Stripe, Postgres",
    },
    {
      field: cleanLabel,
      idea: `Automated quote and invoice generator for ${cleanLabel} teams: capture requirements from a single form or photo, price instantly, and collect deposits before work starts.`,
      stack: "Next.js PWA, Vision LLM, Stripe, Supabase",
    },
    {
      field: cleanLabel,
      idea: `Churn-rescue and win-back copilot for ${cleanLabel} operators that detects inactive customers after 14 days and sends personalized offers over SMS and email.`,
      stack: "Node.js, Twilio, Resend, Postgres",
    },
    {
      field: cleanLabel,
      idea: `Performance-based creator and referral marketplace for ${cleanLabel} brands where partners get paid strictly per verified signup or completed purchase via tracked links.`,
      stack: "Next.js, Stripe Connect, PostHog, Postgres",
    },
    {
      field: cleanLabel,
      idea: `Interactive onboarding and training studio for ${cleanLabel} teams that converts raw PDFs and walkthrough videos into 3-minute gamified drills with completion certificates.`,
      stack: "Next.js, Whisper, Supabase, Tailwind CSS",
    },
    {
      field: cleanLabel,
      idea: `Automated payout and fee-audit tool for ${cleanLabel} merchants that flags billing errors, hidden commissions, and missed refunds for a contingency share of recovered cash.`,
      stack: "Next.js, Python, Postgres, Stripe",
    },
    {
      field: cleanLabel,
      idea: `Live morning executive brief for ${cleanLabel} managers pulling messages, tickets, and sales into one 60-second action queue with ready-to-send approvals.`,
      stack: "Next.js, OpenRouter, Slack API, Postgres",
    },
    {
      field: cleanLabel,
      idea: `Dynamic off-peak pricing and waitlist filler for ${cleanLabel} businesses that automatically promotes open same-day slots to nearby high-intent customers via SMS.`,
      stack: "Next.js, Twilio, Redis, Stripe",
    },
    {
      field: cleanLabel,
      idea: `White-label client portal for ${cleanLabel} agencies and service providers bundling live progress, approvals, asset sharing, and one-click renewal billing on one URL.`,
      stack: "Next.js, Supabase, Stripe, Resend",
    },
    {
      field: cleanLabel,
      idea: `Automated competitor pricing, offer, and review tracker for ${cleanLabel} brands delivering weekly actionable playbooks straight to Slack and email.`,
      stack: "Playwright, Trigger.dev, Postgres, Resend",
    },
  ];

  return templates.slice(0, count).map((item) => ({
    id: createIdeaId(`${domainSlug}-fb`, item.idea),
    ...item,
  }));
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

async function persistIdeasBatchInDb(
  domainSlug: string,
  domainName: string,
  cards: IdeaCard[]
) {
  const sql = getDb();
  if (!sql || cards.length === 0) return;

  try {
    await sql`
      INSERT INTO domains (slug, name, updated_at)
      VALUES (${domainSlug}, ${domainName}, NOW())
      ON CONFLICT (slug) DO NOTHING
    `;

    const ids = cards.map((c) => c.id);
    const slugs = cards.map(() => domainSlug);
    const fields = cards.map((c) => c.field);
    const ideas = cards.map((c) => c.idea);
    const stacks = cards.map((c) => c.stack);
    const versions = cards.map(() => PROMPT_VERSION);

    await sql`
      INSERT INTO ideas (id, domain_slug, field, idea, stack, source, prompt_version)
      SELECT id, domain_slug, field, idea, stack, 'openrouter', prompt_version
      FROM unnest(
        ${ids}::text[],
        ${slugs}::text[],
        ${fields}::text[],
        ${ideas}::text[],
        ${stacks}::text[],
        ${versions}::text[]
      ) AS t(id, domain_slug, field, idea, stack, prompt_version)
      ON CONFLICT (id) DO NOTHING
    `;
  } catch (err) {
    console.error("Failed to persist ideas batch in Neon:", err);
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

function mergeBatchIntoPool(
  store: PoolStore,
  domainSlug: string,
  domainLabel: string,
  cards: IdeaCard[]
) {
  const current = store.domains.get(domainSlug);
  const existingList = current?.ideas ?? [];
  const seen = new Set(existingList.map((item) => item.id));
  const merged = [...existingList];

  for (const card of cards) {
    if (seen.has(card.id)) continue;
    seen.add(card.id);
    merged.push(card);
  }

  store.domains.set(domainSlug, {
    domain: domainLabel,
    ideas: merged.slice(-MAX_IDEAS_PER_DOMAIN),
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

async function generateOneBatchOfTen(
  input: string,
  inputSlug: string,
  activeSlug: string,
  taste?: TasteProfile
): Promise<{ domain: string; cards: IdeaCard[] }> {
  const store = getStore();
  const existingTask = store.inFlight.get(activeSlug);
  if (existingTask) {
    return existingTask;
  }

  const current = getFreshEntry(activeSlug);
  const avoidIdeas = current
    ? current.ideas.slice(-16).map((item) => item.idea)
    : [];

  const task = (async () => {
    try {
      const result = await generateIdeasFromOpenRouter({
        input,
        avoidIdeas,
        taste,
        count: IDEA_BATCH_SIZE,
      });

      const finalDomain = result.domain || current?.domain || input;
      const finalSlug = normalizeDomainSlug(finalDomain);
      const cards: IdeaCard[] = result.ideas.map((item) => ({
        id: createIdeaId(finalSlug, item.idea),
        ...item,
      }));

      store.aliases.set(inputSlug, {
        domain: finalDomain,
        domainSlug: finalSlug,
        updatedAt: Date.now(),
      });
      mergeBatchIntoPool(store, finalSlug, finalDomain, cards);
      await upsertDomainInDb(finalSlug, finalDomain, inputSlug, false);
      await persistIdeasBatchInDb(finalSlug, finalDomain, cards);

      return { domain: finalDomain, cards };
    } finally {
      store.inFlight.delete(activeSlug);
    }
  })();

  store.inFlight.set(activeSlug, task);
  return task;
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

// Guaranteed non-failing 10-idea batch endpoint:
// 1) Try OpenRouter for 10 fresh ideas (multi-model fallback + cooldowns) when needed
// 2) Serve instantly from Neon Postgres / L1 cache when cached ideas exist
// 3) If OpenRouter temporarily fails (429/503/402), seamlessly recycle top Neon/seed/domain-tailored cards
export async function getIdeasBatch({
  rawDomain,
  excludeIds = [],
  taste,
  preferFresh = false,
  clientKey,
  batchSize = IDEA_BATCH_SIZE,
}: GetIdeasBatchOptions): Promise<GetIdeasBatchResult> {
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

  let cached = getFreshEntry(activeSlug);
  const excluded = new Set(excludeIds);

  const unseenCount = (entry: DomainPoolEntry | null) =>
    entry
      ? entry.ideas.filter(
          (item) => !excluded.has(item.id) && !isIdeaSuppressed(store, item.id)
        ).length
      : 0;

  if (unseenCount(cached) < batchSize) {
    const fromDb = await loadDomainFromDb(activeSlug);
    if (fromDb) cached = fromDb;
  }

  if (!store.feedback.has(activeSlug)) {
    await loadDomainFeedbackFromDb(activeSlug);
  }

  const label = alias.domain || cached?.domain || input;
  const mergedTaste = buildMergedTaste(store, activeSlug, taste);

  const unseenCached = cached
    ? cached.ideas
        .filter(
          (item) => !excluded.has(item.id) && !isIdeaSuppressed(store, item.id)
        )
        .sort((a, b) => getIdeaScore(store, b.id) - getIdeaScore(store, a.id))
    : [];

  // Fast path: if we already have a full batch of 10 unseen ideas in Neon/L1, serve immediately!
  if (!preferFresh && unseenCached.length >= batchSize) {
    void upsertDomainInDb(activeSlug, label, inputSlug, true);
    return {
      ok: true,
      data: {
        domain: label,
        domainSlug: activeSlug,
        ideas: unseenCached.slice(0, batchSize),
        source: "cache",
      },
      needsRefill: unseenCached.length - batchSize < batchSize,
    };
  }

  // Otherwise request 10 fresh ideas from OpenRouter in ONE atomic request.
  if (checkGenerationRateLimit(clientKey)) {
    try {
      const generated = await generateOneBatchOfTen(
        input,
        inputSlug,
        activeSlug,
        mergedTaste
      );
      void upsertDomainInDb(
        normalizeDomainSlug(generated.domain),
        generated.domain,
        inputSlug,
        true
      );

      const combined: IdeaCard[] = [];
      const seen = new Set<string>();
      for (const card of [...generated.cards, ...unseenCached]) {
        if (seen.has(card.id) || excluded.has(card.id)) continue;
        seen.add(card.id);
        combined.push(card);
        if (combined.length >= batchSize) break;
      }

      if (combined.length > 0) {
        return {
          ok: true,
          data: {
            domain: generated.domain,
            domainSlug: normalizeDomainSlug(generated.domain),
            ideas: combined,
            source: "openrouter",
          },
          needsRefill: false,
        };
      }

      return {
        ok: true,
        data: {
          domain: generated.domain,
          domainSlug: normalizeDomainSlug(generated.domain),
          ideas: generated.cards.slice(0, batchSize),
          source: "openrouter",
        },
        needsRefill: false,
      };
    } catch (err) {
      console.error("OpenRouter unavailable, falling back to pool/templates:", err);
    }
  }

  // Guaranteed non-failing fallback: serve unseen cached, else top-ranked cached, else tailored starter batch.
  if (unseenCached.length > 0) {
    const padded = [...unseenCached];
    if (padded.length < batchSize) {
      const extras = buildEmergencyFallbackIdeas(label, activeSlug, batchSize);
      const seen = new Set(padded.map((c) => c.id));
      for (const card of extras) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        padded.push(card);
        if (padded.length >= batchSize) break;
      }
    }
    return {
      ok: true,
      data: {
        domain: label,
        domainSlug: activeSlug,
        ideas: padded.slice(0, batchSize),
        source: "cache",
      },
      needsRefill: false,
    };
  }

  if (cached && cached.ideas.length > 0) {
    const recycled = [...cached.ideas]
      .sort((a, b) => getIdeaScore(store, b.id) - getIdeaScore(store, a.id))
      .slice(0, batchSize);
    return {
      ok: true,
      data: {
        domain: label,
        domainSlug: activeSlug,
        ideas: recycled,
        source: "cache",
      },
      needsRefill: false,
    };
  }

  const emergency = buildEmergencyFallbackIdeas(label, activeSlug, batchSize);
  return {
    ok: true,
    data: {
      domain: label,
      domainSlug: activeSlug,
      ideas: emergency,
      source: "cache",
    },
    needsRefill: false,
  };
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
  if (store.inFlight.has(activeSlug)) return;

  await loadDomainFeedbackFromDb(activeSlug);
  const mergedTaste = buildMergedTaste(store, activeSlug, taste);

  try {
    await generateOneBatchOfTen(input, inputSlug, activeSlug, mergedTaste);
  } catch {
    // Silent background refill failure; next 4-swipe cycle tries again.
  }
}
