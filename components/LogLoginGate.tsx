"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LogLoginGate() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!password || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/log/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(payload.error || "Incorrect password.");
        return;
      }

      setPassword("");
      router.refresh();
    } catch {
      setError("Could not reach server. Please retry.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 linear-gradient-to-b">
      <div className="w-full max-w-sm rounded-none border-2 border-black bg-white p-6 shadow-[6px_6px_0px_0px_#000]">
        <div className="flex items-center gap-3">
          <div className="relative size-10 shrink-0">
            <Image
              src="/logo.png"
              alt="Slopwop logo"
              fill
              sizes="40px"
              className="object-contain"
            />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-black">
              Slopwop /log
            </h1>
            <p className="text-xs font-semibold text-black/60">
              Protected analytics dashboard
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="log-password"
              className="block text-xs font-bold tracking-wider text-black uppercase"
            >
              Password
            </label>
            <input
              id="log-password"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter LOG_PASSWORD..."
              className="mt-1.5 w-full rounded-none border-2 border-black bg-white px-3.5 py-2.5 text-sm font-medium text-black placeholder:text-black/45 shadow-[4px_4px_0px_0px_#000] transition-all duration-150 focus:outline-none focus:translate-0.5 focus:shadow-[2px_2px_0px_0px_#000]"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="border-2 border-black bg-[#fb7185] px-3 py-2 text-xs font-bold text-black"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="submit"
              disabled={isSubmitting || !password}
              className="flex-1 cursor-pointer rounded-none border-2 border-black bg-[#ffdf5d] px-4 py-2.5 text-sm font-bold text-black shadow-[4px_4px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[2px_2px_0px_0px_#000] active:translate-1 active:shadow-none disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              {isSubmitting ? "Unlocking..." : "Unlock"}
            </button>
            <Link
              href="/"
              className="rounded-none border-2 border-black bg-white px-4 py-2.5 text-sm font-bold text-black shadow-[4px_4px_0px_0px_#000] transition-all duration-150 hover:bg-[#bff8de] hover:translate-0.5 hover:shadow-[2px_2px_0px_0px_#000]"
            >
              Back
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
