"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import type { SwipeDirection } from "@/lib/ideas/schema";
import type { ColoredIdeaCard } from "@/lib/ideas/useIdeasStream";

interface ExitingCard {
  instanceId: number;
  card: ColoredIdeaCard;
  direction: SwipeDirection;
  startX: number;
  startY: number;
  startRot: number;
}

interface BurstEffect {
  id: number;
  direction: SwipeDirection;
  sparks: Array<{
    key: string;
    x: number;
    y: number;
    rot: number;
    color: string;
    size: number;
  }>;
}

interface SwipeDeckProps {
  domain: string;
  cards: ColoredIdeaCard[];
  isStreaming: boolean;
  errorMessage: string | null;
  onSwipeCard: (card: ColoredIdeaCard, direction: SwipeDirection) => void;
  onRetry: () => void;
}

const SWIPE_DISTANCE_THRESHOLD = 85;
const SWIPE_VELOCITY_DISTANCE = 28;
const SWIPE_VELOCITY_THRESHOLD = 0.35;
const FLY_OUT_FALLBACK_MS = 500;
const BURST_CLEANUP_MS = 560;
const PROMOTE_TRANSITION =
  "transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease-out";
const TILT_TRANSITION = "transform 140ms ease-out";
const NEUTRAL_TILT = { x: 0, y: 0, z: 0 };

const SAVE_SPARK_COLORS = ["#10b981", "#ffdf5d", "#6ee7b7", "#000000"];
const PASS_SPARK_COLORS = ["#ef4444", "#ff9ec7", "#ffdf5d", "#000000"];

function getDragRotation(dx: number) {
  return Math.max(-22, Math.min(22, dx * 0.09));
}

function createBurst(id: number, direction: SwipeDirection): BurstEffect {
  const palette = direction === "right" ? SAVE_SPARK_COLORS : PASS_SPARK_COLORS;
  const count = direction === "right" ? 10 : 7;
  const dirSign = direction === "right" ? 1 : -1;

  const sparks = Array.from({ length: count }, (_, idx) => {
    const spread = -1 + (idx / Math.max(1, count - 1)) * 2;
    const distance = 65 + (idx % 3) * 32;
    return {
      key: `${id}-${idx}`,
      x: dirSign * (distance + (idx % 2) * 26),
      y: spread * 115 + (idx % 2 === 0 ? -18 : 14),
      rot: dirSign * (70 + idx * 35),
      color: palette[idx % palette.length],
      size: idx % 3 === 0 ? 12 : 9,
    };
  });

  return { id, direction, sparks };
}

