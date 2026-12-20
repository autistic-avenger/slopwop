"use client";
import { useState } from "react";

interface DomainPickerProps {
  onSubmitDomain?: (domain: string) => void;
}

function DomainPicker({ onSubmitDomain }: DomainPickerProps) {
  const [domain, setDomain] = useState<string>("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmitDomain?.(domain.trim());
      }}
      className="mt-8 w-full max-w-md mx-auto flex flex-col items-center gap-4"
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
        className="w-full rounded-none border-2 border-black bg-white px-4 py-3 text-base font-medium text-black placeholder:text-black/45 shadow-[5px_5px_0px_0px_#000] transition-all duration-150 focus:outline-none focus:translate-x-0.5 focus:translate-y-0.5 focus:shadow-[3px_3px_0px_0px_#000]"
      />
      <button
        type="submit"
        className="cursor-pointer rounded-none border-2 border-black bg-[#ffdf5d] px-6 py-3 text-base font-bold text-black shadow-[5px_5px_0px_0px_#000] transition-all duration-150 hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-[3px_3px_0px_0px_#000] active:translate-x-[5px] active:translate-y-[5px] active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
      >
        Start Swiping...
      </button>
    </form>
  );
}

export default DomainPicker