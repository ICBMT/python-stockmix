"use client";

import { Radar } from "lucide-react";
import { campaignColor, cn } from "@/lib/client";

export type PickerCampaign = {
  id: number;
  name: string;
  status?: string;
  /** Small number shown on the chip (e.g. drafts waiting). */
  count?: number;
  hunting?: boolean;
};

/** Parses a "1,4" query value into ids. */
export const idsFromParam = (v: string | null | undefined) =>
  (v ?? "")
    .split(",")
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n > 0);

export function CampaignDot({ id, className }: { id: number; className?: string }) {
  return <i className={cn("inline-block h-2 w-2 shrink-0 rounded-full", className)} style={{ background: campaignColor(id) }} />;
}

/**
 * Multi-select campaign filter. Nothing selected = every campaign.
 * Click a chip to add / remove a campaign; "All campaigns" clears the selection.
 */
export function CampaignPicker({
  campaigns,
  value,
  onChange,
  allLabel = "All campaigns",
  className,
}: {
  campaigns: PickerCampaign[];
  value: number[];
  onChange: (ids: number[]) => void;
  allLabel?: string;
  className?: string;
}) {
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} role="group" aria-label="Filter by campaign">
      <button type="button" onClick={() => onChange([])} data-active={value.length === 0} className={cn("chip cursor-pointer transition", value.length === 0 ? "chip-lime" : "hover:border-white/30")}>
        {allLabel}
      </button>
      {campaigns.map((c) => {
        const on = value.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => toggle(c.id)}
            aria-pressed={on}
            title={c.status ? `${c.name} · ${c.status}` : c.name}
            className={cn("chip max-w-[240px] cursor-pointer transition", !on && "hover:border-white/30", c.status && c.status !== "active" && !on && "opacity-70")}
            style={on ? { borderColor: campaignColor(c.id), background: `${campaignColor(c.id)}1f`, color: "#fff" } : undefined}
          >
            <CampaignDot id={c.id} />
            <span className="truncate">{c.name}</span>
            {c.hunting && <Radar className="h-3 w-3 shrink-0 animate-pulse text-lime" />}
            {typeof c.count === "number" && <span className="rounded-full bg-white/10 px-1.5 text-[10px] tabular-nums">{c.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
