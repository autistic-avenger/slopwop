"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getClientVisitorId } from "@/lib/analytics/client-id";
import {
  normalizeDomainSlug,
  normalizeIdeaKey,
  type FeedbackSample,
  type IdeaCard,
  type IdeasApiResponse,
  type SwipeDirection,
  type TasteProfile,
} from "@/lib/ideas/schema";
import { getSeedDomain } from "@/lib/ideas/seed";

export interface ColoredIdeaCard extends IdeaCard {
  bg: string;
}

interface StoredFeedback {
  liked: FeedbackSample[];
  rejected: FeedbackSample[];
  fieldScores: Record<string, number>;
}

const CARD_COLORS = [
  "bg-[#ffdf5d]",
  "bg-[#ff9ec7]",
  "bg-[#b8a9ff]",
  "bg-[#ffad70]",
  "bg-white",
];

// Exact contract: fetch 10 ideas in one request; every 4 swipes, fetch 10 more in background.
const FETCH_EVERY_N_SWIPES = 4;
const MAX_STORED_SEEN_IDS = 300;
const MAX_STORED_SAMPLES = 20;

function emptyFeedback(): StoredFeedback {
  return { liked: [], rejected: [], fieldScores: {} };
}

function getSeenStorageKey(slug: string) {
  return `slopwop:seen:${slug}`;
}

function getFeedbackStorageKey(slug: string) {
  return `slopwop:feedback:${slug}`;
}

function loadSeenIds(slug: string): Set<string> {
  if (typeof window === "undefined" || !slug) return new Set();
  try {
    const raw = window.localStorage.getItem(getSeenStorageKey(slug));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === "string")
    );
  } catch {
    return new Set();
  }
}

