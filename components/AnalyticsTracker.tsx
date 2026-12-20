"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { getClientVisitorId } from "@/lib/analytics/client-id";

export default function AnalyticsTracker() {
  const pathname = usePathname();
  const lastTrackedRef = useRef<string | null>(null);

  useEffect(() => {
    const currentPath = pathname || "/";
    if (lastTrackedRef.current === currentPath) return;
    lastTrackedRef.current = currentPath;

    const visitorId = getClientVisitorId();
    const timezone =
      typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined;

    void fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        visitorId,
        path: currentPath,
        referrer: typeof document !== "undefined" ? document.referrer : "",
        timezone,
      }),
      keepalive: true,
    }).catch(() => {
      // Ignore transient analytics failures.
    });
  }, [pathname]);

  return null;
}
