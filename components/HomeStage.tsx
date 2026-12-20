"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import DomainPicker from "@/components/breadcrumbs/DomainPicker";
import SwipeDeck from "@/components/SwipeDeck";
import { useIdeasStream } from "@/lib/ideas/useIdeasStream";

const TRANSITION_SWAP_DELAY_MS = 450;

export default function HomeStage() {
  const [activeInput, setActiveInput] = useState<string>("");
  const [showPicker, setShowPicker] = useState(true);
  const [showDeck, setShowDeck] = useState(false);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasDomain = activeInput.length > 0;
  const {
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
  } = useIdeasStream();

  useEffect(() => {
    return () => {
      if (swapTimerRef.current !== null) {
        clearTimeout(swapTimerRef.current);
      }
    };
  }, []);

  const handleSubmitDomain = (domain: string) => {
    if (!domain || hasDomain) return;

    setActiveInput(domain);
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

  const handleBackToPicker = () => {
    if (swapTimerRef.current !== null) {
      clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }
    reset();
    setActiveInput("");
    setShowDeck(false);
    setShowPicker(true);
  };

  const displayDomain = detectedDomain || activeInput;

  return (
    <div className="min-h-screen flex flex-col items-center px-4 py-4 md:py-7 linear-gradient-to-b overflow-x-clip">
      <div
        aria-hidden="true"
        className={`w-full transition-[flex-grow] duration-900 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          hasDomain ? "grow-0" : "grow"
        }`}
      />

      <header className="w-full text-center">
        <div
          className={`flex items-center justify-center transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            hasDomain ? "flex-row gap-3" : "flex-col gap-3"
          }`}
        >
          <div
            className={`relative shrink-0 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              hasDomain
                ? "size-12 drop-shadow-[2px_2px_0px_rgba(0,0,0,0.85)]"
                : "size-28 sm:size-36 drop-shadow-[4px_4px_0px_rgba(0,0,0,0.85)]"
            }`}
          >
            <Image
              src="/logo.png"
              alt="Slopwop llama mascot logo"
              fill
              sizes="(max-width: 640px) 112px, 144px"
              priority
              className="object-contain"
            />
          </div>

          <h1
            className={`font-extrabold tracking-tight text-black transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              hasDomain ? "text-3xl sm:text-4xl" : "text-5xl sm:text-6xl"
            }`}
          >
            Slopwop
          </h1>
        </div>

        <p
          className={`mx-auto max-w-md italic text-black/75 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            hasDomain
              ? "mt-1 text-sm"
              : "mt-2 text-base md:text-lg"
          }`}
        >
          &ldquo;One man&apos;s slop is another man&apos;s startup&rdquo;
        </p>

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
      </header>

      <main className="w-full grow flex flex-col items-center">
        {showDeck && (
          <>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleBackToPicker}
                aria-label="Change domain"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border-2 border-black bg-[#ffdf5d] px-3 py-1 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[1px_1px_0px_0px_#000] active:translate-0.75 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  className="size-3.5 shrink-0"
                >
                  <path
                    d="M10 3L5 8l5 5"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                  />
                </svg>
                Back
              </button>
              <span className="border-2 border-black bg-white px-3 py-1 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000]">
                {detectedDomain
                  ? `Domain: ${detectedDomain}`
                  : "Detecting domain..."}
              </span>
              {savedCount + passedCount > 0 && (
                <span className="border border-black bg-black px-2.5 py-1 text-[11px] font-bold tracking-wide text-white uppercase">
                  {savedCount} saved · {passedCount} passed
                </span>
              )}
            </div>

            <SwipeDeck
              domain={displayDomain}
              cards={cards}
              isStreaming={isStreaming}
              errorMessage={errorMessage}
              onSwipeCard={recordSwipe}
              onRetry={retry}
            />
          </>
        )}
      </main>
    </div>
  );
}
