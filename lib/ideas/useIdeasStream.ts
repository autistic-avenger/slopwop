"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeDomainSlug, type IdeaCard } from "@/lib/ideas/schema";

export interface ColoredIdeaCard extends IdeaCard {
  bg: string;
}

const CARD_COLORS = [
  "bg-[#ffdf5d]",
  "bg-[#ff9ec7]",
  "bg-[#b8a9ff]",
  "bg-[#ffad70]",
  "bg-white",
];

const PREFETCH_THRESHOLD = 3;
const MAX_STORED_SEEN_IDS = 300;

type StreamEvent =
  | { type: "meta"; domainSlug: string; source: "cache" | "openrouter" }
  | { type: "idea"; idea: IdeaCard }
  | { type: "done"; count: number; source: "cache" | "openrouter" }
  | { type: "error"; error: string; status?: number };

function getSeenStorageKey(domain: string) {
  return `slopwop:seen:${normalizeDomainSlug(domain)}`;
}

function loadSeenIds(domain: string): Set<string> {
  if (typeof window === "undefined" || !domain) return new Set();
  try {
    const raw = window.localStorage.getItem(getSeenStorageKey(domain));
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

function saveSeenIds(domain: string, seenIds: Set<string>) {
  if (typeof window === "undefined" || !domain) return;
  try {
    const recent = [...seenIds].slice(-MAX_STORED_SEEN_IDS);
    window.localStorage.setItem(getSeenStorageKey(domain), JSON.stringify(recent));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function useIdeasStream() {
  const [cards, setCards] = useState<ColoredIdeaCard[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const colorIndexRef = useRef(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const cardsRef = useRef<ColoredIdeaCard[]>([]);
  const activeDomainRef = useRef<string>("");

  const startStream = useCallback(
    async (targetDomain: string, queuedIds: string[] = []) => {
      if (!targetDomain || fetchingRef.current) return;
      fetchingRef.current = true;
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let receivedCount = 0;

      try {
        const excludeIds = [
          ...new Set([...seenIdsRef.current, ...queuedIds]),
        ].slice(-MAX_STORED_SEEN_IDS);

        const res = await fetch("/api/ideas", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/x-ndjson",
          },
          body: JSON.stringify({
            domain: targetDomain,
            excludeIds,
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

        const handleEvent = (event: StreamEvent) => {
          if (event.type === "error") {
            throw new Error(event.error || "Failed to generate ideas.");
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

        if (receivedCount === 0) {
          throw new Error("No ideas were returned. Please retry.");
        }
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Failed to load ideas.";
        if (receivedCount === 0) {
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
    (domain: string) => {
      if (!domain) return;

      abortRef.current?.abort();
      abortRef.current = null;
      fetchingRef.current = false;

      activeDomainRef.current = domain;
      colorIndexRef.current = 0;
      seenIdsRef.current = loadSeenIds(domain);
      cardsRef.current = [];
      setCards([]);
      setErrorMessage(null);

      void startStream(domain);
    },
    [startStream]
  );

  const markCardSeen = useCallback(
    (cardId: string) => {
      const domain = activeDomainRef.current;
      if (!domain) return;

      seenIdsRef.current.add(cardId);
      saveSeenIds(domain, seenIdsRef.current);

      const next = cardsRef.current.filter((card) => card.id !== cardId);
      cardsRef.current = next;
      setCards(next);

      if (next.length <= PREFETCH_THRESHOLD && !fetchingRef.current) {
        void startStream(
          domain,
          next.map((card) => card.id)
        );
      }
    },
    [startStream]
  );

  const retry = useCallback(() => {
    const domain = activeDomainRef.current;
    if (!domain) return;

    setErrorMessage(null);
    void startStream(
      domain,
      cardsRef.current.map((card) => card.id)
    );
  }, [startStream]);

  return {
    cards,
    isStreaming,
    errorMessage,
    start,
    markCardSeen,
    retry,
  };
}
