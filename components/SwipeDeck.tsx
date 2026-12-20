"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  normalizeDomainSlug,
  type IdeaCard,
  type IdeasApiResponse,
} from "@/lib/ideas/schema";

interface ColoredIdeaCard extends IdeaCard {
  bg: string;
}

interface ExitingCard {
  instanceId: number;
  card: ColoredIdeaCard;
  direction: "left" | "right";
  startX: number;
  startY: number;
  startRot: number;
}

interface DeckState {
  cards: ColoredIdeaCard[];
  exiting: ExitingCard[];
}

interface SwipeDeckProps {
  domain: string;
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
const SWIPE_DISTANCE_THRESHOLD = 85;
const SWIPE_VELOCITY_DISTANCE = 28;
const SWIPE_VELOCITY_THRESHOLD = 0.35;
const FLY_OUT_FALLBACK_MS = 500;
const PROMOTE_TRANSITION =
  "transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease-out";
const TILT_TRANSITION = "transform 140ms ease-out";
const NEUTRAL_TILT = { x: 0, y: 0, z: 0 };

function getDragRotation(dx: number) {
  return Math.max(-22, Math.min(22, dx * 0.09));
}

function getSeenStorageKey(domain: string) {
  return `slopwop:seen:${normalizeDomainSlug(domain)}`;
}

function loadSeenIds(domain: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(getSeenStorageKey(domain));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

function saveSeenIds(domain: string, seenIds: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    const recent = [...seenIds].slice(-MAX_STORED_SEEN_IDS);
    window.localStorage.setItem(getSeenStorageKey(domain), JSON.stringify(recent));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function CardFace({ card }: { card: ColoredIdeaCard }) {
  const stackItems = card.stack
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);

  return (
    <div className="flex h-full flex-col justify-between p-6 text-left">
      <div className="flex items-start justify-between gap-2">
        <span className="inline-block w-fit border-2 border-black bg-black px-2.5 py-1 text-xs font-bold tracking-wide text-white uppercase">
          {card.field}
        </span>
      </div>

      <p className="my-auto py-4 text-lg/snug font-bold text-black sm:text-xl">
        {card.idea}
      </p>

      <div className="border-t-2 border-black pt-3">
        <span className="block text-[11px] font-bold tracking-wider text-black/60 uppercase">
          Stack
        </span>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {stackItems.map((tech, idx) => (
            <span
              key={`${tech}-${idx}`}
              className="border border-black bg-white/80 px-2 py-0.5 text-xs font-semibold text-black"
            >
              {tech}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function LoadingStack({ domain }: { domain: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#b8a9ff] shadow-[5px_5px_0px_0px_#000] translate-y-5 scale-[0.92] -rotate-3.5"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#ff9ec7] shadow-[5px_5px_0px_0px_#000] translate-y-2.5 scale-[0.96] rotate-3"
      />
      <div className="absolute inset-0 flex flex-col justify-between rounded-none border-2 border-black bg-[#ffdf5d] p-6 text-left shadow-[6px_6px_0px_0px_#000]">
        <div className="h-6 w-24 animate-pulse border-2 border-black bg-black/80" />
        <div className="space-y-3 my-auto">
          <div className="h-5 w-full animate-pulse bg-black/20" />
          <div className="h-5 w-11/12 animate-pulse bg-black/20" />
          <div className="h-5 w-3/4 animate-pulse bg-black/15" />
          <p className="pt-2 text-xs font-bold tracking-wide text-black/70 uppercase">
            Cooking ideas for {domain}...
          </p>
        </div>
        <div className="border-t-2 border-black pt-3">
          <div className="h-3 w-12 animate-pulse bg-black/25" />
          <div className="mt-2 flex gap-1.5">
            <div className="h-5 w-16 animate-pulse border border-black bg-white/70" />
            <div className="h-5 w-20 animate-pulse border border-black bg-white/70" />
            <div className="h-5 w-14 animate-pulse border border-black bg-white/70" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#ff9ec7] shadow-[5px_5px_0px_0px_#000] translate-y-2.5 scale-[0.96] rotate-3"
      />
      <div className="absolute inset-0 flex flex-col items-start justify-center gap-4 rounded-none border-2 border-black bg-white p-6 text-left shadow-[6px_6px_0px_0px_#000]">
        <span className="inline-block border-2 border-black bg-black px-2.5 py-1 text-xs font-bold tracking-wide text-white uppercase">
          OpenRouter Error
        </span>
        <p className="text-base/snug font-semibold text-black">
          {message}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="cursor-pointer rounded-none border-2 border-black bg-[#ffdf5d] px-5 py-2.5 text-sm font-bold text-black shadow-[4px_4px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[2px_2px_0px_0px_#000] active:translate-1 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
        >
          Retry
        </button>
      </div>
    </div>
  );
}

export default function SwipeDeck({ domain }: SwipeDeckProps) {
  const [deck, setDeck] = useState<DeckState>({ cards: [], exiting: [] });
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [tilt, setTilt] = useState(NEUTRAL_TILT);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const pointerIdRef = useRef<number | null>(null);
  const startRef = useRef({ x: 0, y: 0 });
  const lastSampleRef = useRef({ x: 0, t: 0 });
  const velocityRef = useRef(0);
  const swipeIdRef = useRef(0);
  const colorIndexRef = useRef(0);
  const fetchingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const cleanupTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  const fetchBatch = useCallback(
    async (queuedIds: string[] = []) => {
      if (fetchingRef.current) return;
      fetchingRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const excludeIds = [
          ...new Set([...seenIdsRef.current, ...queuedIds]),
        ].slice(-MAX_STORED_SEEN_IDS);

        const res = await fetch("/api/ideas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domain, excludeIds }),
          signal: controller.signal,
        });

        const payload = (await res.json().catch(() => ({}))) as Partial<IdeasApiResponse> & {
          error?: string;
        };

        if (!res.ok) {
          throw new Error(payload.error || `Failed to load ideas (${res.status}).`);
        }

        const incoming = Array.isArray(payload.ideas) ? payload.ideas : [];
        if (incoming.length === 0) {
          throw new Error("No ideas were returned. Please retry.");
        }

        const colored: ColoredIdeaCard[] = incoming.map((item) => ({
          ...item,
          bg: CARD_COLORS[colorIndexRef.current++ % CARD_COLORS.length],
        }));

        setDeck((prev) => {
          const existingIds = new Set(prev.cards.map((card) => card.id));
          const unique = colored.filter((card) => !existingIds.has(card.id));
          if (unique.length === 0 && prev.cards.length > 0) return prev;
          return {
            ...prev,
            cards: [...prev.cards, ...(unique.length > 0 ? unique : colored)],
          };
        });
        setErrorMessage(null);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Failed to load ideas.";
        setErrorMessage(message);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          fetchingRef.current = false;
          setIsLoading(false);
        }
      }
    },
    [domain]
  );

  useEffect(() => {
    seenIdsRef.current = loadSeenIds(domain);
    void fetchBatch();

    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      fetchingRef.current = false;
    };
  }, [domain, fetchBatch]);

  useEffect(() => {
    if (errorMessage || deck.cards.length === 0 || deck.cards.length > PREFETCH_THRESHOLD) {
      return;
    }
    void fetchBatch(deck.cards.map((card) => card.id));
  }, [deck.cards, errorMessage, fetchBatch]);

  const removeExiting = useCallback((instanceId: number) => {
    const timer = cleanupTimersRef.current.get(instanceId);
    if (timer !== undefined) {
      clearTimeout(timer);
      cleanupTimersRef.current.delete(instanceId);
    }
    setDeck((prev) => {
      if (!prev.exiting.some((item) => item.instanceId === instanceId)) {
        return prev;
      }
      return {
        ...prev,
        exiting: prev.exiting.filter((item) => item.instanceId !== instanceId),
      };
    });
  }, []);

  const swipeCard = useCallback(
    (direction: "left" | "right", startX = 0, startY = 0, startRot = 0) => {
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const instanceId = ++swipeIdRef.current;

      setDrag({ x: 0, y: 0 });
      setTilt(NEUTRAL_TILT);
      setIsDragging(false);

      setDeck((prev) => {
        const [first, ...rest] = prev.cards;
        if (!first) return prev;

        seenIdsRef.current.add(first.id);
        saveSeenIds(domain, seenIdsRef.current);

        const nextExiting = prefersReducedMotion
          ? prev.exiting
          : [
              ...prev.exiting,
              {
                instanceId,
                card: first,
                direction,
                startX,
                startY,
                startRot,
              },
            ];

        return {
          cards: rest,
          exiting: nextExiting,
        };
      });

      if (!prefersReducedMotion) {
        const timer = setTimeout(() => {
          removeExiting(instanceId);
        }, FLY_OUT_FALLBACK_MS);
        cleanupTimersRef.current.set(instanceId, timer);
      }
    },
    [domain, removeExiting]
  );

  useEffect(() => {
    const timers = cleanupTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (deck.cards.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        swipeCard("left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        swipeCard("right");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deck.cards.length, swipeCard]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;

    pointerIdRef.current = e.pointerId;
    startRef.current = { x: e.clientX, y: e.clientY };
    lastSampleRef.current = { x: e.clientX, t: e.timeStamp };
    velocityRef.current = 0;
    setTilt(NEUTRAL_TILT);
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current === e.pointerId) {
      const dx = e.clientX - startRef.current.x;
      const dy = e.clientY - startRef.current.y;
      const dt = e.timeStamp - lastSampleRef.current.t;

      if (dt > 0) {
        velocityRef.current = (e.clientX - lastSampleRef.current.x) / dt;
        lastSampleRef.current = { x: e.clientX, t: e.timeStamp };
      }

      setDrag({ x: dx, y: dy });
      return;
    }

    if (pointerIdRef.current === null && e.pointerType === "mouse") {
      const rect = e.currentTarget.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      setTilt({
        x: -ny * 7,
        y: nx * 8,
        z: nx * 2.2,
      });
    }
  };

  const handlePointerLeave = () => {
    if (pointerIdRef.current === null) {
      setTilt(NEUTRAL_TILT);
    }
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;

    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;
    const isFreshSample = e.timeStamp - lastSampleRef.current.t < 120;
    const vx = isFreshSample ? velocityRef.current : 0;

    pointerIdRef.current = null;
    setIsDragging(false);

    const shouldSwipe =
      e.type !== "pointercancel" &&
      (Math.abs(dx) > SWIPE_DISTANCE_THRESHOLD ||
        (Math.abs(dx) > SWIPE_VELOCITY_DISTANCE &&
          Math.abs(vx) > SWIPE_VELOCITY_THRESHOLD));

    if (shouldSwipe) {
      const direction = dx >= 0 ? "right" : "left";
      swipeCard(direction, dx, dy * 0.25, getDragRotation(dx));
    } else {
      setDrag({ x: 0, y: 0 });
    }
  };

  const handleRetry = () => {
    setErrorMessage(null);
    setIsLoading(true);
    void fetchBatch(deck.cards.map((card) => card.id));
  };

  if (deck.cards.length === 0) {
    if (errorMessage && !isLoading) {
      return <ErrorCard message={errorMessage} onRetry={handleRetry} />;
    }
    return <LoadingStack domain={domain} />;
  }

  const progress = Math.min(Math.abs(drag.x) / SWIPE_DISTANCE_THRESHOLD, 1);
  const isTilting =
    !isDragging && (tilt.x !== 0 || tilt.y !== 0 || tilt.z !== 0);

  return (
    <div
      role="region"
      aria-label={`Idea card stack for ${domain}`}
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
    >
      {deck.cards.map((card, index) => {
        const isTop = index === 0;
        let transform =
          "perspective(900px) translate3d(0, 26px, 0) rotateX(0deg) rotateY(0deg) rotate(0deg) scale(0.88)";
        let opacity = 0;
        let transition = "none";
        let zIndex = 0;

        if (isTop) {
          zIndex = 30;
          opacity = 1;
          if (isDragging) {
            transform = `perspective(900px) translate3d(${drag.x}px, ${drag.y * 0.25}px, 0) rotateX(0deg) rotateY(0deg) rotate(${getDragRotation(drag.x)}deg) scale(1)`;
            transition = "none";
          } else if (isTilting) {
            transform = `perspective(900px) translate3d(0, 0, 0) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) rotate(${tilt.z}deg) scale(1.015)`;
            transition = TILT_TRANSITION;
          } else {
            transform =
              "perspective(900px) translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg) rotate(0deg) scale(1)";
            transition = PROMOTE_TRANSITION;
          }
        } else if (index === 1) {
          zIndex = 20;
          opacity = 1;
          const y = 10 * (1 - progress);
          const rot = 3 * (1 - progress);
          const scale = 0.96 + 0.04 * progress;
          transform = `perspective(900px) translate3d(0, ${y}px, 0) rotateX(0deg) rotateY(0deg) rotate(${rot}deg) scale(${scale})`;
          transition = isDragging ? "none" : PROMOTE_TRANSITION;
        } else if (index === 2) {
          zIndex = 10;
          opacity = 1;
          const y = 20 - 10 * progress;
          const rot = -3.5 + 6.5 * progress;
          const scale = 0.92 + 0.04 * progress;
          transform = `perspective(900px) translate3d(0, ${y}px, 0) rotateX(0deg) rotateY(0deg) rotate(${rot}deg) scale(${scale})`;
          transition = isDragging ? "none" : PROMOTE_TRANSITION;
        } else if (index === 3) {
          zIndex = 0;
          opacity = progress;
          const y = 26 - 6 * progress;
          const rot = -3.5 * progress;
          const scale = 0.88 + 0.04 * progress;
          transform = `perspective(900px) translate3d(0, ${y}px, 0) rotateX(0deg) rotateY(0deg) rotate(${rot}deg) scale(${scale})`;
          transition = isDragging ? "none" : PROMOTE_TRANSITION;
        }

        return (
          <div
            key={card.id}
            onPointerDown={isTop ? handlePointerDown : undefined}
            onPointerMove={isTop ? handlePointerMove : undefined}
            onPointerLeave={isTop ? handlePointerLeave : undefined}
            onPointerUp={isTop ? handlePointerEnd : undefined}
            onPointerCancel={isTop ? handlePointerEnd : undefined}
            style={{
              zIndex,
              opacity,
              transform,
              transition,
            }}
            className={`absolute inset-0 rounded-none border-2 border-black ${card.bg} ${
              isTop
                ? "shadow-[6px_6px_0px_0px_#000] cursor-grab active:cursor-grabbing touch-pan-y select-none"
                : "shadow-[5px_5px_0px_0px_#000] pointer-events-none"
            }`}
          >
            {index <= 2 && <CardFace card={card} />}
          </div>
        );
      })}

      {deck.exiting.map((item, idx) => {
        const endX = item.direction === "right" ? "120vw" : "-120vw";
        const endRot =
          item.direction === "right"
            ? Math.max(item.startRot + 24, 24)
            : Math.min(item.startRot - 24, -24);

        const style = {
          zIndex: 40 + idx,
          ["--start-x"]: `${item.startX}px`,
          ["--start-y"]: `${item.startY}px`,
          ["--start-rot"]: `${item.startRot}deg`,
          ["--end-x"]: endX,
          ["--end-y"]: `${item.startY + 48}px`,
          ["--end-rot"]: `${endRot}deg`,
        } as CSSProperties;

        return (
          <div
            key={item.instanceId}
            aria-hidden="true"
            style={style}
            onAnimationEnd={() => removeExiting(item.instanceId)}
            className={`animate-card-fly-out absolute inset-0 rounded-none border-2 border-black ${item.card.bg} shadow-[6px_6px_0px_0px_#000] pointer-events-none`}
          >
            <CardFace card={item.card} />
          </div>
        );
      })}
    </div>
  );
}
