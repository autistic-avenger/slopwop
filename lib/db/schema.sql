CREATE TABLE IF NOT EXISTS domains (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  view_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS domain_aliases (
  input_slug TEXT PRIMARY KEY,
  domain_slug TEXT NOT NULL REFERENCES domains(slug) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY,
  domain_slug TEXT NOT NULL REFERENCES domains(slug) ON DELETE CASCADE,
  field TEXT NOT NULL,
  idea TEXT NOT NULL,
  stack TEXT NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0,
  passes INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'openrouter',
  prompt_version TEXT NOT NULL DEFAULT 'v2.2',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ideas_domain_score
  ON ideas (domain_slug, (likes - passes) DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS visitors (
  visitor_id TEXT PRIMARY KEY,
  country TEXT,
  country_code TEXT,
  region TEXT,
  city TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  timezone TEXT,
  device_type TEXT,
  browser TEXT,
  os TEXT,
  referrer TEXT,
  user_agent TEXT,
  ip_hash TEXT,
  hit_count INTEGER NOT NULL DEFAULT 1,
  swipe_count INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  pass_count INTEGER NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_visitors_last_seen
  ON visitors (last_seen_at DESC);

CREATE TABLE IF NOT EXISTS swipes (
  id BIGSERIAL PRIMARY KEY,
  visitor_id TEXT,
  domain_slug TEXT NOT NULL REFERENCES domains(slug) ON DELETE CASCADE,
  idea_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('left', 'right')),
  field TEXT NOT NULL,
  idea TEXT NOT NULL,
  stack TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_swipes_domain_created
  ON swipes (domain_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_swipes_idea
  ON swipes (idea_id);

CREATE TABLE IF NOT EXISTS analytics_events (
  id BIGSERIAL PRIMARY KEY,
  visitor_id TEXT REFERENCES visitors(visitor_id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  path TEXT,
  domain_slug TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  country TEXT,
  city TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  device_type TEXT,
  browser TEXT,
  os TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_created_at
  ON analytics_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_type
  ON analytics_events (event_type, created_at DESC);
