import { getDb } from "@/lib/db";
import type { RequestMeta } from "@/lib/analytics/geo";

export type AnalyticsEventType =
  | "page_view"
  | "domain_start"
  | "swipe_right"
  | "swipe_left"
  | "ideas_served"
  | "ideas_generated"
  | "ideas_error";

export async function recordAnalyticsEvent(
  meta: RequestMeta,
  eventType: AnalyticsEventType,
  options?: {
    path?: string;
    domainSlug?: string | null;
    data?: Record<string, unknown>;
    incrementHit?: boolean;
    incrementSwipe?: "left" | "right";
  }
) {
  const sql = getDb();
  if (!sql) return;

  const hitDelta = options?.incrementHit ? 1 : 0;
  const swipeDelta = options?.incrementSwipe ? 1 : 0;
  const likeDelta = options?.incrementSwipe === "right" ? 1 : 0;
  const passDelta = options?.incrementSwipe === "left" ? 1 : 0;

  await sql`
    INSERT INTO visitors (
      visitor_id, country, country_code, region, city,
      latitude, longitude, timezone, device_type, browser, os,
      referrer, user_agent, ip_hash,
      hit_count, swipe_count, like_count, pass_count,
      first_seen_at, last_seen_at
    )
    VALUES (
      ${meta.visitorId},
      ${meta.country},
      ${meta.countryCode},
      ${meta.region},
      ${meta.city},
      ${meta.latitude},
      ${meta.longitude},
      ${meta.timezone},
      ${meta.deviceType},
      ${meta.browser},
      ${meta.os},
      ${meta.referrer},
      ${meta.userAgent},
      ${meta.ipHash},
      ${Math.max(1, hitDelta)},
      ${swipeDelta},
      ${likeDelta},
      ${passDelta},
      NOW(),
      NOW()
    )
    ON CONFLICT (visitor_id) DO UPDATE SET
      country = COALESCE(EXCLUDED.country, visitors.country),
      country_code = COALESCE(EXCLUDED.country_code, visitors.country_code),
      region = COALESCE(EXCLUDED.region, visitors.region),
      city = COALESCE(EXCLUDED.city, visitors.city),
      latitude = COALESCE(EXCLUDED.latitude, visitors.latitude),
      longitude = COALESCE(EXCLUDED.longitude, visitors.longitude),
      timezone = COALESCE(EXCLUDED.timezone, visitors.timezone),
      device_type = EXCLUDED.device_type,
      browser = EXCLUDED.browser,
      os = EXCLUDED.os,
      referrer = COALESCE(EXCLUDED.referrer, visitors.referrer),
      user_agent = EXCLUDED.user_agent,
      hit_count = visitors.hit_count + ${hitDelta},
      swipe_count = visitors.swipe_count + ${swipeDelta},
      like_count = visitors.like_count + ${likeDelta},
      pass_count = visitors.pass_count + ${passDelta},
      last_seen_at = NOW()
  `;

  await sql`
    INSERT INTO analytics_events (
      visitor_id, event_type, path, domain_slug, meta,
      country, city, latitude, longitude,
      device_type, browser, os
    )
    VALUES (
      ${meta.visitorId},
      ${eventType},
      ${options?.path?.slice(0, 160) ?? "/"},
      ${options?.domainSlug ?? null},
      ${JSON.stringify(options?.data ?? {})}::jsonb,
      ${meta.country},
      ${meta.city},
      ${meta.latitude},
      ${meta.longitude},
      ${meta.deviceType},
      ${meta.browser},
      ${meta.os}
    )
  `;
}

export interface LogDashboardData {
  configured: boolean;
  summary: {
    uniqueVisitors: number;
    totalHits: number;
    totalEvents: number;
    totalIdeas: number;
    totalDomains: number;
    totalSwipes: number;
    totalLikes: number;
    totalPasses: number;
    activeLast24h: number;
  };
  globeMarkers: Array<{
    location: [number, number];
    size: number;
    label: string;
    hits: number;
    visitors: number;
  }>;
  topLocations: Array<{
    country: string;
    city: string;
    visitors: number;
    hits: number;
    swipes: number;
  }>;
  topDomains: Array<{
    slug: string;
    name: string;
    views: number;
    ideas: number;
    likes: number;
    passes: number;
  }>;
  devices: Array<{ name: string; count: number }>;
  browsers: Array<{ name: string; count: number }>;
  oses: Array<{ name: string; count: number }>;
  eventBreakdown: Array<{ eventType: string; count: number }>;
  topIdeas: Array<{
    id: string;
    domainSlug: string;
    field: string;
    idea: string;
    likes: number;
    passes: number;
  }>;
  recentVisitors: Array<{
    visitorId: string;
    country: string;
    city: string;
    deviceType: string;
    browser: string;
    os: string;
    timezone: string | null;
    referrer: string | null;
    hitCount: number;
    swipeCount: number;
    likeCount: number;
    passCount: number;
    lastSeenAt: string;
  }>;
  recentEvents: Array<{
    id: string;
    eventType: string;
    path: string | null;
    domainSlug: string | null;
    country: string | null;
    city: string | null;
    deviceType: string | null;
    browser: string | null;
    meta: Record<string, unknown>;
    createdAt: string;
  }>;
}

