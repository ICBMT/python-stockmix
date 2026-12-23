export type Preset = {
  id: string;
  label: string;
  blurb: string;
  name: string;
  target: string;
  offer: string;
  approach: string;
  analyzers: string[];
  regions?: string;
};

/** One-click starting points. Every field stays editable — they're just examples of a good brief. */
export const PRESETS: Preset[] = [
  {
    id: "mixed-stock",
    label: "Mixed-stock Shopify stores",
    blurb: "The original StockMix hunt: stores with sold-out items sitting among in-stock ones.",
    name: "Mixed-stock Shopify stores",
    target:
      "Independent Shopify stores in thrift, vintage, resale, collectibles, sustainable and streetwear niches that have several sold-out products mixed in with in-stock products.",
    offer:
      "Stockly: Push Down Sold Out — a Shopify app that automatically pushes out-of-stock products to the end of collections so shoppers see what they can actually buy first. Works in the background with no theme edits.",
    approach:
      "Open with one concrete observation about their catalog (the sold-out ratio or a specific sold-out product). Explain in one sentence how the app fixes it. Soft call to action to look at the app listing.",
    analyzers: ["shopify_stock"],
  },
  {
    id: "web-design-local",
    label: "Local businesses needing a better website",
    blurb: "Find small local businesses with dated sites and pitch a redesign.",
    name: "Local business website redesign",
    target: "Small local service businesses (restaurants, salons, dentists, trades, gyms) with an outdated, slow or non-mobile-friendly website and a public contact email.",
    offer: "A fast, modern, mobile-first website redesign with online booking, delivered in 2 weeks at a fixed price.",
    approach: "Mention one specific weakness you noticed on their current site, offer a free 10-minute video review as the call to action. Friendly and local, never pushy.",
    analyzers: [],
  },
  {
    id: "saas-agencies",
    label: "Agencies for a B2B SaaS",
    blurb: "Reach small marketing agencies and pitch your tool or white-label service.",
    name: "Agency partnerships",
    target: "Small digital marketing and SEO agencies (2-30 people) that manage client websites and reporting.",
    offer: "A white-label client reporting dashboard that saves agencies hours every month.",
    approach: "Peer-to-peer tone. Lead with the reporting pain agencies have, offer a free 14-day trial or a 15-minute demo.",
    analyzers: [],
  },
  {
    id: "blank",
    label: "Start from scratch",
    blurb: "Describe any audience and any offer — the agent works out the rest.",
    name: "",
    target: "",
    offer: "",
    approach: "",
    analyzers: [],
  },
];
