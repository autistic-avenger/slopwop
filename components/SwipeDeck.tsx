"use client";

export default function SwipeDeck() {
  return (
    <div
      role="region"
      aria-label="Idea card stack"
      className="relative mx-auto mt-10 md:mt-12 h-[380px] sm:h-[440px] w-full max-w-sm"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#ffdf5d] shadow-[5px_5px_0px_0px_#000] translate-y-4 scale-[0.92] -rotate-3"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-[#f4f4f0] shadow-[5px_5px_0px_0px_#000] translate-y-2 scale-[0.96] rotate-2"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 rounded-none border-2 border-black bg-white shadow-[6px_6px_0px_0px_#000]"
      />
    </div>
  );
}
