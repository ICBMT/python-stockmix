# StockMix Agent

An autonomous AI marketing agent. You brief it with **who to reach**, **what you promote** and **how to pitch it**; it then:

1. builds a playbook (search queries, match keywords, red flags, email angle) with Gemini,
2. hunts the open web for matching businesses (free Bing / DuckDuckGo search, optional Google CSE, AI suggestions as a fallback),
3. reads each site, scores its fit against your brief (0–100) and extracts public contact details,
4. writes a personal email with Gemini (key pool with automatic rotation / cooldown) and sends it through Brevo,
5. follows up on silent leads, and keeps looping on autopilot across every active campaign.

The original mixed-stock Shopify hunt is a built-in preset (it enables the optional **Shopify stock analyzer**).

## Running several campaigns at once

- **Parallel hunting** – every cycle the autopilot hunts up to 3 active campaigns at the same time (the rest take turns) and splits the scan budget between them. A global limiter keeps the total number of simultaneous site scans bounded.
- **Fair sending** – email slots are dealt out one lead per campaign in turn, so a campaign with a big backlog can't starve the others. Each campaign can have its own *emails per day* limit and a *review first* switch (drafts only) while other campaigns send automatically.
- **No double-pitching** – the same address or business is never contacted twice, even if it appears in two campaigns. Only one hunt can run per campaign at a time.
- **Per-campaign discovery backlog** – a campaign pauses discovery when it already has plenty of leads waiting.
- **Campaign filters everywhere** – Outreach (multi-select campaign chips with per-campaign counts + search), Leads, and the Overview (scoped KPIs, chart, pipeline, feed and a side-by-side campaign comparison). Filters are kept in the URL (`?campaign=1,3`).
- **Campaign management** – pause / resume one or all campaigns, duplicate a campaign, see every running hunt in the sidebar.

## Why sending could stop with two campaigns (fixed)

Running a second campaign next to the first used to silence the emails of *both* while hunting carried on. Causes and fixes:

- **Hunting starved the email writer of Gemini quota.** Two parallel hunts score many pages and used up the free-tier quota; every key went into cooldown and the email writer (which needs Gemini) failed for everyone. Page scoring is now low priority and only uses the *lite* models (their own quota buckets), rate limits are tracked **per key and per model**, and email writing keeps the regular models.
- **One bad answer aborted the whole round.** A single odd Gemini reply used to be treated like "Gemini is down" and stopped sending for all campaigns. Now only real outages pause sending (with an automatic retry and a visible reason); a bad answer only skips that one lead.
- **Dead leads clogged the queue.** Leads whose addresses were all already contacted (e.g. the same business found by two campaigns), suppressed or malformed never left the top of the queue, blocking every lead behind them. The queue now only contains leads that can really be emailed.
- **Sending waited for hunting.** Emails only went out before/after a (long) hunt, with one budget shared by all campaigns. Sending now runs on its own timer and every campaign has its own budget per cycle.
- **Hang protection.** Hunts have a hard deadline, stale hunt records are cleaned up, and every write/send step has a timeout so nothing can freeze the autopilot.
- The autopilot panel shows what each loop is doing and **why** emailing is paused, if it is.

## Running

```
npm install
npx drizzle-kit push      # create / update tables
npm run build && npm start
```

On first visit you create the admin password (stored hashed in the database).

## Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `ADMIN_PASSWORD` | Optional. If set, it is the login password and first-run setup is skipped |
| `GEMINI_API_KEY` | Optional fallback Gemini key — new `AQ.…` auth keys and legacy `AIza…` keys both work (keys added in Settings → AI writing are used first) |
| `GOOGLE_CSE_API_KEY`, `GOOGLE_CSE_CX` | Optional Google Custom Search for discovery |

Brevo and Gemini keys are normally entered in **Settings** and stored in the database.

## Safety

Every send is checked against the do-not-contact list, de-duplicated per recipient, capped per day and carries an opt-out line. Autopilot defaults to "review drafts first"; fully automatic sending needs an explicit confirmation. Only contact people you are legally allowed to contact.
