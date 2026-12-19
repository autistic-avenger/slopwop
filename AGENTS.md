# AGENTS.md — slopwop

## Product Overview

**slopwop** is a **Tinder-style app for AI-generated project and product ideas**. Users choose a domain, swipe through AI-generated idea cards, save favorites to an inbox, and open a dedicated AI chat on any saved idea to plan how to build it, choose a tech stack, and iterate on it.

### Core Loop

1. **Select a domain** (e.g., SaaS, DevTools, AI Agents, HealthTech, Fintech, Consumer Mobile, Open Source).
2. **Swipe ideas** generated for the active domain:
   - **Right swipe (Like / Save):** Adds the idea to the **Inbox**.
   - **Left swipe (Pass / Dismiss):** Removes the idea from the active deck (and avoids regenerating near-duplicates).
3. **Switch domains** at any time to load or generate a fresh deck for the new domain.
4. **Open the Inbox** to browse, filter, or manage saved ideas.
5. **Chat with AI per idea** to explore implementation plans, tech stacks, MVP scope, trade-offs, and iterate on the idea itself.

---

## Tech Stack (Current Repo)

- **Framework:** Next.js 16 (App Router) with React 19
- **Language:** TypeScript 5
- **Styling:** Tailwind CSS 4 (`@tailwindcss/turbopack`)
- **Linting:** ESLint 10 (`eslint-config-next`)
- **Scripts:** `dev` (`next dev`), `build` (`next build`), `start` (`next start`), `lint` (`eslint`)

---

## Core Features

### 1. Domain Selection & Switching
- Allow users to select one active domain (and optionally add custom domains).
- Provide a quick domain switcher in the main header or sidebar.
- Switching domains immediately updates the swipe deck without losing saved ideas in the Inbox.
- Preserve previously swiped/dismissed state per domain.

### 2. Swipe Deck
- Present one primary idea card at a time with a subtle preview of the next card underneath.
- Each idea card should include:
  - **Title** (concise and memorable)
  - **One-line pitch**
  - **Problem it solves**
  - **Target audience**
  - **Tags / Domain badge**
  - *(Optional)* Rough complexity indicator (e.g., Weekend / MVP / Ambitious)
- Support **drag/swipe gestures** (touch and mouse) as well as **button controls** and **keyboard shortcuts** (`←` pass, `→` save, `Enter` or `Space` to expand details).
- Prefetch additional ideas in the background when the deck runs low so swiping feels instantaneous.
- Avoid repeating dismissed or already-saved ideas in the same domain.

### 3. Saved Ideas Inbox
- Display all right-swiped ideas in a clean list or split-view layout.
- Show domain tag, saved date, and last chat activity (or message count).
- Allow users to filter by domain, revisit any idea's full details, or remove/archive an idea.
- Selecting an idea opens its **Idea Chat Workspace**.

### 4. Idea Chat & Iteration Workspace
- Maintain a **persistent, per-idea chat history** scoped to that specific idea's context (title, pitch, problem, audience, domain, and prior refinements).
- Support natural Q&A focused on turning the idea into reality:
  - *"How would you plan to build this?"*
  - *"What tech stack should I use and why?"*
  - *"Define a 1-week MVP scope."*
  - *"What are the biggest technical or market risks?"*
  - *"Pivot/iterate this idea for [new constraint or audience]."*
- Include clickable **starter prompt chips** when a thread is empty.
- Stream AI responses for responsiveness and render Markdown (headings, lists, code blocks) cleanly.
- *(Nice to have)* Allow applying an iteration from the chat to update the idea card summary or version it (e.g., "Update idea from this plan").

---

## Suggested Data Model

Keep entities minimal and strongly typed:

- **`Domain`**: `id`, `name`, `description`, `isCustom`, `createdAt`
- **`Idea`**: `id`, `domainId`, `title`, `pitch`, `problem`, `targetAudience`, `tags[]`, `complexity`, `status` (`pending` | `liked` | `dismissed` | `archived`), `createdAt`, `updatedAt`
- **`Message`**: `id`, `ideaId`, `role` (`user` | `assistant` | `system`), `content`, `createdAt`

---

## AI Integration Guidelines

- **Server-side API routes:** Keep LLM calls in Next.js Route Handlers (e.g., `app/api/...`) so API keys are never exposed to the client.
- **Idea Generation:** Request structured JSON matching the `Idea` schema. Validate outputs before adding them to the deck, and pass recent titles/summaries as negative context to avoid duplicates.
- **Idea Chat:** Inject the active idea's details and domain as system context on every request so answers stay grounded and specific.
- **Resilience & Keys:**
  - Read API keys from environment variables only (never hardcode or commit secrets).
  - Keep the AI provider behind a small service/adapter interface so models can be swapped easily.
  - Provide graceful loading states, error handling, and retry actions for failed generations or chats.
  - Include a clear `.env.example` and (optionally) a mock/local fallback mode so the UI can be tested without a live API key.

---

## UX & Design Principles

- **Fast and tactile:** Swipe interactions should feel smooth with clear visual feedback (tilt + like/pass indicators).
- **Accessible:** Every gesture must have a clickable button and keyboard equivalent.
- **Responsive:** Works cleanly on both desktop and mobile viewports.
- **Focused layout:** Keep navigation simple — typically two primary views: **Discover (Swipe Deck)** and **Inbox (Saved Ideas + Chat)**.

---

## Engineering & Agent Rules

- Inspect existing project files and conventions before introducing new libraries or refactoring.
- Keep components modular: separate **domain/deck state**, **inbox/chat UI**, and **AI service calls**.
- Persist user data (swiped ideas, dismissed history, domains, chat threads) so refreshing the app does not lose state.
- When making changes, verify the app passes `lint` and `build`, and test the core loop end-to-end: select domain → swipe left/right → switch domain → open saved idea in inbox → chat and iterate.
- Before adding heavy dependencies, authentication, or database infrastructure beyond what the project already uses, confirm with the user.

---

## Open Decisions (Confirm Before Building)

- **Persistence:** Local storage vs. SQLite vs. hosted database.
- **LLM Provider:** OpenAI, Anthropic, Gemini, or local model (e.g., Ollama).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->
