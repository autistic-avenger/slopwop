# Slopwop

One man's slop is another man's startup.

Tinder-style swipe deck for startup-worthy, hackathon-winning ideas. Built with Next.js 16, Tailwind CSS 4, OpenRouter, and Neon PostgreSQL.

## Demo

<!-- Add your demo video, GIF, or screenshots here -->

## What it does
- Pick a domain (or paste a full problem statement) — the app identifies the single canonical domain first and streams 10 `{ field, idea, stack }` cards per batch.
- Popular domains (`SaaS`, `EdTech`, `Local Ops`, `Creator Economy`, `DevTools`, `Fitness`) load instantly from a seeded Neon Postgres pool while fresh batches refill in the background.
- Swipe left/right (drag, flick, or arrow keys) with live `SAVE` / `PASS` stamps and spark bursts; swipes persist in Neon and feed back into future prompts isolated per domain.
- Visit `/log` for live analytics, unique visitors, total hits, swipe stats, device/browser/OS breakdown, and an interactive 3D visitor globe (`cobe`).

## Deploy (Vercel + Neon)
1. Push this repo to GitHub.
2. Create a PostgreSQL database on [Neon](https://neon.tech) and copy its pooled `DATABASE_URL`.
3. Import the repo into Vercel and add these environment variables:
   - `DATABASE_URL`
   - `LOG_PASSWORD` (required to unlock `/log` and `/api/log`)
   - `OPENROUTER_API_KEY`
   - `OPENROUTER_MODEL` (default: `openai/gpt-4.1-mini`)
   - `OPENROUTER_FALLBACK_MODELS` (default: `google/gemini-3.5-flash-lite`)
   - `OPENROUTER_FREE_FALLBACK_MODEL` (optional override; free fallback chain runs automatically on `402` / `503`)
   - `NEXT_PUBLIC_APP_URL` (your deployed Vercel URL)
   - `ANALYTICS_SALT` (random string used to hash visitor IPs)
4. Run the schema script once against your Neon database:

```bash
node scripts/init-db.mjs
```

Seeded starter ideas populate automatically on first request.

## Local development

```bash
npm install
cp .env.example .env
# Fill in OPENROUTER_API_KEY and DATABASE_URL in .env
node scripts/init-db.mjs
npm run dev
```

Open `http://localhost:3000` for the swipe deck and `http://localhost:3000/log` for analytics.
