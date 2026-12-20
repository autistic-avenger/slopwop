"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getClientVisitorId } from "@/lib/analytics/client-id";
import {
  normalizeDomainSlug,
  normalizeIdeaKey,
  type FeedbackSample,
  type IdeaCard,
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

// Keep a deep rolling runway so rapid continuous swiping never hits a loading wall.
const PREFETCH_THRESHOLD = 12;
const MAX_STORED_SEEN_IDS = 300;
const MAX_STORED_SAMPLES = 20;

type StreamEvent =
  | {
      type: "meta";
      domain: string | null;
      domainSlug: string;
      source: "cache" | "openrouter";
    }
  | { type: "domain"; domain: string; domainSlug: string }
  | { type: "idea"; idea: IdeaCard }
  | {
      type: "done";
      domain: string;
      domainSlug: string;
      count: number;
      source: "cache" | "openrouter";
    }
  | { type: "error"; error: string; status?: number };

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
  const lastPrefetchAtRef = useRef(0);

  const startStream = useCallback(
    async (
      targetInput: string,
      queuedIds: string[] = [],
      preferFresh = false
    ) => {
      if (!targetInput || fetchingRef.current) return;
      fetchingRef.current = true;
      lastPrefetchAtRef.current = Date.now();
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let receivedCount = 0;

      try {
        const excludeIds = [
          ...new Set([...seenIdsRef.current, ...queuedIds]),
        ].slice(-MAX_STORED_SEEN_IDS);

        const taste = buildTasteProfile(domainFeedbackRef.current);
        const visitorId = getClientVisitorId();

        const res = await fetch("/api/ideas", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/x-ndjson",
          },
          body: JSON.stringify({
            visitorId,
            domain: targetInput,
            excludeIds,
            taste,
            preferFresh,
            stream: true,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            payload.error || `Failed to load ideas (${res.status}).`
          );
        }

        if (!res.body) {
          throw new Error("OpenRouter stream was empty. Please retry.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const syncCanonicalDomain = (domain: string, slug: string) => {
          setDetectedDomain(domain);
          if (slug && slug !== canonicalSlugRef.current) {
            canonicalSlugRef.current = slug;
            seenIdsRef.current = new Set([
              ...seenIdsRef.current,
              ...loadSeenIds(slug),
            ]);
            const storedDomain = loadFeedback(getFeedbackStorageKey(slug));
            domainFeedbackRef.current = {
              liked: [
                ...domainFeedbackRef.current.liked,
                ...storedDomain.liked,
              ].slice(0, MAX_STORED_SAMPLES),
              rejected: [
                ...domainFeedbackRef.current.rejected,
                ...storedDomain.rejected,
              ].slice(0, MAX_STORED_SAMPLES),
              fieldScores: {
                ...storedDomain.fieldScores,
                ...domainFeedbackRef.current.fieldScores,
              },
            };
          }
        };

        const handleEvent = (event: StreamEvent) => {
          if (event.type === "error") {
            throw new Error(event.error || "Failed to generate ideas.");
          }
          if (event.type === "domain") {
            syncCanonicalDomain(event.domain, event.domainSlug);
            return;
          }
          if (event.type === "meta" || event.type === "done") {
            if (event.domain) {
              syncCanonicalDomain(event.domain, event.domainSlug);
            }
            return;
          }
          if (event.type !== "idea" || !event.idea) return;

          receivedCount++;
          const bg =
            CARD_COLORS[colorIndexRef.current++ % CARD_COLORS.length];
          const incomingCard: ColoredIdeaCard = { ...event.idea, bg };

          if (!cardsRef.current.some((item) => item.id === incomingCard.id)) {
            const next = [...cardsRef.current, incomingCard];
            cardsRef.current = next;
            setCards(next);
          }
          setErrorMessage(null);
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          let newlineIdx: number;

          while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newlineIdx).trim();
            buffer = buffer.slice(newlineIdx + 1);
            if (!line) continue;
            handleEvent(JSON.parse(line) as StreamEvent);
          }
        }

        const trailing = buffer.trim();
        if (trailing) {
          handleEvent(JSON.parse(trailing) as StreamEvent);
        }

        if (receivedCount === 0 && cardsRef.current.length === 0) {
          throw new Error("No ideas were returned. Please retry.");
        }
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Failed to load ideas.";
        if (receivedCount === 0 && cardsRef.current.length === 0) {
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
        // Immediately top off from Neon/OpenRouter in the background for a 20+ card runway.
        void startStream(
          input,
          hydrated.map((item) => item.id),
          false
        );
        return;
      }

      cardsRef.current = [];
      setCards([]);
      setDetectedDomain("");

      void startStream(input);
    },
    [startStream]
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
        // Non-blocking feedback write; localStorage stays in sync immediately.
      });

      const next = cardsRef.current.filter((item) => item.id !== card.id);
      cardsRef.current = next;
      setCards(next);

      // Always keep a deep Neon-backed rolling buffer without blocking on slow LLM calls.
      const cooledDown = Date.now() - lastPrefetchAtRef.current > 2500;
      if (
        next.length <= PREFETCH_THRESHOLD &&
        !fetchingRef.current &&
        (next.length <= 5 || cooledDown)
      ) {
        void startStream(
          input,
          next.map((item) => item.id),
          false
        );
      }
    },
    [startStream]
  );

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    fetchingRef.current = false;

    rawInputRef.current = "";
    canonicalSlugRef.current = "";
    domainFeedbackRef.current = emptyFeedback();
    colorIndexRef.current = 0;
    lastPrefetchAtRef.current = 0;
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
    void startStream(
      input,
      cardsRef.current.map((item) => item.id),
      false
    );
  }, [startStream]);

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
