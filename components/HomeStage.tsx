"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import DomainPicker from "@/components/breadcrumbs/DomainPicker";
import SwipeDeck from "@/components/SwipeDeck";
import { useIdeasStream } from "@/lib/ideas/useIdeasStream";

interface HomeStageProps {
  children: ReactNode;
}

const TRANSITION_SWAP_DELAY_MS = 450;

export default function HomeStage({ children }: HomeStageProps) {
  const [activeDomain, setActiveDomain] = useState<string>("");
  const [showPicker, setShowPicker] = useState(true);
  const [showDeck, setShowDeck] = useState(false);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasDomain = activeDomain.length > 0;
  const { cards, isStreaming, errorMessage, start, markCardSeen, retry } =
    useIdeasStream();

  useEffect(() => {
    return () => {
      if (swapTimerRef.current !== null) {
        clearTimeout(swapTimerRef.current);
      }
    };
  }, []);

  const handleSubmitDomain = (domain: string) => {
    if (!domain || hasDomain) return;

    setActiveDomain(domain);
    start(domain);

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (swapTimerRef.current !== null) {
      clearTimeout(swapTimerRef.current);
    }

    if (prefersReducedMotion) {
      setShowPicker(false);
      setShowDeck(true);
      return;
    }

    swapTimerRef.current = setTimeout(() => {
      setShowPicker(false);
      setShowDeck(true);
      swapTimerRef.current = null;
    }, TRANSITION_SWAP_DELAY_MS);
  };

  return (
    <div className="min-h-screen flex flex-col items-center px-4 py-3 md:py-7 linear-gradient-to-b overflow-x-clip">
      <div
        aria-hidden="true"
        className={`w-full transition-[flex-grow] duration-900 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          hasDomain ? "grow-0" : "grow"
        }`}
      />
      <div className="w-full text-center">
        {children}
        {showPicker && (
          <div
            className={`grid transition-[grid-template-rows,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              hasDomain
                ? "grid-rows-[0fr] opacity-0 -translate-y-2 pointer-events-none"
                : "grid-rows-[1fr] opacity-100 translate-y-0"
            }`}
          >
            <div className="px-2 pb-3 overflow-hidden">
              <DomainPicker onSubmitDomain={handleSubmitDomain} />
            </div>
          </div>
        )}
      </div>
      <div className="w-full grow flex flex-col items-center">
        {showDeck && (
          <SwipeDeck
            domain={activeDomain}
            cards={cards}
            isStreaming={isStreaming}
            errorMessage={errorMessage}
            onConsumeCard={markCardSeen}
            onRetry={retry}
          />
        )}
      </div>
    </div>
  );
}
