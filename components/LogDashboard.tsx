"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import VisitorGlobe from "@/components/VisitorGlobe";
import type { LogDashboardData } from "@/lib/analytics/store";

interface LogDashboardProps {
  initialData: LogDashboardData;
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function KpiCard({
  label,
  value,
  sub,
  bg = "bg-white",
}: {
  label: string;
  value: string | number;
  sub?: string;
  bg?: string;
}) {
  return (
    <div
      className={`rounded-none border-2 border-black ${bg} p-4 shadow-[4px_4px_0px_0px_#000]`}
    >
      <span className="block text-[11px] font-bold tracking-wider text-black/65 uppercase">
        {label}
      </span>
      <span className="mt-1 block text-3xl font-extrabold tracking-tight text-black">
        {value}
      </span>
      {sub && (
        <span className="mt-1 block text-xs font-semibold text-black/65">
          {sub}
        </span>
      )}
    </div>
  );
}

function BarList({
  title,
  items,
  accent,
}: {
  title: string;
  items: Array<{ name: string; count: number }>;
  accent: string;
}) {
  const max = Math.max(1, ...items.map((item) => item.count));

  return (
    <div className="rounded-none border-2 border-black bg-white p-4 shadow-[4px_4px_0px_0px_#000]">
      <h2 className="text-xs font-bold tracking-wider text-black uppercase">
        {title}
      </h2>
      {items.length === 0 ? (
        <p className="mt-3 text-xs font-medium text-black/50">No data yet.</p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {items.map((item) => (
            <div key={item.name}>
              <div className="flex items-center justify-between text-xs font-bold text-black">
                <span className="truncate">{item.name}</span>
                <span>{item.count}</span>
              </div>
              <div className="mt-1 h-2.5 w-full border border-black bg-black/10">
                <div
                  className={`h-full ${accent}`}
                  style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const EVENT_BADGE_COLORS: Record<string, string> = {
  page_view: "bg-[#bff8de] text-black",
  swipe_right: "bg-[#34d399] text-black",
  swipe_left: "bg-[#fb7185] text-black",
  ideas_served: "bg-[#b8a9ff] text-black",
  ideas_generated: "bg-[#ffdf5d] text-black",
  ideas_error: "bg-red-600 text-white",
  domain_start: "bg-[#ffad70] text-black",
};

export default function LogDashboard({ initialData }: LogDashboardProps) {
  const router = useRouter();
  const [data, setData] = useState<LogDashboardData>(initialData);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/log", { cache: "no-store" });
      if (res.status === 401) {
        router.refresh();
        return;
      }
      if (res.ok) {
        const next = (await res.json()) as LogDashboardData;
        setData(next);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [router]);

  const handleLogout = useCallback(async () => {
    await fetch("/api/log/auth", { method: "DELETE" });
    router.refresh();
  }, [router]);

  const { summary } = data;
  const saveRate =
    summary.totalSwipes > 0
      ? Math.round((summary.totalLikes / summary.totalSwipes) * 100)
      : 0;

  return (
    <div className="min-h-screen px-4 py-6 md:px-8 linear-gradient-to-b">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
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
              <h1 className="text-2xl font-extrabold tracking-tight text-black">
                Slopwop /log
              </h1>
              <p className="text-xs font-semibold text-black/60">
                Neon Postgres live telemetry, visitors, swipes &amp; geo hits
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isRefreshing}
              className="cursor-pointer rounded-none border-2 border-black bg-[#ffdf5d] px-4 py-2 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[1px_1px_0px_0px_#000] active:translate-0.75 active:shadow-none disabled:opacity-60"
            >
              {isRefreshing ? "Refreshing..." : "Refresh"}
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="cursor-pointer rounded-none border-2 border-black bg-[#ff9ec7] px-4 py-2 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000] transition-all duration-150 hover:translate-0.5 hover:shadow-[1px_1px_0px_0px_#000] active:translate-0.75 active:shadow-none"
            >
              Lock
            </button>
            <Link
              href="/"
              className="rounded-none border-2 border-black bg-white px-4 py-2 text-xs font-bold tracking-wide text-black uppercase shadow-[3px_3px_0px_0px_#000] transition-all duration-150 hover:bg-[#bff8de] hover:translate-0.5 hover:shadow-[1px_1px_0px_0px_#000]"
            >
              Back to App
            </Link>
          </div>
        </header>

        {!data.configured && (
          <div className="rounded-none border-2 border-black bg-[#ff9ec7] p-4 font-bold text-black shadow-[4px_4px_0px_0px_#000]">
            DATABASE_URL is not configured. Add it to your environment and run
            <code className="mx-1 bg-white px-1.5 py-0.5 border border-black">
              node scripts/init-db.mjs
            </code>
            to initialize Neon Postgres tables.
          </div>
        )}

        <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <KpiCard
            label="Unique Visitors"
            value={summary.uniqueVisitors}
            sub={`${summary.activeLast24h} active in 24h`}
            bg="bg-[#ffdf5d]"
          />
          <KpiCard
            label="Total Hits"
            value={summary.totalHits}
            sub={`${summary.totalEvents} total events`}
            bg="bg-white"
          />
          <KpiCard
            label="Total Swipes"
            value={summary.totalSwipes}
            sub={`${summary.totalLikes} saved · ${summary.totalPasses} passed (${saveRate}%)`}
            bg="bg-[#ff9ec7]"
          />
          <KpiCard
            label="Ideas in Neon"
            value={summary.totalIdeas}
            sub={`across ${summary.totalDomains} domains`}
            bg="bg-[#b8a9ff]"
          />
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <VisitorGlobe markers={data.globeMarkers} />

          <div className="flex flex-col gap-4">
            <div className="rounded-none border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
              <h2 className="text-xs font-bold tracking-wider text-black uppercase">
                Top Locations
              </h2>
              {data.topLocations.length === 0 ? (
                <p className="mt-3 text-xs font-medium text-black/50">
                  No visitors logged yet.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b-2 border-black text-[11px] font-bold tracking-wide text-black/65 uppercase">
                        <th className="py-1.5 pr-3">Location</th>
                        <th className="py-1.5 pr-3">Visitors</th>
                        <th className="py-1.5 pr-3">Hits</th>
                        <th className="py-1.5">Swipes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topLocations.map((loc) => (
                        <tr
                          key={`${loc.country}-${loc.city}`}
                          className="border-b border-black/15 font-semibold text-black"
                        >
                          <td className="py-2 pr-3">
                            {loc.city}, {loc.country}
                          </td>
                          <td className="py-2 pr-3">{loc.visitors}</td>
                          <td className="py-2 pr-3">{loc.hits}</td>
                          <td className="py-2">{loc.swipes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-none border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
              <h2 className="text-xs font-bold tracking-wider text-black uppercase">
                Top Domains
              </h2>
              {data.topDomains.length === 0 ? (
                <p className="mt-3 text-xs font-medium text-black/50">
                  No domains yet.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b-2 border-black text-[11px] font-bold tracking-wide text-black/65 uppercase">
                        <th className="py-1.5 pr-3">Domain</th>
                        <th className="py-1.5 pr-3">Views</th>
                        <th className="py-1.5 pr-3">Ideas</th>
                        <th className="py-1.5 pr-3">Likes</th>
                        <th className="py-1.5">Passes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topDomains.map((dom) => (
                        <tr
                          key={dom.slug}
                          className="border-b border-black/15 font-semibold text-black"
                        >
                          <td className="py-2 pr-3">{dom.name}</td>
                          <td className="py-2 pr-3">{dom.views}</td>
                          <td className="py-2 pr-3">{dom.ideas}</td>
                          <td className="py-2 pr-3 text-emerald-700">{dom.likes}</td>
                          <td className="py-2 text-rose-700">{dom.passes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <BarList title="Devices" items={data.devices} accent="bg-[#ffdf5d]" />
          <BarList title="Browsers" items={data.browsers} accent="bg-[#b8a9ff]" />
          <BarList title="Operating Systems" items={data.oses} accent="bg-[#ff9ec7]" />
          <BarList
            title="Event Types"
            items={data.eventBreakdown.map((e) => ({
              name: e.eventType,
              count: e.count,
            }))}
            accent="bg-[#34d399]"
          />
        </section>

        {data.topIdeas.length > 0 && (
          <section className="rounded-none border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
            <h2 className="text-xs font-bold tracking-wider text-black uppercase">
              Top Swiped Ideas
            </h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {data.topIdeas.map((item) => (
                <div
                  key={item.id}
                  className="border-2 border-black bg-[#fffdf2] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="bg-black px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                      {item.domainSlug} · {item.field}
                    </span>
                    <span className="text-xs font-bold">
                      <span className="text-emerald-700">+{item.likes}</span>
                      {" / "}
                      <span className="text-rose-700">-{item.passes}</span>
                    </span>
                  </div>
                  <p className="mt-2 text-xs/snug font-semibold text-black">
                    {item.idea}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="rounded-none border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
          <h2 className="text-xs font-bold tracking-wider text-black uppercase">
            Recent Visitors
          </h2>
          {data.recentVisitors.length === 0 ? (
            <p className="mt-3 text-xs font-medium text-black/50">
              No visitors yet.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-170 text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-black text-[11px] font-bold tracking-wide text-black/65 uppercase">
                    <th className="py-1.5 pr-3">Visitor</th>
                    <th className="py-1.5 pr-3">Location</th>
                    <th className="py-1.5 pr-3">Device</th>
                    <th className="py-1.5 pr-3">TZ</th>
                    <th className="py-1.5 pr-3">Hits</th>
                    <th className="py-1.5 pr-3">Swipes</th>
                    <th className="py-1.5">Last Seen</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentVisitors.map((v) => (
                    <tr
                      key={v.visitorId}
                      className="border-b border-black/15 font-medium text-black"
                    >
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        {v.visitorId.slice(0, 12)}
                      </td>
                      <td className="py-2 pr-3">
                        {v.city}, {v.country}
                      </td>
                      <td className="py-2 pr-3">
                        {v.deviceType} · {v.browser} · {v.os}
                      </td>
                      <td className="py-2 pr-3 text-black/65">
                        {v.timezone || "—"}
                      </td>
                      <td className="py-2 pr-3 font-bold">{v.hitCount}</td>
                      <td className="py-2 pr-3 font-bold">
                        {v.swipeCount} ({v.likeCount}/{v.passCount})
                      </td>
                      <td
                        suppressHydrationWarning
                        className="py-2 whitespace-nowrap text-black/65"
                      >
                        {formatTime(v.lastSeenAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-none border-2 border-black bg-white p-4 shadow-[5px_5px_0px_0px_#000]">
          <h2 className="text-xs font-bold tracking-wider text-black uppercase">
            Recent Events
          </h2>
          {data.recentEvents.length === 0 ? (
            <p className="mt-3 text-xs font-medium text-black/50">
              No events logged yet.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-170 text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-black text-[11px] font-bold tracking-wide text-black/65 uppercase">
                    <th className="py-1.5 pr-3">Event</th>
                    <th className="py-1.5 pr-3">Path / Domain</th>
                    <th className="py-1.5 pr-3">Location</th>
                    <th className="py-1.5 pr-3">Client</th>
                    <th className="py-1.5 pr-3">Details</th>
                    <th className="py-1.5">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentEvents.map((ev) => (
                    <tr
                      key={ev.id}
                      className="border-b border-black/15 font-medium text-black"
                    >
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block border border-black px-2 py-0.5 text-[10px] font-bold uppercase ${
                            EVENT_BADGE_COLORS[ev.eventType] || "bg-white text-black"
                          }`}
                        >
                          {ev.eventType}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-semibold">
                        {ev.domainSlug || ev.path || "/"}
                      </td>
                      <td className="py-2 pr-3">
                        {[ev.city, ev.country].filter(Boolean).join(", ") || "—"}
                      </td>
                      <td className="py-2 pr-3 text-black/65">
                        {[ev.deviceType, ev.browser].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-black/65">
                        {JSON.stringify(ev.meta).slice(0, 70)}
                      </td>
                      <td
                        suppressHydrationWarning
                        className="py-2 whitespace-nowrap text-black/65"
                      >
                        {formatTime(ev.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
