import { createIdeaId, type IdeaCard } from "@/lib/ideas/schema";

interface SeedGroup {
  domain: string;
  domainSlug: string;
  ideas: Array<{ field: string; idea: string; stack: string }>;
}

const RAW_SEEDS: SeedGroup[] = [
  {
    domain: "SaaS",
    domainSlug: "saas",
    ideas: [
      {
        field: "Revenue Ops",
        idea: "Churn-rescue widget that intercepts Stripe cancellation clicks with a dynamic pause, annual discount, or usage-tier downgrade based on actual feature usage — charge 15% of saved MRR.",
        stack: "Next.js, Stripe Webhooks, Postgres, PostHog",
      },
      {
        field: "Onboarding",
        idea: "Interactive setup concierge for B2B SaaS: reads your API docs and generates a live sandbox workspace pre-filled with a prospect's real domain data before the sales call ends.",
        stack: "Next.js, Playwright, OpenRouter, Supabase",
      },
      {
        field: "Billing",
        idea: "Failed-payment recovery over WhatsApp and SMS for SMB SaaS in emerging markets, replacing ignored dunning emails with one-tap UPI/Stripe retry links and a cut of recovered revenue.",
        stack: "Node.js, Twilio, Stripe, Redis",
      },
      {
        field: "Support Ops",
        idea: "Turns repeated Intercom tickets into approved product changelogs and automatically replies to every waiting customer the second the linked Linear issue ships.",
        stack: "Next.js, Intercom API, Linear API, Postgres",
      },
      {
        field: "Sales Enablement",
        idea: "Auto-builds tailored security questionnaire answers from your SOC 2 PDF, architecture doc, and past Excel sheets so founders close enterprise deals in 10 minutes instead of two weeks.",
        stack: "Next.js, pgvector, OpenRouter, SheetJS",
      },
      {
        field: "Pricing",
        idea: "Monitors competitors' pricing pages, feature gates, and changelog updates weekly, alerting B2B SaaS teams with exact revenue impact estimates before renewals hit.",
        stack: "Playwright, Trigger.dev, Postgres, Resend",
      },
      {
        field: "Client Portals",
        idea: "White-label renewal room for B2B account managers combining usage wins, ROI math, stakeholder sign-off, and DocuSign renewal contracts on a single shareable URL.",
        stack: "Next.js, Supabase, DocuSign API, Stripe",
      },
      {
        field: "Compliance",
        idea: "Continuous GDPR/DPDP deletion runner that fans out a single user deletion request across Stripe, HubSpot, PostHog, and Postgres and emails a signed audit receipt.",
        stack: "TypeScript, Inngest, Postgres, Resend",
      },
      {
        field: "Expansion",
        idea: "Detects multi-seat expansion moments inside PLG apps when 3+ teammates sign up with the same company domain and routes a pre-drafted annual bundle offer straight to the buyer.",
        stack: "Node.js, Clearbit, Slack API, Stripe",
      },
      {
        field: "Procurement",
        idea: "Shared SaaS spend audit for 20–200 person startups that parses corporate card statements to flag zombie seats, overlapping tools, and upcoming auto-renewal traps 30 days early.",
        stack: "Next.js, Plaid, Postgres, OpenRouter",
      },
    ],
  },
  {
    domain: "EdTech",
    domainSlug: "edtech",
    ideas: [
      {
        field: "Exam Prep",
        idea: "Upload any textbook PDF or coaching handout and turn it into a Duolingo-style gamified drill app with streaks and instant explanations — sell seat licenses to exam-prep centers.",
        stack: "Next.js, Supabase, pdf.js, OpenRouter",
      },
      {
        field: "Cohort Courses",
        idea: "Auto-grades recorded student presentations and coding walkthroughs against a rubric with timestamped coaching clips so instructors scale cohorts 5x without hiring extra TAs.",
        stack: "Next.js, FFmpeg, Whisper, Postgres",
      },
      {
        field: "Vocational Prep",
        idea: "Voice-simulated certification interviews for electricians, HVAC techs, and nurses that score safety protocol accuracy and generate pass-readiness certificates for trade schools.",
        stack: "Next.js, WebRTC, Deepgram, Supabase",
      },
      {
        field: "Placement Ops",
        idea: "Campus placement readiness engine that benchmarks final-year students on live mock interviews, flags skill gaps per recruiter JD, and sells outcome analytics to colleges.",
        stack: "React, Node.js, Postgres, LiveKit",
      },
      {
        field: "K-12 Admin",
        idea: "Turns a teacher's rough voice memo after class into differentiated worksheets, parent WhatsApp summaries in local languages, and instant quiz links.",
        stack: "Next.js PWA, Whisper, Twilio, Supabase",
      },
      {
        field: "Corporate L&D",
        idea: "Converts messy internal Notion SOPs and Loom recordings into 3-minute interactive compliance drills with automatic Slack reminders and completion proof for managers.",
        stack: "Next.js, Slack API, OpenRouter, Postgres",
      },
      {
        field: "Tutoring SaaS",
        idea: "Booking, homework feedback, and auto-invoicing workspace for independent math and SAT tutors that doubles retention by texting parents weekly mastery snapshots.",
        stack: "Next.js, Stripe, Twilio, Supabase",
      },
      {
        field: "Language Sales",
        idea: "Roleplay trainer for call-center and sales reps practicing English objections with live accent clarity and pacing feedback — billed per active team seat.",
        stack: "Next.js, ElevenLabs, Deepgram, Postgres",
      },
      {
        field: "Admissions",
        idea: "Essay and portfolio review workbench for study-abroad counselors that preserves a student's real voice, tracks revision history, and cuts per-application review time by 70%.",
        stack: "Next.js, TipTap, OpenRouter, Postgres",
      },
      {
        field: "Lab Grading",
        idea: "Phone-scan grader for handwritten STEM exams that reads step-by-step math work, awards partial credit from the professor's rubric, and flags ambiguous scripts for quick review.",
        stack: "Next.js, Vision LLM, Postgres, S3",
      },
    ],
  },
  {
    domain: "Local Ops",
    domainSlug: "local-ops",
    ideas: [
      {
        field: "Field Service",
        idea: "One-photo quote generator for plumbers and HVAC techs: snap the broken part, pull live supplier pricing, and text a clean invoice with a deposit link before leaving the driveway.",
        stack: "Next.js PWA, Stripe, Twilio, Vision LLM",
      },
      {
        field: "Dental Ops",
        idea: "Automated WhatsApp confirmation and deposit collector for dental clinics that fills last-minute cancellations from a smart waitlist and cuts no-shows in half.",
        stack: "Next.js, WhatsApp API, Stripe, Postgres",
      },
      {
        field: "Auto Repair",
        idea: "Mechanics record a 15-second walk-around video of worn brakes or leaks; customers get a captioned trust report with one-tap approve-and-pay line items right on their phone.",
        stack: "Next.js PWA, Mux, Stripe, Twilio",
      },
      {
        field: "Restaurant Ops",
        idea: "Audits DoorDash, Uber Eats, and Swiggy payout reports automatically to catch wrong commissions, phantom refunds, and tax errors, recovering cash for a 20% contingency fee.",
        stack: "Next.js, Python, Postgres, Stripe",
      },
      {
        field: "Salon Booking",
        idea: "Instagram DM-to-booking agent for salons and tattoo artists that answers price questions from photos, collects non-refundable deposits, and blocks calendar slots automatically.",
        stack: "Node.js, Meta API, Stripe, Cal.com",
      },
      {
        field: "Property Ops",
        idea: "Tenant maintenance triage over WhatsApp: collects a photo of the leak, checks lease responsibility, dispatches the cheapest approved local vendor, and logs invoice approval.",
        stack: "Next.js, WhatsApp API, Vision LLM, Supabase",
      },
      {
        field: "Laundry Ops",
        idea: "Route optimization and QR bag-tracking software for neighborhood dry cleaners offering pickup/delivery — sends live ETA texts and automatic recurring weekly billing.",
        stack: "Next.js PWA, Mapbox, Stripe, Postgres",
      },
      {
        field: "Coaching Centers",
        idea: "Fee-collection and attendance OS for local tuition centers that sends instant parent arrival alerts and automated UPI payment links with zero awkward chasing.",
        stack: "React, Node.js, Razorpay, WhatsApp API",
      },
      {
        field: "Catering Ops",
        idea: "Instant event-quote builder for local caterers: turns a guest count and menu pick into a branded proposal, ingredient prep sheet, and split deposit schedule in 60 seconds.",
        stack: "Next.js, PDFKit, Stripe, Supabase",
      },
      {
        field: "Logistics",
        idea: "Digital proof-of-delivery and COD reconciliation app for small regional distributors replacing paper manifests with timestamped photo sign-offs and instant ledger sync.",
        stack: "React Native, Supabase, S3, Stripe",
      },
    ],
  },
  {
    domain: "Creator Economy",
    domainSlug: "creator-economy",
    ideas: [
      {
        field: "UGC Marketplace",
        idea: "Performance-based marketplace pairing micro-SaaS founders with short-form video editors who get paid strictly per verified trial signup via tracked links and auto-payouts.",
        stack: "Next.js, Stripe Connect, Postgres, PostHog",
      },
      {
        field: "Sponsorship Ops",
        idea: "Sponsor CRM and invoice engine for newsletters and YouTubers that monitors competitor sponsor buys, suggests fair CPM rates, and auto-delivers post-campaign proof PDFs.",
        stack: "Next.js, Stripe, Postgres, Resend",
      },
      {
        field: "Course Upsells",
        idea: "Turns a creator's back catalog of YouTube videos into a searchable, member-only Q&A hub and downloadable playbooks priced as a monthly recurring subscription.",
        stack: "Next.js, YouTube API, pgvector, Stripe",
      },
      {
        field: "Repurposing",
        idea: "Automated clipping desk for podcasters that spots the sharpest contrarian moments, adds brand-matched captions, posts draft approvals to Slack, and tracks retention lift per clip.",
        stack: "Next.js, FFmpeg, Whisper, S3",
      },
      {
        field: "Affiliate Deals",
        idea: "One-link storefront and commission tracker for tech reviewers that swaps dead affiliate links automatically to in-stock merchants with higher payout rates.",
        stack: "Cloudflare Workers, Postgres, Stripe, Next.js",
      },
      {
        field: "Fan Events",
        idea: "Drop-in ticketing, waitlists, and SMS reminders for creators running pop-up workshops and meetups — captures owned fan emails and phone numbers with zero platform tax.",
        stack: "Next.js, Stripe Connect, Twilio, Supabase",
      },
      {
        field: "Localization",
        idea: "One-click multi-language dubbing and thumbnail adaptation pipeline for mid-size YouTubers wanting to launch Spanish and Hindi revenue channels with revenue-share pricing.",
        stack: "Next.js, ElevenLabs, FFmpeg, Stripe",
      },
      {
        field: "Brand Contracts",
        idea: "Plain-English contract checker and usage-rights calculator for influencers that flags perpetual ad-licensing traps and drafts counter-offers in 30 seconds before signing.",
        stack: "Next.js, OpenRouter, PDF.js, Stripe",
      },
      {
        field: "Media Kits",
        idea: "Live media kit builder synced to YouTube, Instagram, and Beehiiv analytics that updates audience numbers automatically and lets sponsors book open calendar slots directly.",
        stack: "Next.js, OAuth, Cal.com, Stripe",
      },
      {
        field: "Digital Drops",
        idea: "License-protected storefront for Notion, Figma, and Framer template creators featuring built-in piracy watermarking, team-seat upgrades, and affiliate payouts.",
        stack: "Next.js, Stripe Connect, Cloudflare R2, Postgres",
      },
    ],
  },
  {
    domain: "DevTools",
    domainSlug: "devtools",
    ideas: [
      {
        field: "Visual QA",
        idea: "GitHub PR bot that runs Playwright flows on every preview deploy, posts a 10-second annotated clip of only the broken path, and offers a one-click fix PR.",
        stack: "Next.js, Playwright, FFmpeg, GitHub App",
      },
      {
        field: "Bug Reports",
        idea: "One-click customer bug recorder that bundles screen video, network payloads, console logs, and exact React component state directly into a reproducible Linear issue.",
        stack: "TypeScript, rrweb, Linear API, Postgres",
      },
      {
        field: "Docs Sync",
        idea: "Watches merged API PRs and opens draft updates for OpenAPI specs, mintlify docs, and code snippets with runnable curl checks before customers hit breaking changes.",
        stack: "Node.js, GitHub Actions, OpenRouter, Next.js",
      },
      {
        field: "Migrations",
        idea: "Dry-run database migration guard that clones schema stats onto a throwaway Postgres branch, flags table locks and slow queries visually on the PR, and estimates downtime.",
        stack: "Go, Postgres, GitHub App, Next.js",
      },
      {
        field: "Design Handoff",
        idea: "Side-by-side visual diff bot comparing Figma frames directly against live staging URLs, highlighting spacing/font mismatches and opening targeted Tailwind fix PRs.",
        stack: "Next.js, Figma API, Playwright, S3",
      },
      {
        field: "Demo Sandboxes",
        idea: "Spins up isolated, auto-expiring live product sandboxes with realistic seeded data for every prospect link so dev-tool sales engineers never run broken local demos.",
        stack: "Docker, Fly.io, Next.js, Postgres",
      },
      {
        field: "Feature Rollouts",
        idea: "Visual release-flag control plane linked straight to Sentry error spikes that auto-rolls back a bad canary deploy in seconds and posts the exact offending commit to Slack.",
        stack: "Next.js, Redis, Sentry API, Slack API",
      },
      {
        field: "Webhook Debug",
        idea: "Hosted webhook replay and diff inbox for teams integrating Stripe, Shopify, and Twilio — visually replays failed payloads against localhost and auto-alerts on schema drift.",
        stack: "Go, ClickHouse, Next.js, WebSockets",
      },
      {
        field: "Changelog Engine",
        idea: "Turns merged PR tags and customer requests into crisp branded release pages, in-app banners, and customer-facing emails automatically every Friday.",
        stack: "Next.js, GitHub API, Resend, Supabase",
      },
      {
        field: "Mobile Builds",
        idea: "Instant shareable QR-code review links for every React Native PR running in a browser emulator so designers and PMs test builds without installing TestFlight.",
        stack: "Next.js, Docker, GitHub Actions, S3",
      },
    ],
  },
  {
    domain: "Fitness",
    domainSlug: "fitness",
    ideas: [
      {
        field: "Gym Retention",
        idea: "Detects silent churn inside boutique gyms when a member skips 10+ days and auto-sends a personalized trainer check-in plus a free guest pass on WhatsApp to bring them back.",
        stack: "Next.js, Twilio, Stripe, Postgres",
      },
      {
        field: "Coach Billing",
        idea: "All-in-one check-in, macro target, and auto-renewing Stripe coaching portal for online personal trainers replacing messy WhatsApp chats and Google Sheets with a $49/mo workspace.",
        stack: "Next.js, Stripe, Supabase, Resend",
      },
      {
        field: "Studio Pricing",
        idea: "Dynamic off-peak slot pricing for Pilates, yoga, and pickleball studios that fills empty 2 PM courts automatically via SMS alerts to nearby waitlisted members.",
        stack: "Next.js, Twilio, Stripe, Postgres",
      },
      {
        field: "Form Reviews",
        idea: "Async video coaching tool for powerlifting and CrossFit coaches: athletes drop 15-second lift clips and coaches scrub frame-by-frame with voiceover marks to charge higher tiers.",
        stack: "Next.js PWA, FFmpeg, Mux, Stripe",
      },
      {
        field: "PT Clinics",
        idea: "Home-exercise adherence platform for physical therapy clinics showing insurers and patients clean recovery-milestone streaks so clinics stop losing patients after session 3.",
        stack: "Next.js, Supabase, Twilio, Mux",
      },
      {
        field: "Corporate Wellness",
        idea: "Replaces unused gym stipends with outcome-based step and class challenges tied directly to HR perks and real local studio passes billed per active employee.",
        stack: "Next.js, Stripe Connect, Apple Health, Postgres",
      },
      {
        field: "Race Ops",
        idea: "Sponsorship, bib pickup, and instant photo-delivery storefront for local 5K, cycling, and Hyrox event organizers — earns a transaction fee on registration and race-day photos.",
        stack: "Next.js, Stripe Connect, S3, Twilio",
      },
      {
        field: "Meal Prep Ops",
        idea: "Subscription ordering and kitchen macro-batching software for local fitness meal-prep kitchens: auto-computes exact chicken/rice weights and delivery routes every Sunday night.",
        stack: "Next.js, Stripe, Mapbox, Postgres",
      },
      {
        field: "Trainer Leads",
        idea: "Instant landing page and trial-pack checkout generator for independent gyms that plugs straight into Meta lead ads and auto-books intro sessions in 30 seconds.",
        stack: "Next.js, Meta API, Cal.com, Stripe",
      },
      {
        field: "Box Operations",
        idea: "WOD programming, leaderboard TV display, and retail supplement POS unified for CrossFit boxes — increases average member spend with one-tap protein shake tabs.",
        stack: "React, Node.js, Stripe Terminal, Postgres",
      },
    ],
  },
];

export interface SeedDomainData {
  domain: string;
  domainSlug: string;
  ideas: IdeaCard[];
}

export const SEED_DOMAINS: SeedDomainData[] = RAW_SEEDS.map((group) => ({
  domain: group.domain,
  domainSlug: group.domainSlug,
  ideas: group.ideas.map((item) => ({
    id: createIdeaId(group.domainSlug, item.idea),
    ...item,
  })),
}));

const SEED_BY_SLUG = new Map(
  SEED_DOMAINS.map((entry) => [entry.domainSlug, entry])
);

export function getSeedDomain(domainSlug: string): SeedDomainData | null {
  return SEED_BY_SLUG.get(domainSlug) ?? null;
}
