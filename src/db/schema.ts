import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export type SampleProduct = {
  title: string;
  handle: string;
  image: string | null;
  price: string | null;
  available: boolean;
};

/** Optional signal gathered for Shopify storefronts when a campaign enables the stock analyzer. */
export type StockSignal = {
  isShopify: boolean;
  total: number;
  soldOut: number;
  available: number;
  soldOutPct: number;
  isMixed: boolean;
  samples: SampleProduct[];
};

export type LeadSignals = { stock?: StockSignal };

/** The playbook the agent derives from a campaign brief (editable by the user). */
export type Strategy = {
  summary: string;
  idealCustomer: string;
  searchQueries: string[];
  keywords: string[];
  redFlags: string[];
  emailAngle: string;
  subjectIdeas: string[];
  followUpAngle: string;
  seedDomains: string[];
  generatedBy: string;
  generatedAt: string;
};

export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull().default("draft"), // draft | active | paused
  /** WHO / WHAT to hunt for. */
  target: text("target").notNull(),
  /** WHAT is being marketed or promoted. */
  offer: text("offer").notNull(),
  /** HOW to market it: angle, tone, call to action. */
  approach: text("approach").notNull().default(""),
  ctaUrl: text("cta_url").notNull().default(""),
  tone: text("tone").notNull().default("warm, concise, human — no hype, no buzzwords"),
  regions: text("regions").notNull().default(""),
  analyzers: jsonb("analyzers").$type<string[]>().notNull().default([]),
  strategy: jsonb("strategy").$type<Strategy | null>(),
  seedDomains: jsonb("seed_domains").$type<string[]>().notNull().default([]),
  /** Minimum AI fit score (0-100) for a lead to become outreach-ready. */
  minFit: integer("min_fit").notNull().default(60),
  /** Days to wait before an automatic follow-up (0 = never follow up). */
  followUpDays: integer("follow_up_days").notNull().default(4),
  maxFollowUps: integer("max_follow_ups").notNull().default(1),
  /** Max emails the autopilot may send for this campaign per day (0 = no per-campaign limit, only the global cap applies). */
  dailyCap: integer("daily_cap").notNull().default(0),
  /** When true the autopilot only writes drafts for this campaign, even if it is set to send automatically. */
  reviewFirst: boolean("review_first").notNull().default(false),
  cursor: jsonb("cursor").$type<Record<string, number>>().notNull().default({}),
  lastHuntAt: timestamp("last_hunt_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leads = pgTable(
  "leads",
  {
    id: serial("id").primaryKey(),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    name: text("name"),
    url: text("url").notNull(),
    description: text("description"),
    category: text("category"),
    summary: text("summary"),
    source: text("source").notNull().default("manual"),
    status: text("status").notNull().default("pending"), // pending | scanned | unreachable | error
    error: text("error"),
    fit: integer("fit").notNull().default(0),
    fitReason: text("fit_reason"),
    hooks: jsonb("hooks").$type<string[]>().notNull().default([]),
    qualified: boolean("qualified").notNull().default(false),
    leadScore: integer("lead_score").notNull().default(0),
    emails: jsonb("emails").$type<string[]>().notNull().default([]),
    phones: jsonb("phones").$type<string[]>().notNull().default([]),
    socials: jsonb("socials").$type<Record<string, string>>().notNull().default({}),
    signals: jsonb("signals").$type<LeadSignals>().notNull().default({}),
    pipeline: text("pipeline").notNull().default("new"), // new | shortlisted | contacted | replied | won | archived
    notes: text("notes"),
    lastScannedAt: timestamp("last_scanned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("leads_campaign_domain_idx").on(t.campaignId, t.domain),
    index("leads_score_idx").on(t.leadScore),
    index("leads_qualified_idx").on(t.qualified),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    step: integer("step").notNull().default(1), // 1 = first email, 2+ = follow-ups
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("draft"), // draft | sent | failed
    author: text("author").notNull().default("template"), // template | gemini model name
    auto: boolean("auto").notNull().default(false),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("messages_lead_idx").on(t.leadId), index("messages_status_idx").on(t.status), index("messages_campaign_idx").on(t.campaignId)],
);

export const suppression = pgTable("suppression", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
});

export const apiKeys = pgTable("api_keys", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  key: text("key").notNull().unique(),
  masked: text("masked").notNull(),
  status: text("status").notNull().default("active"), // active | cooldown | invalid
  cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
  lastError: text("last_error"),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  uses: integer("uses").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobs = pgTable("jobs", {
  id: serial("id").primaryKey(),
  campaignId: integer("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  mode: text("mode").notNull(), // urls | discover
  label: text("label").notNull().default(""),
  status: text("status").notNull().default("running"), // running | stopping | done | stopped | failed
  params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
  total: integer("total").notNull().default(0),
  processed: integer("processed").notNull().default(0),
  found: integer("found").notNull().default(0),
  log: jsonb("log").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

/** Domains already looked at and rejected for a campaign, so discovery never re-scans them. */
export const seenDomains = pgTable(
  "seen_domains",
  {
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    reason: text("reason").notNull().default("rejected"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.domain] })],
);

/** Agent activity timeline shown on the dashboard and campaign pages. */
export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    campaignId: integer("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("info"), // info | hunt | send | draft | warn
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_created_idx").on(t.createdAt)],
);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