function CardFace({
  card,
  dragX = 0,
  showStamp = false,
}: {
  card: ColoredIdeaCard;
  dragX?: number;
  showStamp?: boolean;
}) {
  const stackItems = card.stack
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);

  const saveOpacity =
    showStamp && dragX > 16 ? Math.min(1, (dragX - 16) / 70) : 0;
  const passOpacity =
    showStamp && dragX < -16 ? Math.min(1, (-dragX - 16) / 70) : 0;

  return (
    <div className="relative flex h-full flex-col justify-between p-6 text-left">
      {saveOpacity > 0 && (
        <span
          aria-hidden="true"
          style={{
            opacity: saveOpacity,
            transform: `rotate(-12deg) scale(${0.85 + saveOpacity * 0.2})`,
          }}
          className="pointer-events-none absolute top-5 right-5 z-20 rounded-none border-2 border-black bg-[#34d399] px-3 py-1 text-sm font-extrabold tracking-widest text-black uppercase shadow-[3px_3px_0px_0px_#000]"
        >
          SAVE
        </span>
      )}

      {passOpacity > 0 && (
        <span
          aria-hidden="true"
          style={{
            opacity: passOpacity,
            transform: `rotate(12deg) scale(${0.85 + passOpacity * 0.2})`,
          }}
          className="pointer-events-none absolute top-5 left-5 z-20 rounded-none border-2 border-black bg-[#fb7185] px-3 py-1 text-sm font-extrabold tracking-widest text-black uppercase shadow-[3px_3px_0px_0px_#000]"
        >
          PASS
        </span>
      )}

      <div className="flex items-start justify-between gap-2">
        <span className="inline-block w-fit border-2 border-black bg-black px-2.5 py-1 text-xs font-bold tracking-wide text-white uppercase">
          {card.field}
        </span>
      </div>

      <p className="my-auto py-4 text-base/snug font-bold text-black sm:text-lg/snug">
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
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-6 sm:mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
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
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-6 sm:mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#ff9ec7] shadow-[5px_5px_0px_0px_#000] translate-y-2.5 scale-[0.96] rotate-3"
      />
      <div className="absolute inset-0 flex flex-col items-start justify-center gap-4 rounded-none border-2 border-black bg-white p-6 text-left shadow-[6px_6px_0px_0px_#000]">
        <span className="inline-block border-2 border-black bg-black px-2.5 py-1 text-xs font-bold tracking-wide text-white uppercase">
          OpenRouter Error
        </span>
        <p className="text-base/snug font-semibold text-black">{message}</p>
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

export default function SwipeDeck({
  domain,
  cards,
  isStreaming,
  errorMessage,
  onSwipeCard,
  onRetry,
}: SwipeDeckProps) {
  const [exiting, setExiting] = useState<ExitingCard[]>([]);
  const [bursts, setBursts] = useState<BurstEffect[]>([]);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [tilt, setTilt] = useState(NEUTRAL_TILT);
  const [isDragging, setIsDragging] = useState(false);

  const pointerIdRef = useRef<number | null>(null);
  const startRef = useRef({ x: 0, y: 0 });
  const lastSampleRef = useRef({ x: 0, t: 0 });
  const velocityRef = useRef(0);
  const swipeIdRef = useRef(0);
  const cleanupTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const burstTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  const removeExiting = useCallback((instanceId: number) => {
    const timer = cleanupTimersRef.current.get(instanceId);
    if (timer !== undefined) {
      clearTimeout(timer);
      cleanupTimersRef.current.delete(instanceId);
    }
    setExiting((prev) => prev.filter((item) => item.instanceId !== instanceId));
  }, []);

  const removeBurst = useCallback((id: number) => {
    const timer = burstTimersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      burstTimersRef.current.delete(id);
    }
    setBursts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const swipeCard = useCallback(
    (direction: SwipeDirection, startX = 0, startY = 0, startRot = 0) => {
      const first = cards[0];
      if (!first) return;

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const instanceId = ++swipeIdRef.current;

      setDrag({ x: 0, y: 0 });
      setTilt(NEUTRAL_TILT);
      setIsDragging(false);

      if (!prefersReducedMotion) {
        setExiting((prev) => [
          ...prev,
          {
            instanceId,
            card: first,
            direction,
            startX,
            startY,
            startRot,
          },
        ]);
        setBursts((prev) => [...prev.slice(-4), createBurst(instanceId, direction)]);

        const timer = setTimeout(() => {
          removeExiting(instanceId);
        }, FLY_OUT_FALLBACK_MS);
        cleanupTimersRef.current.set(instanceId, timer);

        const burstTimer = setTimeout(() => {
          removeBurst(instanceId);
        }, BURST_CLEANUP_MS);
        burstTimersRef.current.set(instanceId, burstTimer);
      }

      onSwipeCard(first, direction);
    },
    [cards, onSwipeCard, removeBurst, removeExiting]
  );

  useEffect(() => {
    const timers = cleanupTimersRef.current;
    const burstTimers = burstTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      burstTimers.forEach((timer) => clearTimeout(timer));
      burstTimers.clear();
    };
  }, []);

  useEffect(() => {
    if (cards.length === 0) return;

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
  }, [cards.length, swipeCard]);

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

  if (cards.length === 0) {
    if (errorMessage && !isStreaming) {
      return <ErrorCard message={errorMessage} onRetry={onRetry} />;
    }
    return <LoadingStack domain={domain} />;
  }

  const progress = Math.min(Math.abs(drag.x) / SWIPE_DISTANCE_THRESHOLD, 1);
  const isTilting =
    !isDragging && (tilt.x !== 0 || tilt.y !== 0 || tilt.z !== 0);

  const topShadowClass =
    isDragging && drag.x > 30
      ? "shadow-[7px_7px_0px_0px_#10b981]"
      : isDragging && drag.x < -30
        ? "shadow-[7px_7px_0px_0px_#ef4444]"
        : "shadow-[6px_6px_0px_0px_#000]";

  return (
    <div
      role="region"
      aria-label={`Idea card stack for ${domain}`}
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-6 sm:mt-10 md:mt-12 h-95 sm:h-110 w-full max-w-sm"
    >
      {cards.map((card, index) => {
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
                ? `${topShadowClass} cursor-grab active:cursor-grabbing touch-pan-y select-none`
                : "shadow-[5px_5px_0px_0px_#000] pointer-events-none"
            }`}
          >
            {index <= 2 && (
              <CardFace
                card={card}
                dragX={isTop && isDragging ? drag.x : 0}
                showStamp={isTop && isDragging}
              />
            )}
          </div>
        );
      })}

      {exiting.map((item, idx) => {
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
            className={`animate-card-fly-out absolute inset-0 rounded-none border-2 border-black ${item.card.bg} ${
              item.direction === "right"
                ? "shadow-[7px_7px_0px_0px_#10b981]"
                : "shadow-[7px_7px_0px_0px_#ef4444]"
            } pointer-events-none`}
          >
            <CardFace
              card={item.card}
              dragX={item.direction === "right" ? 120 : -120}
              showStamp
            />
          </div>
        );
      })}

      {bursts.map((burst) => (
        <div
          key={burst.id}
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 z-60 ${
            burst.direction === "right" ? "right-2" : "left-2"
          }`}
        >
          {burst.sparks.map((spark) => (
            <span
              key={spark.key}
              style={
                {
                  width: spark.size,
                  height: spark.size,
                  backgroundColor: spark.color,
                  ["--spark-x"]: `${spark.x}px`,
                  ["--spark-y"]: `${spark.y}px`,
                  ["--spark-rot"]: `${spark.rot}deg`,
                } as CSSProperties
              }
              onAnimationEnd={() => removeBurst(burst.id)}
              className="animate-swipe-spark absolute border border-black"
            />
          ))}
        </div>
      ))}
    </div>
  );
}
