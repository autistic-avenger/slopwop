"use client";
import { useState } from "react";

interface DomainPickerProps {
  onSubmitDomain?: (domain: string) => void;
}

const QUICK_DOMAINS = [
  "SaaS",
  "EdTech",
  "Local Ops",
  "Creator Economy",
  "DevTools",
  "Fitness",
];

function DomainPicker({ onSubmitDomain }: DomainPickerProps) {
  const [domain, setDomain] = useState<string>("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmitDomain?.(domain.trim());
      }}
      className="mt-7 w-full max-w-lg mx-auto flex flex-col items-center gap-4"
    >
      <label htmlFor="domain-input" className="sr-only">
        Domain
      </label>
      <input
        id="domain-input"
        type="text"
        value={domain}
        onChange={(e) => setDomain(e.target.value)}
        placeholder="Enter a domain or problem statement..."
        className="w-full rounded-none border-2 border-black bg-white px-4 py-3 text-base font-medium text-black placeholder:text-black/45 shadow-[5px_5px_0px_0px_#000] transition-all duration-150 focus:outline-none focus:translate-0.5 focus:shadow-[3px_3px_0px_0px_#000]"
      />
      <button
        type="submit"
        className="cursor-pointer rounded-none border-2 border-black bg-[#ffdf5d] px-7 py-3 text-base font-bold text-black shadow-[5px_5px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[3px_3px_0px_0px_#000] active:translate-1.25 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
      >
        Start Swiping...
      </button>

      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        {QUICK_DOMAINS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => {
              setDomain(item);
              onSubmitDomain?.(item);
            }}
            className="cursor-pointer rounded-none border-2 border-black bg-white px-2.5 py-1 text-xs font-bold text-black shadow-[2px_2px_0px_0px_#000] transition-all duration-150 hover:bg-[#ffdf5d] hover:translate-0.5 hover:shadow-[1px_1px_0px_0px_#000] active:translate-0.5 active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
          >
            {item}
          </button>
        ))}
      </div>

      <p className="mt-1 text-xs font-medium text-black/55">
        Paste a topic or full problem statement · Drag cards or use arrow keys
      </p>
    </form>
  );
}

export default DomainPicker;