function saveSeenIds(slug: string, seenIds: Set<string>) {
  if (typeof window === "undefined" || !slug) return;
  try {
    const recent = [...seenIds].slice(-MAX_STORED_SEEN_IDS);
    window.localStorage.setItem(getSeenStorageKey(slug), JSON.stringify(recent));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function loadFeedback(storageKey: string): StoredFeedback {
  if (typeof window === "undefined" || !storageKey) return emptyFeedback();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return emptyFeedback();
    const parsed = JSON.parse(raw) as Partial<StoredFeedback>;
    return {
      liked: Array.isArray(parsed.liked) ? parsed.liked : [],
      rejected: Array.isArray(parsed.rejected) ? parsed.rejected : [],
      fieldScores:
        parsed.fieldScores && typeof parsed.fieldScores === "object"
          ? parsed.fieldScores
          : {},
    };
  } catch {
    return emptyFeedback();
  }
}

function saveFeedback(storageKey: string, feedback: StoredFeedback) {
  if (typeof window === "undefined" || !storageKey) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(feedback));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function recordSample(
  feedback: StoredFeedback,
  sample: FeedbackSample,
  direction: SwipeDirection
): StoredFeedback {
  const key = normalizeIdeaKey(sample.idea);
  const nextLiked = feedback.liked.filter(
    (item) => normalizeIdeaKey(item.idea) !== key
  );
  const nextRejected = feedback.rejected.filter(
    (item) => normalizeIdeaKey(item.idea) !== key
  );

  if (direction === "right") {
    nextLiked.unshift(sample);
  } else {
    nextRejected.unshift(sample);
  }

  const prevScore = feedback.fieldScores[sample.field] ?? 0;
  return {
    liked: nextLiked.slice(0, MAX_STORED_SAMPLES),
    rejected: nextRejected.slice(0, MAX_STORED_SAMPLES),
    fieldScores: {
      ...feedback.fieldScores,
      [sample.field]: prevScore + (direction === "right" ? 1 : -1),
    },
  };
}

function buildTasteProfile(
  domainFeedback: StoredFeedback
): TasteProfile | undefined {
  const dedupeSamples = (
    samples: FeedbackSample[],
    limit: number
  ): FeedbackSample[] => {
    const seen = new Set<string>();
    const out: FeedbackSample[] = [];
    for (const item of samples) {
      const key = normalizeIdeaKey(item.idea);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  };

  const liked = dedupeSamples(domainFeedback.liked, 8);
  const rejected = dedupeSamples(domainFeedback.rejected, 12);

  const preferredFields = Object.entries(domainFeedback.fieldScores)
    .filter(([, score]) => score >= 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([field]) => field);

  const dislikedFields = Object.entries(domainFeedback.fieldScores)
    .filter(([, score]) => score <= -1)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 6)
    .map(([field]) => field);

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

export function useIdeasStream() {
  const [cards, setCards] = useState<ColoredIdeaCard[]>([]);
  const [detectedDomain, setDetectedDomain] = useState<string>("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [passedCount, setPassedCount] = useState(0);

  const fetchingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const colorIndexRef = useRef(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const cardsRef = useRef<ColoredIdeaCard[]>([]);
  const rawInputRef = useRef<string>("");
  const canonicalSlugRef = useRef<string>("");
  const domainFeedbackRef = useRef<StoredFeedback>(emptyFeedback());
  const swipesSinceFetchRef = useRef(0);

  const fetchBatchOfTen = useCallback(
    async (targetInput: string, queuedIds: string[] = []) => {
      if (!targetInput || fetchingRef.current) return;
      fetchingRef.current = true;
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const excludeIds = [
          ...new Set([...seenIdsRef.current, ...queuedIds]),
        ].slice(-MAX_STORED_SEEN_IDS);

        const taste = buildTasteProfile(domainFeedbackRef.current);
        const visitorId = getClientVisitorId();

        const res = await fetch("/api/ideas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            visitorId,
            domain: targetInput,
            excludeIds,
            taste,
          }),
          signal: controller.signal,
        });

        const payload = (await res.json().catch(() => ({}))) as Partial<IdeasApiResponse> & {
          error?: string;
        };

        if (!res.ok) {
          throw new Error(
            payload.error || `Failed to load ideas (${res.status}).`
          );
        }

        if (payload.domain) {
          setDetectedDomain(payload.domain);
        }
        if (payload.domainSlug && payload.domainSlug !== canonicalSlugRef.current) {
          canonicalSlugRef.current = payload.domainSlug;
          seenIdsRef.current = new Set([
            ...seenIdsRef.current,
            ...loadSeenIds(payload.domainSlug),
          ]);
        }

        const incoming = Array.isArray(payload.ideas) ? payload.ideas : [];
        if (incoming.length === 0) {
          throw new Error("No ideas returned. Please retry.");
        }

        const existingIds = new Set(cardsRef.current.map((item) => item.id));
        const coloredUnique: ColoredIdeaCard[] = [];
        for (const idea of incoming) {
          if (existingIds.has(idea.id)) continue;
          existingIds.add(idea.id);
          coloredUnique.push({
            ...idea,
            bg: CARD_COLORS[colorIndexRef.current++ % CARD_COLORS.length],
          });
        }

        // If every returned idea was already in the stack, still keep the user moving smoothly.
        const toAppend =
          coloredUnique.length > 0
            ? coloredUnique
            : cardsRef.current.length === 0
              ? incoming.map((idea) => ({
                  ...idea,
                  bg: CARD_COLORS[colorIndexRef.current++ % CARD_COLORS.length],
                }))
              : [];

        if (toAppend.length > 0) {
          const next = [...cardsRef.current, ...toAppend];
          cardsRef.current = next;
          setCards(next);
        }
        setErrorMessage(null);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        // Only surface error if the stack is completely empty — never interrupt active swiping!
        if (cardsRef.current.length === 0) {
          const message =
            error instanceof Error ? error.message : "Failed to load ideas.";
          setErrorMessage(message);
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          fetchingRef.current = false;
          setIsStreaming(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      fetchingRef.current = false;
    };
  }, []);

  const start = useCallback(
    (input: string) => {
      if (!input) return;

      abortRef.current?.abort();
      abortRef.current = null;
      fetchingRef.current = false;

      const initialSlug = normalizeDomainSlug(input);
      const seenIds = loadSeenIds(initialSlug);
      const seed = getSeedDomain(initialSlug);
      const unseenSeeds = seed
        ? seed.ideas.filter((item) => !seenIds.has(item.id))
        : [];

      rawInputRef.current = input;
      canonicalSlugRef.current = initialSlug;
      colorIndexRef.current = 0;
      swipesSinceFetchRef.current = 0;
      seenIdsRef.current = seenIds;
      domainFeedbackRef.current = loadFeedback(
        getFeedbackStorageKey(initialSlug)
      );
      setSavedCount(0);
      setPassedCount(0);
      setErrorMessage(null);

      if (unseenSeeds.length > 0) {
        const hydrated: ColoredIdeaCard[] = unseenSeeds.map((item) => ({
          ...item,
          bg: CARD_COLORS[colorIndexRef.current++ % CARD_COLORS.length],
        }));
        cardsRef.current = hydrated;
        setCards(hydrated);
        setDetectedDomain(seed!.domain);
        // Immediately queue one background batch of 10 so you start with a 20-card stack.
        void fetchBatchOfTen(
          input,
          hydrated.map((item) => item.id)
        );
        return;
      }

      cardsRef.current = [];
      setCards([]);
      setDetectedDomain("");
      void fetchBatchOfTen(input);
    },
    [fetchBatchOfTen]
  );

  const recordSwipe = useCallback(
    (card: ColoredIdeaCard, direction: SwipeDirection) => {
      const input = rawInputRef.current;
      const slug = canonicalSlugRef.current || normalizeDomainSlug(input);
      if (!input || !slug) return;

      seenIdsRef.current.add(card.id);
      saveSeenIds(slug, seenIdsRef.current);

      const sample: FeedbackSample = {
        field: card.field,
        idea: card.idea,
        stack: card.stack,
      };

      domainFeedbackRef.current = recordSample(
        domainFeedbackRef.current,
        sample,
        direction
      );
      saveFeedback(getFeedbackStorageKey(slug), domainFeedbackRef.current);

      if (direction === "right") {
        setSavedCount((c) => c + 1);
      } else {
        setPassedCount((c) => c + 1);
      }

      void fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorId: getClientVisitorId(),
          domainSlug: slug,
          ideaId: card.id,
          field: card.field,
          idea: card.idea,
          stack: card.stack,
          direction,
        }),
        keepalive: true,
      }).catch(() => {
        // Non-blocking feedback write.
      });

      const next = cardsRef.current.filter((item) => item.id !== card.id);
      cardsRef.current = next;
      setCards(next);

      // Every 4 swipes (or whenever stack drops to <= 6 cards), fetch 10 more in background.
      swipesSinceFetchRef.current += 1;
      const shouldFetchNext =
        swipesSinceFetchRef.current >= FETCH_EVERY_N_SWIPES || next.length <= 6;

      if (shouldFetchNext && !fetchingRef.current) {
        swipesSinceFetchRef.current = 0;
        void fetchBatchOfTen(
          input,
          next.map((item) => item.id)
        );
      }
    },
    [fetchBatchOfTen]
  );

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    fetchingRef.current = false;

    rawInputRef.current = "";
    canonicalSlugRef.current = "";
    domainFeedbackRef.current = emptyFeedback();
    colorIndexRef.current = 0;
    swipesSinceFetchRef.current = 0;
    cardsRef.current = [];
    setCards([]);
    setDetectedDomain("");
    setSavedCount(0);
    setPassedCount(0);
    setIsStreaming(false);
    setErrorMessage(null);
  }, []);

  const retry = useCallback(() => {
    const input = rawInputRef.current;
    if (!input) return;

    setErrorMessage(null);
    swipesSinceFetchRef.current = 0;
    void fetchBatchOfTen(
      input,
      cardsRef.current.map((item) => item.id)
    );
  }, [fetchBatchOfTen]);

  return {
    cards,
    detectedDomain,
    isStreaming,
    errorMessage,
    savedCount,
    passedCount,
    start,
    reset,
    recordSwipe,
    retry,
  };
}