export async function getLogDashboardData(): Promise<LogDashboardData> {
  const sql = getDb();
  if (!sql) {
    return {
      configured: false,
      summary: {
        uniqueVisitors: 0,
        totalHits: 0,
        totalEvents: 0,
        totalIdeas: 0,
        totalDomains: 0,
        totalSwipes: 0,
        totalLikes: 0,
        totalPasses: 0,
        activeLast24h: 0,
      },
      globeMarkers: [],
      topLocations: [],
      topDomains: [],
      devices: [],
      browsers: [],
      oses: [],
      eventBreakdown: [],
      topIdeas: [],
      recentVisitors: [],
      recentEvents: [],
    };
  }

  const [
    visitorTotals,
    ideaTotals,
    eventTotals,
    markers,
    locations,
    domains,
    devices,
    browsers,
    oses,
    eventBreakdown,
    topIdeas,
    recentVisitors,
    recentEvents,
  ] = await Promise.all([
    sql`
      SELECT
        COUNT(*)::int AS unique_visitors,
        COALESCE(SUM(hit_count), 0)::int AS total_hits,
        COALESCE(SUM(swipe_count), 0)::int AS total_swipes,
        COALESCE(SUM(like_count), 0)::int AS total_likes,
        COALESCE(SUM(pass_count), 0)::int AS total_passes,
        COUNT(*) FILTER (WHERE last_seen_at >= NOW() - INTERVAL '24 hours')::int AS active_24h
      FROM visitors
    `,
    sql`
      SELECT
        COUNT(*)::int AS total_ideas,
        COUNT(DISTINCT domain_slug)::int AS total_domains
      FROM ideas
    `,
    sql`SELECT COUNT(*)::int AS total_events FROM analytics_events`,
    sql`
      SELECT
        ROUND(latitude::numeric, 2)::double precision AS lat,
        ROUND(longitude::numeric, 2)::double precision AS lng,
        COALESCE(city, 'Unknown') AS city,
        COALESCE(country, 'Unknown') AS country,
        COUNT(*)::int AS visitors,
        COALESCE(SUM(hit_count), 0)::int AS hits
      FROM visitors
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL
      GROUP BY 1, 2, 3, 4
      ORDER BY hits DESC
      LIMIT 60
    `,
    sql`
      SELECT
        COALESCE(country, 'Unknown') AS country,
        COALESCE(city, 'Unknown') AS city,
        COUNT(*)::int AS visitors,
        COALESCE(SUM(hit_count), 0)::int AS hits,
        COALESCE(SUM(swipe_count), 0)::int AS swipes
      FROM visitors
      GROUP BY 1, 2
      ORDER BY hits DESC, visitors DESC
      LIMIT 15
    `,
    sql`
      SELECT
        d.slug,
        d.name,
        d.view_count::int AS views,
        COUNT(i.id)::int AS ideas,
        COALESCE(SUM(i.likes), 0)::int AS likes,
        COALESCE(SUM(i.passes), 0)::int AS passes
      FROM domains d
      LEFT JOIN ideas i ON i.domain_slug = d.slug
      GROUP BY d.slug, d.name, d.view_count
      ORDER BY d.view_count DESC, likes DESC, ideas DESC
      LIMIT 15
    `,
    sql`
      SELECT COALESCE(device_type, 'unknown') AS name, COUNT(*)::int AS count
      FROM visitors GROUP BY 1 ORDER BY count DESC
    `,
    sql`
      SELECT COALESCE(browser, 'Other') AS name, COUNT(*)::int AS count
      FROM visitors GROUP BY 1 ORDER BY count DESC LIMIT 8
    `,
    sql`
      SELECT COALESCE(os, 'Other') AS name, COUNT(*)::int AS count
      FROM visitors GROUP BY 1 ORDER BY count DESC LIMIT 8
    `,
    sql`
      SELECT event_type, COUNT(*)::int AS count
      FROM analytics_events GROUP BY 1 ORDER BY count DESC
    `,
    sql`
      SELECT id, domain_slug, field, idea, likes::int, passes::int
      FROM ideas
      WHERE likes > 0 OR passes > 0
      ORDER BY (likes - passes) DESC, likes DESC
      LIMIT 10
    `,
    sql`
      SELECT
        visitor_id,
        COALESCE(country, 'Unknown') AS country,
        COALESCE(city, 'Unknown') AS city,
        COALESCE(device_type, 'unknown') AS device_type,
        COALESCE(browser, 'Other') AS browser,
        COALESCE(os, 'Other') AS os,
        timezone,
        referrer,
        hit_count::int,
        swipe_count::int,
        like_count::int,
        pass_count::int,
        last_seen_at
      FROM visitors
      ORDER BY last_seen_at DESC
      LIMIT 30
    `,
    sql`
      SELECT
        id::text,
        event_type,
        path,
        domain_slug,
        country,
        city,
        device_type,
        browser,
        meta,
        created_at
      FROM analytics_events
      ORDER BY created_at DESC
      LIMIT 50
    `,
  ]);

  const vt = visitorTotals[0] ?? {};
  const it = ideaTotals[0] ?? {};
  const et = eventTotals[0] ?? {};

  return {
    configured: true,
    summary: {
      uniqueVisitors: Number(vt.unique_visitors ?? 0),
      totalHits: Number(vt.total_hits ?? 0),
      totalEvents: Number(et.total_events ?? 0),
      totalIdeas: Number(it.total_ideas ?? 0),
      totalDomains: Number(it.total_domains ?? 0),
      totalSwipes: Number(vt.total_swipes ?? 0),
      totalLikes: Number(vt.total_likes ?? 0),
      totalPasses: Number(vt.total_passes ?? 0),
      activeLast24h: Number(vt.active_24h ?? 0),
    },
    globeMarkers: markers.map((m) => ({
      location: [Number(m.lat), Number(m.lng)] as [number, number],
      size: Math.min(0.14, Math.max(0.045, 0.04 + Math.sqrt(Number(m.hits)) * 0.015)),
      label: `${m.city}, ${m.country}`,
      hits: Number(m.hits),
      visitors: Number(m.visitors),
    })),
    topLocations: locations.map((l) => ({
      country: String(l.country),
      city: String(l.city),
      visitors: Number(l.visitors),
      hits: Number(l.hits),
      swipes: Number(l.swipes),
    })),
    topDomains: domains.map((d) => ({
      slug: String(d.slug),
      name: String(d.name),
      views: Number(d.views),
      ideas: Number(d.ideas),
      likes: Number(d.likes),
      passes: Number(d.passes),
    })),
    devices: devices.map((d) => ({ name: String(d.name), count: Number(d.count) })),
    browsers: browsers.map((b) => ({ name: String(b.name), count: Number(b.count) })),
    oses: oses.map((o) => ({ name: String(o.name), count: Number(o.count) })),
    eventBreakdown: eventBreakdown.map((e) => ({
      eventType: String(e.event_type),
      count: Number(e.count),
    })),
    topIdeas: topIdeas.map((i) => ({
      id: String(i.id),
      domainSlug: String(i.domain_slug),
      field: String(i.field),
      idea: String(i.idea),
      likes: Number(i.likes),
      passes: Number(i.passes),
    })),
    recentVisitors: recentVisitors.map((v) => ({
      visitorId: String(v.visitor_id),
      country: String(v.country),
      city: String(v.city),
      deviceType: String(v.device_type),
      browser: String(v.browser),
      os: String(v.os),
      timezone: v.timezone ? String(v.timezone) : null,
      referrer: v.referrer ? String(v.referrer) : null,
      hitCount: Number(v.hit_count),
      swipeCount: Number(v.swipe_count),
      likeCount: Number(v.like_count),
      passCount: Number(v.pass_count),
      lastSeenAt: new Date(v.last_seen_at as string).toISOString(),
    })),
    recentEvents: recentEvents.map((e) => ({
      id: String(e.id),
      eventType: String(e.event_type),
      path: e.path ? String(e.path) : null,
      domainSlug: e.domain_slug ? String(e.domain_slug) : null,
      country: e.country ? String(e.country) : null,
      city: e.city ? String(e.city) : null,
      deviceType: e.device_type ? String(e.device_type) : null,
      browser: e.browser ? String(e.browser) : null,
      meta: (e.meta && typeof e.meta === "object" ? e.meta : {}) as Record<string, unknown>,
      createdAt: new Date(e.created_at as string).toISOString(),
    })),
  };
}
