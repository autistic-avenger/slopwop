"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";

interface DeckCard {
  id: number;
  bg: string;
}

interface ExitingCard {
  instanceId: number;
  bg: string;
  direction: "left" | "right";
  startX: number;
  startY: number;
  startRot: number;
}

interface DeckState {
  cards: DeckCard[];
  exiting: ExitingCard[];
}

const INITIAL_CARDS: DeckCard[] = [
  { id: 1, bg: "bg-[#ffdf5d]" },
  { id: 2, bg: "bg-[#ff9ec7]" },
  { id: 3, bg: "bg-[#b8a9ff]" },
  { id: 4, bg: "bg-[#ffad70]" },
  { id: 5, bg: "bg-white" },
];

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

export default function SwipeDeck() {
  const [deck, setDeck] = useState<DeckState>({
    cards: INITIAL_CARDS,
    exiting: [],
  });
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

        const nextExiting = prefersReducedMotion
          ? prev.exiting
          : [
              ...prev.exiting,
              {
                instanceId,
                bg: first.bg,
                direction,
                startX,
                startY,
                startRot,
              },
            ];

        return {
          cards: [...rest, first],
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
    [removeExiting]
  );

  useEffect(() => {
    const timers = cleanupTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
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
  }, [swipeCard]);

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

  const progress = Math.min(Math.abs(drag.x) / SWIPE_DISTANCE_THRESHOLD, 1);
  const isTilting =
    !isDragging && (tilt.x !== 0 || tilt.y !== 0 || tilt.z !== 0);

  return (
    <div
      role="region"
      aria-label="Idea card stack"
      className="animate-deck-enter motion-reduce:animate-none relative mx-auto mt-10 md:mt-12 h-[380px] sm:h-[440px] w-full max-w-sm"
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
            aria-hidden="true"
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
          />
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
            className={`animate-card-fly-out absolute inset-0 rounded-none border-2 border-black ${item.bg} shadow-[6px_6px_0px_0px_#000] pointer-events-none`}
          />
        );
      })}
    </div>
  );
}
