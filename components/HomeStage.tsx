"use client";

import { useState, type ReactNode } from "react";
import DomainPicker from "@/components/breadcrumbs/DomainPicker";
import SwipeDeck from "@/components/SwipeDeck";

interface HomeStageProps {
  children: ReactNode;
}

export default function HomeStage({ children }: HomeStageProps) {
  const [activeDomain, setActiveDomain] = useState<string>("");
  const hasDomain = activeDomain.length > 0;

  return (
    <div className="min-h-screen flex flex-col items-center px-4 py-3 md:py-7 linear-gradient-to-b">
      <div
        aria-hidden="true"
        className={`w-full transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none ${
          hasDomain ? "grow-0" : "grow"
        }`}
      />
      <div className="w-full text-center">
        {children}
        {hasDomain ? (
          <SwipeDeck />
        ) : (
          <DomainPicker onSubmitDomain={setActiveDomain} />
        )}
      </div>
      <div aria-hidden="true" className="w-full grow" />
    </div>
  );
}
