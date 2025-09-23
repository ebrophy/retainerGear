import React, { useMemo, useState, useEffect } from "react";

/**
 * FFXIV Retainer Gear Planner — Jobs (1–100)
 * --------------------------------------------------
 * What changed in this pass
 * - Ship the full XIVAPI-derived dataset covering levels 1–100 (all Disciplines).
 * - Keep JSON import/export compatible so you can still maintain a personal pack.
 *
 * Recommender rules
 * - Filters items with `requiredLevel <= selectedLevel` and with the selected job in `jobs[]`.
 * - Scores by itemLevel with simple job-preference tiebreakers (per-job main/substat preferences).
 * - "Practical only" excludes Dungeon/Trial/Raid sources.
 *
 * Notes
 * - The bundled dataset is large; it loads once on start and is cached in Local Storage.
 * - Expand freely: add your favorite dungeon pieces; you can maintain a personal pack and export it.
 */

// -----------------------------
// Types
// -----------------------------

type Slot =
  | "Weapon"
  | "Offhand"
  | "Head"
  | "Body"
  | "Hands"
  | "Legs"
  | "Feet"
  | "Ears"
  | "Neck"
  | "Wrist"
  | "Ring";

interface GearItem {
  id: string; // unique
  name: string;
  jobs: string[]; // explicit job tags (e.g., ["GLA", "PGL"])
  slot: Slot;
  requiredLevel: number; // level requirement
  itemLevel: number; // FFXIV iLvl
  stats?: Partial<{
    STR: number; DEX: number; VIT: number; INT: number; MND: number;
    CRT: number; DET: number; DH: number; SKS: number; SPS: number; TEN: number; PIE: number;
    GP: number; Perception: number; Gathering: number; // gatherers
    Craftsmanship: number; Control: number; CP: number; // crafters
  }>;
  hqStats?: Partial<{
    STR: number; DEX: number; VIT: number; INT: number; MND: number;
    CRT: number; DET: number; DH: number; SKS: number; SPS: number; TEN: number; PIE: number;
    GP: number; Perception: number; Gathering: number; // gatherers
    Craftsmanship: number; Control: number; CP: number; // crafters
  }>;
  canHq?: boolean;
  source: string; // Vendor, Marketboard, Crafted (WVR), Dungeon: …
  notes?: string;
}

interface DataPack {
  items: GearItem[];
}

interface Retainer {
  id: string;
  name: string;
  job: string;
  level: number;
  equipped: Record<DisplaySlot, string>;
  ventureEndsAt?: string | null;
  ventureExp?: number | null;
  slotHq?: Record<DisplaySlot, Partial<Record<HqContext, boolean>>>;
}

// -----------------------------
// Built-in dataset (lazy-loaded from JSON)
// -----------------------------

const DATASET_URL = `${import.meta.env.BASE_URL}retainer_gear_from_api-stats.json`;
const ROSTER_STORAGE_KEY = "ffxiv_retainer_roster";
const ACTIVE_RETAINER_STORAGE_KEY = "ffxiv_retainer_active";
const MAX_RETAINERS = 9;
const VIEW_MODE_STORAGE_KEY = "ffxiv_view_mode";

function generateId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeRetainer(overrides: Partial<Retainer> = {}): Retainer {
  return {
    id: overrides.id ?? generateId("retainer"),
    name: overrides.name ?? "Retainer 1",
    job: overrides.job ?? "MIN",
    level: overrides.level ?? 1,
    equipped: normalizeEquippedMap(overrides.equipped),
    ventureEndsAt: overrides.ventureEndsAt ?? null,
    ventureExp: overrides.ventureExp ?? null,
    slotHq: normalizeSlotHqMap(overrides.slotHq),
  };
}

// -----------------------------
// Job metadata (classes; no roles)
// -----------------------------

// Retainer-eligible classes (DoW/DoM base classes + DoL gatherers)
const JOBS: { code: string; label: string }[] = [
  { code: "GLA", label: "Gladiator (Paladin)" },
  { code: "MRD", label: "Marauder (Warrior)" },
  { code: "PGL", label: "Pugilist (Monk)" },
  { code: "LNC", label: "Lancer (Dragoon)" },
  { code: "ARC", label: "Archer (Bard)" },
  { code: "ROG", label: "Rogue (Ninja)" },
  { code: "CNJ", label: "Conjurer (White Mage)" },
  { code: "THM", label: "Thaumaturge (Black Mage)" },
  { code: "ACN", label: "Arcanist (Summoner/Scholar)" },
  { code: "MIN", label: "Miner" },
  { code: "BTN", label: "Botanist" },
  { code: "FSH", label: "Fisher" },
];

type DisplaySlot =
  | "Weapon"
  | "Offhand"
  | "Head"
  | "Body"
  | "Hands"
  | "Legs"
  | "Feet"
  | "Ears"
  | "Neck"
  | "Wrist"
  | "Ring1"
  | "Ring2";

type HqContext = "equipped" | "recommended" | "upgrade";

type ViewMode = "unified" | "split" | "experimental";

const SLOT_OPTIONS: Slot[] = ["Weapon", "Offhand", "Head", "Body", "Hands", "Legs", "Feet", "Ears", "Neck", "Wrist", "Ring"];

const DISPLAY_SLOTS: DisplaySlot[] = [
  "Weapon",
  "Offhand",
  "Head",
  "Body",
  "Hands",
  "Legs",
  "Feet",
  "Ears",
  "Neck",
  "Wrist",
  "Ring1",
  "Ring2",
];

const DISPLAY_SLOT_LABEL: Record<DisplaySlot, string> = {
  Weapon: "Weapon",
  Offhand: "Offhand",
  Head: "Head",
  Body: "Body",
  Hands: "Hands",
  Legs: "Legs",
  Feet: "Feet",
  Ears: "Earrings",
  Neck: "Necklace",
  Wrist: "Bracelet",
  Ring1: "Ring (Left)",
  Ring2: "Ring (Right)",
};

function canonicalSlot(slot: DisplaySlot | Slot): Slot {
  if (slot === "Ring1" || slot === "Ring2") return "Ring";
  return slot as Slot;
}

function normalizeEquippedMap(input?: Record<string, string> | null): Record<DisplaySlot, string> {
  if (!input) return {} as Record<DisplaySlot, string>;
  const result: Partial<Record<DisplaySlot, string>> = {};
  for (const [rawKey, value] of Object.entries(input)) {
    if (!value) continue;
    if (rawKey === "Ring" || rawKey === "Ring1" || rawKey === "Ring2") {
      if (!result.Ring1) {
        result.Ring1 = String(value);
        continue;
      }
      if (!result.Ring2) {
        result.Ring2 = String(value);
        continue;
      }
      continue;
    }
    if ((DISPLAY_SLOTS as string[]).includes(rawKey)) {
      result[rawKey as DisplaySlot] = String(value);
    }
  }
  return result as Record<DisplaySlot, string>;
}

function normalizeSlotHqMap(
  input?: Record<string, boolean | Record<string, boolean>> | null,
): Record<DisplaySlot, Partial<Record<HqContext, boolean>>> {
  if (!input) return {} as Record<DisplaySlot, Partial<Record<HqContext, boolean>>>;
  const result: Partial<Record<DisplaySlot, Partial<Record<HqContext, boolean>>>> = {};
  const contexts: HqContext[] = ["equipped", "recommended", "upgrade"];

  const assignValue = (slot: DisplaySlot, context: HqContext, value: boolean) => {
    if (!result[slot]) result[slot] = {};
    result[slot]![context] = value;
  };

  for (const [rawKey, value] of Object.entries(input)) {
    const normalizedSlots: DisplaySlot[] = [];
    if (rawKey === "Ring" || rawKey === "Ring1" || rawKey === "Ring2") {
      normalizedSlots.push("Ring1", "Ring2");
    } else if ((DISPLAY_SLOTS as string[]).includes(rawKey)) {
      normalizedSlots.push(rawKey as DisplaySlot);
    }
    if (normalizedSlots.length === 0) continue;

    if (typeof value === "object" && value !== null) {
      for (const context of contexts) {
        if (context in value) {
          normalizedSlots.forEach((slot) => assignValue(slot, context, Boolean((value as any)[context])));
        }
      }
    } else {
      normalizedSlots.forEach((slot) => contexts.forEach((ctx) => assignValue(slot, ctx, Boolean(value))));
    }
  }

  return result as Record<DisplaySlot, Partial<Record<HqContext, boolean>>>;
}

// Per-job stat preferences (very lightweight), used only as tiebreakers
const JOB_PREFS: Record<string, (keyof NonNullable<GearItem["stats"]>)[]> = {
  // Tanks
  GLA: ["VIT", "STR", "TEN", "CRT", "DET"],
  MRD: ["VIT", "STR", "TEN", "CRT", "DET"],
  DRK: ["VIT", "STR", "TEN", "CRT", "DET"],
  GNB: ["VIT", "STR", "TEN", "CRT", "DET"],
  // Healers
  CNJ: ["MND", "PIE", "CRT", "DET"],
  SCH: ["MND", "PIE", "CRT", "DET"],
  AST: ["MND", "PIE", "CRT", "DET"],
  SGE: ["MND", "PIE", "CRT", "DET"],
  // Melee
  PGL: ["STR", "DH", "CRT", "DET", "SKS"],
  LNC: ["STR", "DH", "CRT", "DET", "SKS"],
  ROG: ["DEX", "DH", "CRT", "DET", "SKS"],
  SAM: ["STR", "DH", "CRT", "DET", "SKS"],
  RPR: ["STR", "DH", "CRT", "DET", "SKS"],
  VPR: ["STR", "DH", "CRT", "DET", "SKS"],
  // Ranged
  ARC: ["DEX", "DH", "CRT", "DET", "SKS"],
  MCH: ["DEX", "DH", "CRT", "DET", "SKS"],
  DNC: ["DEX", "DH", "CRT", "DET", "SKS"],
  // Caster
  THM: ["INT", "CRT", "DET", "SPS"],
  ACN: ["INT", "CRT", "DET", "SPS"],
  RDM: ["INT", "CRT", "DET", "SPS"],
  BLU: ["INT", "CRT", "DET", "SPS"],
  // Gatherers/Crafters
  MIN: ["GP", "Perception", "Gathering"],
  BTN: ["GP", "Perception", "Gathering"],
  FSH: ["GP", "Perception", "Gathering"],
  GSM: ["CP", "Control", "Craftsmanship"],
  BSM: ["CP", "Control", "Craftsmanship"],
  ARM: ["CP", "Control", "Craftsmanship"],
  WVR: ["CP", "Control", "Craftsmanship"],
  LTW: ["CP", "Control", "Craftsmanship"],
  CRP: ["CP", "Control", "Craftsmanship"],
  ALC: ["CP", "Control", "Craftsmanship"],
  CUL: ["CP", "Control", "Craftsmanship"],
};

// TODO: capture venture XP rewards to predict post-venture levels and feed that into recommendations.

// -----------------------------
// Helpers
// -----------------------------

// BEFORE
// function isPractical(source: string) {
//   const s = source.toLowerCase();
//   if (s.includes("dungeon") || s.includes("trial") || s.includes("raid")) return false;
//   return true;
// }

// AFTER
function isPractical(source?: string) {
  const s = (source ?? "").toLowerCase();   // guard
  if (!s) return true;                      // treat missing source as practical
  if (s.includes("dungeon") || s.includes("trial") || s.includes("raid")) return false;
  return true;
}

function isCrafted(source?: string) {
  return (source ?? "").toLowerCase().startsWith("crafted");
}

function isDoL(job: string) {
  return job === "MIN" || job === "BTN" || job === "FSH";
}

function isAccessory(slot: Slot) {
  return slot === "Ears" || slot === "Neck" || slot === "Wrist" || slot === "Ring";
}

function usingHqStats(it: GearItem | null | undefined, useHq: boolean) {
  if (!useHq || !it?.hqStats) return false;
  return Object.keys(it.hqStats).length > 0;
}

function activeStats(it: GearItem | null | undefined, useHq: boolean) {
  if (!it) return {} as Record<string, number>;
  const base = (it.stats ?? {}) as Record<string, number>;
  if (!usingHqStats(it, useHq)) return base;
  return (it.hqStats ?? {}) as Record<string, number>;
}

function hasMeaningfulHq(it: GearItem | null | undefined) {
  return Boolean(it?.hqStats && Object.keys(it.hqStats).length > 0);
}

function hasDolMainStat(it: GearItem | null | undefined, useHq: boolean) {
  const s = activeStats(it, useHq);
  // Gathering or Perception > 0 makes it a meaningful DoL accessory
  return (Number(s.Gathering) > 0) || (Number(s.Perception) > 0);
}

// Accessory filter for DoL: hide if it's an accessory and has no Gathering/Perception
function isStatlessDolAccessory(it: GearItem, job: string, assumeHQ: boolean) {
  return isDoL(job) && isAccessory(it.slot) && !hasDolMainStat(it, assumeHQ);
}

function renderDolStats(it: GearItem | null | undefined, job: string, useHq: boolean) {
  if (!it || !["MIN","BTN","FSH"].includes(job)) return null;
  const s = activeStats(it, useHq) as any;
  const bits = ["Gathering","Perception","GP"]
    .filter(k => Number(s[k]) > 0)
    .map(k => `${k}: ${s[k]}`);
  if (bits.length === 0) return null;
  return <div className="text-xs text-slate-500">{bits.join(" • ")}</div>;
}

function renderHqToggle(
  it: GearItem | null | undefined,
  useHq: boolean,
  onToggle?: () => void,
  { compact = false }: { compact?: boolean } = {}
) {
  const hasHq = hasMeaningfulHq(it);
  const isUsingHq = useHq && hasHq;
  const baseClass = compact
    ? "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
    : "inline-flex items-center rounded-xl border px-3 py-1 text-xs font-semibold uppercase tracking-wide";

  const className = `${baseClass} ${hasHq
    ? (isUsingHq
      ? "border-amber-400 bg-amber-100 text-amber-800"
      : "border-slate-300 bg-slate-100 text-slate-600")
    : "border-slate-200 bg-slate-100 text-slate-400"}`;

  const label = hasHq ? (isUsingHq ? "HQ stats" : "NQ stats") : "NQ only";

  const handleClick = () => {
    if (!hasHq || !onToggle) return;
    onToggle();
  };

  const Component = onToggle && hasHq ? "button" : "div";

  return (
    <Component
      type={Component === "button" ? "button" : undefined}
      onClick={Component === "button" ? handleClick : undefined}
      className={`${className} ${Component === "button" ? "cursor-pointer hover:bg-amber-200 transition" : ""}`.trim()}
      title={hasHq ? "Toggle HQ/NQ stats" : "No HQ bonuses"}
    >
      {label}
    </Component>
  );
}

// Weighted DoL score used to decide if an upgrade is *actually* better
function dolScore(it: GearItem | null | undefined, job: string, assumeHQ: boolean) {
  if (!it || !isDoL(job)) return 0;
  const s = activeStats(it, assumeHQ) as any;
  const g  = Number(s.Gathering || 0);
  const p  = Number(s.Perception || 0);
  const gp = Number(s.GP || 0);

  // same weights you used in scoreItemForJob
  const W = (job === "FSH")
    ? { Gathering: 40, Perception: 80, GP: 25 }
    : { Gathering: 80, Perception: 50, GP: 25 };

  return g * W.Gathering + p * W.Perception + gp * W.GP;
}

// Optional: show a small delta under the upgrade item
function renderDolDelta(curr: GearItem | null | undefined, next: GearItem | null | undefined, job: string, useHq: boolean) {
  if (!["MIN","BTN","FSH"].includes(job) || !next) return null;
  const cs = activeStats(curr, useHq) as any;
  const ns = activeStats(next, useHq) as any;
  const g  = (Number(ns.Gathering || 0) - Number(cs.Gathering || 0));
  const p  = (Number(ns.Perception || 0) - Number(cs.Perception || 0));
  const gp = (Number(ns.GP || 0) - Number(cs.GP || 0));

  const bits: string[] = [];
  if (g)  bits.push(`Gathering: ${g > 0 ? "+" : ""}${g}`);
  if (p)  bits.push(`Perception: ${p > 0 ? "+" : ""}${p}`);
  if (gp) bits.push(`GP: ${gp > 0 ? "+" : ""}${gp}`);
  if (bits.length === 0) return null;

  return <div className="text-xs text-emerald-700">{bits.join(" • ")}</div>;
}

function matchesJob(item: GearItem, job: string) {
  return item.jobs.length === 0 || item.jobs.includes(job);
}

function scoreItemForJob(item: GearItem, job: string, assumeHQ: boolean) {
  const stats = activeStats(item, assumeHQ) as any;

  if (isDoL(job)) {
    // Miner/Botanist lean on Gathering > Perception, Fisher flips the priority a bit.
    const weights = (job === "FSH")
      ? { Gathering: 40, Perception: 80, GP: 25 }
      : { Gathering: 80, Perception: 50, GP: 25 };

    const g = Number(stats?.Gathering ?? 0);
    const p = Number(stats?.Perception ?? 0);
    const gp = Number(stats?.GP ?? 0);
    const hasDolStats = g > 0 || p > 0 || gp > 0;

    let score = g * weights.Gathering + p * weights.Perception + gp * weights.GP;

    // prefer statted pieces outright; let statless gear sit far lower in the stack
    if (!hasDolStats) score -= 5000;

    // small ilvl bump so higher level statted gear still sort to the top when tied
    score += item.itemLevel * (hasDolStats ? 15 : 5);

    return score;
  }

  // Combat jobs: mix item level with weighted stats.
  let score = item.itemLevel * 300;

  const prefs = JOB_PREFS[job] || [];
  const primaryWeights = [600, 400, 320, 260, 200];
  prefs.forEach((k, i) => {
    const weight = primaryWeights[i] ?? 120;
    score += Number(stats?.[k] ?? 0) * weight;
  });

  const phys = Number(stats?.["Physical Damage"] ?? 0);
  const magic = Number(stats?.["Magic Damage"] ?? 0);
  score += phys * 800 + magic * 800;

  const vitality = Number(stats?.VIT ?? 0);
  if (vitality && !prefs.includes("VIT")) score += vitality * 180;

  const secondaryKeys = ["CRT", "DET", "DH", "SKS", "SPS", "TEN", "PIE"];
  secondaryKeys.forEach((key) => {
    const val = Number(stats?.[key] ?? 0);
    if (!val) return;
    score += val * 90;
  });

  return score;
}

function recommendForJobLevel(
  data: DataPack,
  job: string,
  level: number,
  practicalOnly: boolean,
  craftedOnly: boolean,
  hideStatlessDolAccessories: boolean,
  assumeHQ: boolean

) {
  const recs: Record<DisplaySlot, GearItem | null> =
    Object.fromEntries(DISPLAY_SLOTS.map((s) => [s, null])) as Record<DisplaySlot, GearItem | null>;

  for (const slot of DISPLAY_SLOTS) {
    const canonical = canonicalSlot(slot);
    const candidates = data.items.filter((it) =>
      it.slot === canonical &&
      it.requiredLevel <= level &&
      matchesJob(it, job) &&
      (!practicalOnly || isPractical(it.source ?? "")) &&
      (!craftedOnly   || isCrafted(it.source)) &&
      (!hideStatlessDolAccessories || !isStatlessDolAccessory(it, job, assumeHQ))

    );

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => scoreItemForJob(b, job, assumeHQ) - scoreItemForJob(a, job, assumeHQ));
    recs[slot] = candidates[0];
  }
  return recs;
}

function nextUpgrades(
  data: DataPack,
  job: string,
  level: number,
  practicalOnly: boolean,
  craftedOnly: boolean,
  hideStatlessDolAccessories: boolean,
  assumeHQ: boolean,
  current: Record<DisplaySlot, GearItem | null>
) {
  const result: Partial<Record<DisplaySlot, { level: number; item: GearItem }>> = {};

  for (const slot of DISPLAY_SLOTS) {
    const curr = current[slot];
    let best: { level: number; item: GearItem } | undefined;

    const currDol = isDoL(job) ? dolScore(curr, job, assumeHQ) : 0;
    const canonical = canonicalSlot(slot);

    for (let L = level + 1; L <= 100; L++) {
      const cands = data.items.filter((it) =>
        it.slot === canonical &&
        it.requiredLevel <= L &&
        matchesJob(it, job) &&
        (!practicalOnly || isPractical(it.source ?? "")) &&
        (!craftedOnly   || isCrafted(it.source)) &&
        (!hideStatlessDolAccessories || !isStatlessDolAccessory(it, job, assumeHQ))
      );

      if (cands.length === 0) continue;
      cands.sort((a, b) => scoreItemForJob(b, job, assumeHQ) - scoreItemForJob(a, job, assumeHQ));
      const top = cands[0];

      // For DoL: accept only if the DoL stat score is *better* than current
      if (isDoL(job)) {
        const topDol = dolScore(top, job, assumeHQ);
        if (topDol <= currDol) continue; // keep searching higher levels
      }

      best = { level: L, item: top };
      break;
    }

    if (best) result[slot] = best;
  }
  return result;
}

// -----------------------------
// Component
// -----------------------------

export default function GearPlannerApp() {
  const [data, setData] = useState<DataPack | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [retainers, setRetainers] = useState<Retainer[]>(() => {
    const fallback = [makeRetainer()];
    if (typeof window === "undefined") return fallback;
    try {
      const raw = window.localStorage.getItem(ROSTER_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((entry: any, idx: number) =>
          makeRetainer({
            id: entry?.id,
            name: entry?.name ?? `Retainer ${idx + 1}`,
            job: entry?.job,
            level: entry?.level,
            equipped: entry?.equipped,
            ventureEndsAt: entry?.ventureEndsAt,
            ventureExp: entry?.ventureExp,
          }),
        );
      }
    } catch (err) {
      console.warn("Failed to restore retainer roster", err);
    }
    return fallback;
  });

  const [activeRetainerId, setActiveRetainerId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return window.localStorage.getItem(ACTIVE_RETAINER_STORAGE_KEY) ?? "";
  });

  const [practicalOnly, setPracticalOnly] = useState<boolean>(true);
  const [craftedOnly, setCraftedOnly] = useState<boolean>(false);
  const [hideStatlessDolAccessories, setHideStatlessDolAccessories] = useState<boolean>(true);
  const [assumeHQ, setAssumeHQ] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window === "undefined") return "unified" as ViewMode;
    const stored = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) as ViewMode | null;
    return stored === "split" || stored === "unified" || stored === "experimental" ? stored : "unified";
  });
  const [editingSlot, setEditingSlot] = useState<DisplaySlot | null>(null);
  const [pendingEquippedId, setPendingEquippedId] = useState<string>("");

  useEffect(() => {
    let cancelled = false;

    const saved = localStorage.getItem("ffxiv_gearpack_jobs");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.items) && !cancelled) {
          setData(parsed);
          setLoadError(null);
          setIsLoading(false);
          return;
        }
      } catch (err) {
        console.warn("Failed to parse saved gear pack", err);
      }
    }

    async function loadBuiltin() {
      try {
        const res = await fetch(DATASET_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const pack = (await res.json()) as DataPack;
        if (cancelled) return;
        setData(pack);
        setLoadError(null);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to load bundled dataset", err);
        setLoadError(err instanceof Error ? err.message : String(err));
        setData({ items: [] });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    loadBuiltin();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (retainers.length === 0) {
      const fallback = makeRetainer();
      setRetainers([fallback]);
      setActiveRetainerId(fallback.id);
      return;
    }
    if (!activeRetainerId || !retainers.some((r) => r.id === activeRetainerId)) {
      setActiveRetainerId(retainers[0].id);
    }
  }, [retainers, activeRetainerId]);

  useEffect(() => {
    if (!data || isLoading || (loadError && data.items.length === 0)) return;
    localStorage.setItem("ffxiv_gearpack_jobs", JSON.stringify(data));
  }, [data, isLoading, loadError]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(retainers));
  }, [retainers]);

  useEffect(() => {
    if (typeof window === "undefined" || !activeRetainerId) return;
    window.localStorage.setItem(ACTIVE_RETAINER_STORAGE_KEY, activeRetainerId);
  }, [activeRetainerId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
  }, [viewMode]);

  const activeRetainer = retainers.find((r) => r.id === activeRetainerId) ?? retainers[0] ?? null;
  const job = activeRetainer?.job ?? "MIN";
  const level = activeRetainer?.level ?? 1;
  const slotHqPrefs = activeRetainer?.slotHq ?? {};
  const jobLabel = useMemo(() => JOBS.find((j) => j.code === job)?.label ?? job, [job]);

  useEffect(() => {
    setHideStatlessDolAccessories(job === "MIN" || job === "BTN" || job === "FSH");
  }, [job]);

  useEffect(() => {
    setEditingSlot(null);
    setPendingEquippedId("");
  }, [activeRetainerId]);

  const jobEquipped = activeRetainer?.equipped ?? {};

  const recs = useMemo(() => {
    if (!data) {
      return Object.fromEntries(DISPLAY_SLOTS.map((s) => [s, null])) as Record<DisplaySlot, GearItem | null>;
    }
    return recommendForJobLevel(
      data,
      job,
      level,
      practicalOnly,
      craftedOnly,
      hideStatlessDolAccessories,
      assumeHQ,
    );
  }, [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, assumeHQ]);

  const itemById = useMemo(() => {
    if (!data) return new Map<string, GearItem>();
    return new Map<string, GearItem>(data.items.map((it) => [it.id, it]));
  }, [data]);

  const eligibleItems = useMemo(() => {
    const map = new Map<DisplaySlot, GearItem[]>();
    if (!data) return map;
    for (const slot of DISPLAY_SLOTS) {
      const canonical = canonicalSlot(slot);
      const items = data.items
        .filter((it) =>
          it.slot === canonical &&
          it.requiredLevel <= level &&
          matchesJob(it, job) &&
          (!practicalOnly || isPractical(it.source ?? "")) &&
          (!craftedOnly || isCrafted(it.source)) &&
          (!hideStatlessDolAccessories || !isStatlessDolAccessory(it, job, assumeHQ))
        )
        .sort((a, b) => scoreItemForJob(b, job, assumeHQ) - scoreItemForJob(a, job, assumeHQ));

      const equippedId = jobEquipped?.[slot];
      if (equippedId) {
        const eqItem = itemById.get(equippedId);
        if (eqItem && !items.some((it) => it.id === eqItem.id)) {
          items.unshift(eqItem);
        }
      }

      map.set(slot, items);
    }
    return map;
  }, [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, assumeHQ, jobEquipped, itemById]);

  
type SlotRow = {
  slot: DisplaySlot;
  label: string;
  recommended: GearItem | null;
  up?: { level: number; item: GearItem } | undefined;
  equippedId?: string;
  equippedItem: GearItem | null;
  currentItem: GearItem | null;
  isRecommendedEquipped: boolean;
  eligibleList: GearItem[];
  useHqEquipped: boolean;
  useHqRecommended: boolean;
  useHqUpgrade: boolean;
  isEditingRow: boolean;
};

  const effectiveLoadout = useMemo(() => {
    const map = Object.fromEntries(DISPLAY_SLOTS.map((s) => [s, null])) as Record<DisplaySlot, GearItem | null>;
    for (const slot of DISPLAY_SLOTS) {
      const equippedId = jobEquipped?.[slot];
      if (equippedId) {
        const match = itemById.get(equippedId);
        if (match) {
          map[slot] = match;
          continue;
        }
      }
      map[slot] = recs[slot] ?? null;
    }
    return map;
  }, [jobEquipped, itemById, recs]);

  const upcoming = useMemo(() => {
    if (!data) return {};
    return nextUpgrades(
      data,
      job,
      level,
      practicalOnly,
      craftedOnly,
      hideStatlessDolAccessories,
      assumeHQ,
      effectiveLoadout,
    );
  }, [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, assumeHQ, effectiveLoadout]);

  const slotRows: SlotRow[] = DISPLAY_SLOTS.map((slot) => {
    const label = DISPLAY_SLOT_LABEL[slot];
    const recommended = recs[slot] ?? null;
    const up = (upcoming as any)[slot] as { level: number; item: GearItem } | undefined;
    const equippedId = jobEquipped?.[slot];
    const equippedItem = equippedId ? itemById.get(equippedId) ?? null : null;
    const currentItem = effectiveLoadout[slot];
    const isRecommendedEquipped = Boolean(recommended && equippedId === recommended.id);
    const eligibleList = eligibleItems.get(slot) ?? [];
    const useHqEquipped = slotUsesHq(slot, "equipped", equippedItem ?? currentItem ?? null);
    const useHqRecommended = slotUsesHq(slot, "recommended", recommended ?? null);
    const useHqUpgrade = slotUsesHq(slot, "upgrade", up?.item ?? null);
    const isEditingRow = editingSlot === slot;
    return {
      slot,
      label,
      recommended,
      up,
      equippedId,
      equippedItem,
      currentItem,
      isRecommendedEquipped,
      eligibleList,
      useHqEquipped,
      useHqRecommended,
      useHqUpgrade,
      isEditingRow,
    };
  });

  const renderChoosePanel = (row: SlotRow) => {
    if (!row.isEditingRow) return null;
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Select equipped item</div>
        <select
          className="w-full rounded-xl border px-3 py-2"
          value={pendingEquippedId}
          onChange={(e) => setPendingEquippedId(e.target.value)}
        >
          <option value="">— None —</option>
          {row.eligibleList.map((cand) => (
            <option key={cand.id} value={cand.id}>
              {`Lv ${cand.requiredLevel} • i${cand.itemLevel} — ${cand.name}`}
            </option>
          ))}
        </select>
        {row.eligibleList.length === 0 && (
          <div className="text-xs text-slate-500">No items meet the current filters and level.</div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setEquipped(row.slot, pendingEquippedId ? pendingEquippedId : null);
              setEditingSlot(null);
              setPendingEquippedId("");
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Save selection
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingSlot(null);
              setPendingEquippedId("");
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  };

  const loadoutSummary = useMemo(() => {
    const slotEntries = DISPLAY_SLOTS.map((slot) => [slot, effectiveLoadout[slot] ?? null] as const);
    const equipped = slotEntries.filter(([, item]) => Boolean(item)) as Array<[DisplaySlot, GearItem]>;
    if (equipped.length === 0) return null;

    if (isDoL(job)) {
      const totals = equipped.reduce(
        (acc, [slot, item]) => {
          const stats = activeStats(item, slotUsesHq(slot, "equipped", item)) as any;
          acc.Gathering += Number(stats?.Gathering ?? 0);
          acc.Perception += Number(stats?.Perception ?? 0);
          acc.GP += Number(stats?.GP ?? 0);
          return acc;
        },
        { Gathering: 0, Perception: 0, GP: 0 },
      );

      const recommendedTotals = DISPLAY_SLOTS.reduce(
        (acc, slot) => {
          const item = recs[slot];
          if (!item) return acc;
          const stats = activeStats(item, slotUsesHq(slot, "recommended", item)) as any;
          acc.Gathering += Number(stats?.Gathering ?? 0);
          acc.Perception += Number(stats?.Perception ?? 0);
          acc.GP += Number(stats?.GP ?? 0);
          return acc;
        },
        { Gathering: 0, Perception: 0, GP: 0 },
      );

      return {
        type: "dol" as const,
        totals,
        recommendedTotals,
        diff: {
          Gathering: recommendedTotals.Gathering - totals.Gathering,
          Perception: recommendedTotals.Perception - totals.Perception,
          GP: recommendedTotals.GP - totals.GP,
        },
      };
    }

    const avgItemLevel = (() => {
      const ilvls = equipped
        .map(([, item]) => {
          const ilvl = Number(item.itemLevel ?? 0);
          if (Number.isFinite(ilvl) && ilvl > 0) return ilvl;
          const req = Number(item.requiredLevel ?? 0);
          return req > 0 ? req : 0;
        })
        .filter((n) => n > 0);
      return ilvls.length ? ilvls.reduce((a, b) => a + b, 0) / ilvls.length : 0;
    })();

    const recommendedAvgItemLevel = (() => {
      const ilvls = DISPLAY_SLOTS
        .map((slot) => recs[slot])
        .filter(Boolean)
        .map((item) => {
          const ilvl = Number((item as GearItem).itemLevel ?? 0);
          if (Number.isFinite(ilvl) && ilvl > 0) return ilvl;
          const req = Number((item as GearItem).requiredLevel ?? 0);
          return req > 0 ? req : 0;
        })
        .filter((n) => n > 0);
      return ilvls.length ? ilvls.reduce((a, b) => a + b, 0) / ilvls.length : 0;
    })();

    return {
      type: "combat" as const,
      avgItemLevel,
      recommendedAvgItemLevel,
      delta: recommendedAvgItemLevel - avgItemLevel,
      count: equipped.length,
    };
  }, [effectiveLoadout, job, assumeHQ, slotHqPrefs, recs]);

  function patchActiveRetainer(patch: Partial<Retainer>) {
    if (!activeRetainer) return;
    setRetainers((prev) =>
      prev.map((ret) =>
        ret.id === activeRetainer.id
          ? {
              ...ret,
              ...patch,
              equipped: patch.equipped ? normalizeEquippedMap(patch.equipped) : ret.equipped,
              slotHq: patch.slotHq ? normalizeSlotHqMap(patch.slotHq) : ret.slotHq,
            }
          : ret,
      ),
    );
  }

  function setEquipped(slot: DisplaySlot, itemId: string | null) {
    if (!activeRetainer) return;
    const updated = { ...(activeRetainer.equipped ?? {}) };
    if (!itemId) {
      delete updated[slot];
    } else {
      updated[slot] = itemId;
    }
    patchActiveRetainer({ equipped: updated });
  }

  function setSlotHqPreference(slot: DisplaySlot, context: HqContext, useHq: boolean | undefined) {
    if (!activeRetainer) return;
    const next = { ...(activeRetainer.slotHq ?? {}) } as Record<DisplaySlot, Partial<Record<HqContext, boolean>>>;
    const slotPrefs = { ...(next[slot] ?? {}) };
    if (useHq === undefined) {
      delete slotPrefs[context];
    } else {
      slotPrefs[context] = useHq;
    }
    if (Object.keys(slotPrefs).length === 0) {
      delete next[slot];
    } else {
      next[slot] = slotPrefs;
    }
    patchActiveRetainer({ slotHq: next });
  }

  function slotWantsHq(slot: DisplaySlot, context: HqContext): boolean {
    const pref = slotHqPrefs[slot]?.[context];
    return pref !== undefined ? pref : assumeHQ;
  }

  function toggleSlotHq(slot: DisplaySlot, item: GearItem | null | undefined, context: HqContext) {
    if (!hasMeaningfulHq(item)) {
      setSlotHqPreference(slot, context, undefined);
      return;
    }
    const desired = !slotWantsHq(slot, context);
    if (desired === assumeHQ) {
      setSlotHqPreference(slot, context, undefined);
    } else {
      setSlotHqPreference(slot, context, desired);
    }
  }

  function slotUsesHq(slot: DisplaySlot, context: HqContext, item: GearItem | null | undefined): boolean {
    if (!hasMeaningfulHq(item)) return false;
    return slotWantsHq(slot, context);
  }

  function selectRetainer(id: string) {
    if (!retainers.some((r) => r.id === id)) return;
    setActiveRetainerId(id);
  }

  function addRetainer() {
    if (retainers.length >= MAX_RETAINERS) {
      alert(`You can track up to ${MAX_RETAINERS} retainers for now.`);
      return;
    }
    const ordinal = retainers.length + 1;
    const newRetainer = makeRetainer({
      name: `Retainer ${ordinal}`,
      job,
      level,
    });
    setRetainers((prev) => [...prev, newRetainer]);
    setActiveRetainerId(newRetainer.id);
  }

  function removeRetainer(id: string) {
    if (retainers.length <= 1) {
      alert("Keep at least one retainer on the roster.");
      return;
    }
    if (!window.confirm("Remove this retainer? Their tracked gear markers will be lost.")) return;
    setRetainers((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (next.length === 0) return prev;
      if (id === activeRetainerId) {
        setActiveRetainerId(next[0].id);
      }
      return next;
    });
  }

  // ---- Add Item Form state
  const [newItem, setNewItem] = useState<Partial<GearItem>>({ jobs: [], stats: {} });

  function exportJSON() {
    if (!data) {
      alert("Dataset is still loading. Please try again in a moment.");
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ffxiv-gearpack-jobs.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJSON(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.items)) throw new Error("Invalid format: missing items[]");
        setData(parsed);
        setLoadError(null);
        setIsLoading(false);
      } catch (err) {
        alert("Import failed: " + (err as Error).message);
      }
    };
    reader.readAsText(file);
  }

  function addItem() {
    const id = (newItem.id || crypto.randomUUID()).toString();
    const item: GearItem = {
      id,
      name: newItem.name || "Unnamed",
      jobs: (newItem.jobs as string[]) || [],
      slot: (newItem.slot as Slot) || "Head",
      requiredLevel: Number(newItem.requiredLevel || 1),
      itemLevel: Number(newItem.itemLevel || 1),
      stats: newItem.stats || {},
      hqStats: newItem.hqStats,
      canHq: newItem.canHq,
      source: newItem.source || "Unknown",
      notes: newItem.notes || "",
    };
    setData((prev) => ({ items: [...(prev?.items ?? []), item] }));
    setLoadError(null);
    setIsLoading(false);
    setNewItem({ jobs: [], stats: {} });
  }

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 p-4 md:p-6">
      <div className="max-w-6xl mx-auto">
        <header className="mb-4 md:mb-6">
          <h1 className="text-2xl md:text-3xl font-bold">FFXIV Retainer Gear Planner (Lv 1–100)</h1>
          <p className="text-slate-600">
            Pick a <span className="font-semibold">job</span> and <span className="font-semibold">level</span>; we recommend one item per slot using job-aware scoring across the full 1–100 dataset. Toggle <span className="font-semibold">Practical</span> to exclude dungeon/raid drops.
          </p>
          {isLoading && (
            <div className="mt-2 text-sm text-slate-500">Loading bundled level 1–100 gear…</div>
          )}
          {loadError && (
            <div className="mt-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              Failed to load the bundled dataset ({loadError}). Import your own pack or add items manually — changes persist locally.
            </div>
          )}
        </header>

        {/* Retainer roster */}
        <section className="mb-6">
          <div className="rounded-2xl border bg-white shadow p-4 md:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Retainers</h2>
              <button
                type="button"
                onClick={addRetainer}
                disabled={retainers.length >= MAX_RETAINERS}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold shadow ${retainers.length >= MAX_RETAINERS
                  ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                  : "bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-700"
                }`}
              >
                + Add retainer
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {retainers.map((ret) => {
                const isActive = ret.id === activeRetainer?.id;
                return (
                  <button
                    key={ret.id}
                    type="button"
                    onClick={() => selectRetainer(ret.id)}
                    className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition ${isActive
                      ? "border-emerald-500 bg-emerald-600 text-white shadow"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}`}
                  >
                    {ret.name}
                  </button>
                );
              })}
            </div>

            {activeRetainer && (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="flex flex-col">
                  <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Name</label>
                  <input
                    className="mt-1 rounded-xl border px-3 py-2"
                    value={activeRetainer.name}
                    onChange={(e) => patchActiveRetainer({ name: e.target.value })}
                  />
                </div>
                <div className="flex flex-col">
                  <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Job</label>
                  <select
                    className="mt-1 rounded-xl border px-3 py-2"
                    value={job}
                    onChange={(e) => patchActiveRetainer({ job: e.target.value })}
                  >
                    {JOBS.map((j) => (
                      <option key={j.code} value={j.code}>{j.label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col">
                  <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Level</label>
                  <input
                    className="mt-1 rounded-xl border px-3 py-2"
                    type="number"
                    min={1}
                    max={100}
                    value={level}
                    onChange={(e) => {
                      const next = Math.min(100, Math.max(1, Number(e.target.value) || 1));
                      patchActiveRetainer({ level: next });
                    }}
                  />
                </div>
                <div className="flex items-end justify-end">
                  {retainers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRetainer(activeRetainer.id)}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Remove retainer
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Controls */}
        <section className="mb-6">
          <div className="rounded-2xl border bg-white shadow p-4 md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Filters</h2>
              <label className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium shadow cursor-pointer bg-slate-50 hover:bg-slate-100">
                Import JSON
                <input type="file" accept="application/json" className="hidden" onChange={importJSON} />
              </label>
            </div>

            <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="flex flex-col">
                <label className="text-sm font-semibold mb-1">Job</label>
                <select
                  className="border rounded-xl px-3 py-2 bg-white"
                  value={job}
                  onChange={(e) => patchActiveRetainer({ job: e.target.value })}
                >
                  {JOBS.map((j) => (
                    <option key={j.code} value={j.code}>{j.label}</option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col">
                <label className="text-sm font-semibold mb-1">Level</label>
                <div className="flex items-center gap-3">
                  <input
                    className="flex-1"
                    type="range"
                    min={1}
                    max={100}
                    value={level}
                    onChange={(e) => patchActiveRetainer({ level: Number(e.target.value) })}
                  />
                  <span className="w-12 text-right text-sm font-semibold text-slate-600">{level}</span>
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <label htmlFor="practical" className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold bg-slate-50">
                <input
                  id="practical"
                  type="checkbox"
                  className="h-4 w-4"
                  checked={practicalOnly}
                  onChange={(e) => setPracticalOnly(e.target.checked)}
                />
                Practical only
              </label>
              <label htmlFor="craftedOnly" className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold bg-slate-50">
                <input
                  id="craftedOnly"
                  type="checkbox"
                  className="h-4 w-4"
                  checked={craftedOnly}
                  onChange={(e) => setCraftedOnly(e.target.checked)}
                />
                Crafted only
              </label>
              <label htmlFor="dolStatless" className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold bg-slate-50">
                <input
                  id="dolStatless"
                  type="checkbox"
                  className="h-4 w-4"
                  checked={hideStatlessDolAccessories}
                  onChange={(e) => setHideStatlessDolAccessories(e.target.checked)}
                />
                Hide stat-less accessories (DoL)
              </label>
              <label htmlFor="assumeHq" className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold bg-slate-50">
                <input
                  id="assumeHq"
                  type="checkbox"
                  className="h-4 w-4"
                  checked={assumeHQ}
                  onChange={(e) => setAssumeHQ(e.target.checked)}
                />
                Assume HQ stats
              </label>
            </div>
          </div>
        </section>

        <section className="mb-6">
          <details className="rounded-2xl border bg-white shadow">
            <summary className="cursor-pointer select-none rounded-2xl px-4 py-3 text-lg font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
              Settings
            </summary>
            <div className="border-t px-4 py-4 md:px-5 space-y-3">
              <div>
                <label className="text-sm font-semibold text-slate-600">Layout</label>
                <div className="mt-2 flex flex-wrap gap-3">
                  {( ["unified", "split", "experimental"] as ViewMode[] ).map((mode) => (
                    <label key={mode} className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition ${viewMode === mode ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100"}`}>
                      <input
                        type="radio"
                        name="viewMode"
                        value={mode}
                        checked={viewMode === mode}
                        onChange={() => setViewMode(mode)}
                      />
                      {mode === "unified" ? "Unified (combined view)" : mode === "split" ? "Split (equipped vs recommended)" : "Experimental (touch-friendly layout)"}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </details>
        </section>

        {loadoutSummary && (
          <section className="mb-6">
            <div className="rounded-2xl border bg-white shadow p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Loadout Summary</h2>
                {assumeHQ && (
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-700">
                    HQ stats applied
                  </span>
                )}
              </div>

              {loadoutSummary.type === "dol" ? (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {["Gathering", "Perception", "GP"].map((key) => {
                    const totals = (loadoutSummary.totals as Record<string, number>)[key] ?? 0;
                    const recommendedTotals = (loadoutSummary.recommendedTotals as Record<string, number>)[key] ?? 0;
                    const diff = (loadoutSummary.diff as Record<string, number>)[key] ?? 0;
                    return (
                      <div key={key} className="rounded-xl border px-4 py-3 bg-slate-50">
                        <div className="text-xs uppercase tracking-wide text-slate-500">{key}</div>
                        <div className="text-2xl font-bold text-slate-800">{totals}</div>
                        <div className={`text-xs font-semibold ${diff >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                          {diff >= 0 ? "+" : ""}{diff}
                        </div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400">Recommendation: {recommendedTotals}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-xl border px-4 py-3 bg-slate-50">
                    <div className="text-xs uppercase tracking-wide text-slate-500">Equipped Avg iLvl</div>
                    <div className="text-4xl font-bold text-slate-800">{loadoutSummary.avgItemLevel.toFixed(1)}</div>
                  </div>
                  <div className="rounded-xl border px-4 py-3 bg-slate-50">
                    <div className="text-xs uppercase tracking-wide text-slate-500">Recommended Avg iLvl</div>
                    <div className="text-4xl font-bold text-slate-800">{loadoutSummary.recommendedAvgItemLevel.toFixed(1)}</div>
                  </div>
                  <div className="rounded-xl border px-4 py-3 bg-slate-50">
                    <div className="text-xs uppercase tracking-wide text-slate-500">Delta</div>
                    <div className={`text-4xl font-bold ${loadoutSummary.delta >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {loadoutSummary.delta >= 0 ? "+" : ""}{loadoutSummary.delta.toFixed(1)}
                    </div>
                    <div className="text-xs text-slate-500">Across {loadoutSummary.count} slot{loadoutSummary.count === 1 ? "" : "s"}</div>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Recommendations table */}
        {viewMode === "unified" ? (
          <div className="overflow-x-auto rounded-2xl border bg-white shadow">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="p-3 font-semibold">Slot</th>
                  <th className="p-3 font-semibold">Equipped</th>
                  <th className="p-3 font-semibold">Recommended</th>
                  <th className="p-3 font-semibold">iLvl</th>
                  <th className="p-3 font-semibold">Req Lv</th>
                  <th className="p-3 font-semibold">Source</th>
                  <th className="p-3 font-semibold">Notes</th>
                  <th className="p-3 font-semibold">Next Upgrade</th>
                </tr>
              </thead>
              <tbody>
                {slotRows.map((row) => {
                  const { slot, label, recommended, up, equippedItem, equippedId, currentItem, isRecommendedEquipped, useHqEquipped, useHqRecommended, useHqUpgrade } = row;
                  const choosePanel = renderChoosePanel(row);
                  return (
                    <tr key={slot} className={`border-t ${isRecommendedEquipped ? "bg-emerald-50/70" : ""}`}>
                      <td className="p-3 font-semibold">{label}</td>
                      <td className="p-3">
                        <div className="space-y-2">
                          {equippedItem ? (
                            <div>
                              <div className="font-medium">{equippedItem.name}</div>
                              <div className="text-xs text-slate-500">i{equippedItem.itemLevel} • Lv {equippedItem.requiredLevel}</div>
                              {renderDolStats(equippedItem, job, useHqEquipped)}
                              {renderHqToggle(
                                equippedItem,
                                useHqEquipped,
                                () => toggleSlotHq(row.slot, equippedItem, "equipped"),
                                { compact: true }
                              )}
                            </div>
                          ) : equippedId ? (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                              Tracked item not found in dataset.
                            </div>
                          ) : (
                            <span className="text-sm text-slate-400">None tracked</span>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={!recommended || isRecommendedEquipped}
                              onClick={() => recommended && setEquipped(row.slot, recommended.id)}
                              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${isRecommendedEquipped
                                ? "cursor-not-allowed border-emerald-500 bg-emerald-600 text-white"
                                : recommended
                                  ? "border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                  : "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                              }`}
                            >
                              {isRecommendedEquipped ? "Using recommendation" : "Use recommendation"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (row.isEditingRow) {
                                  setEditingSlot(null);
                                  setPendingEquippedId("");
                                } else {
                                  setEditingSlot(row.slot);
                                  setPendingEquippedId(equippedId ?? recommended?.id ?? "");
                                }
                              }}
                              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${row.isEditingRow
                                ? "border-slate-300 bg-slate-200 text-slate-600"
                                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}
                              }`}
                            >
                              {row.isEditingRow ? "Hide picker" : "Choose item"}
                            </button>
                            {equippedId && (
                              <button
                                type="button"
                                onClick={() => setEquipped(row.slot, null)}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                              >
                                Clear
                              </button>
                            )}
                          </div>

                          {choosePanel}
                        </div>
                      </td>
                      <td className="p-3">
                        {recommended ? (
                          <div className="space-y-2">
                            <div className="font-medium">{recommended.name}</div>
                            <div className="text-xs text-slate-500">{recommended.jobs?.length ? recommended.jobs.join(", ") : ""}</div>
                            {renderDolStats(recommended, job, useHqRecommended)}
                            {renderHqToggle(
                              recommended,
                              useHqRecommended,
                              () => toggleSlotHq(row.slot, recommended, "recommended"),
                              { compact: true }
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="p-3">{recommended?.itemLevel ?? "—"}</td>
                      <td className="p-3">{recommended?.requiredLevel ?? "—"}</td>
                      <td className="p-3">{recommended?.source ?? "—"}</td>
                      <td className="p-3">{recommended?.notes ?? ""}</td>
                      <td className="p-3">
                        {up ? (
                          <div>
                            <div className="text-xs text-slate-500">Lv {up.level}</div>
                            <div className="font-medium">{up.item.name}</div>
                            <div className="text-xs text-slate-500">i{up.item.itemLevel} • {up.item.source}</div>
                            {renderDolStats(up.item, job, useHqUpgrade)}
                            {renderHqToggle(
                              up.item,
                              useHqUpgrade,
                              () => toggleSlotHq(row.slot, up.item, "upgrade"),
                              { compact: true }
                            )}
                            {renderDolDelta(currentItem, up.item, job, useHqUpgrade)}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : viewMode === "split" ? (
          <div className="space-y-6">
            <div className="overflow-x-auto rounded-2xl border bg-white shadow">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-3 font-semibold">Slot</th>
                    <th className="p-3 font-semibold">Equipped</th>
                    <th className="p-3 font-semibold">iLvl</th>
                    <th className="p-3 font-semibold">Req Lv</th>
                    <th className="p-3 font-semibold">Source</th>
                    <th className="p-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {slotRows.map((row) => {
                    const { slot, label, equippedItem, equippedId, recommended, useHqEquipped } = row;
                    const choosePanel = renderChoosePanel(row);
                    return (
                      <tr key={slot} className="border-t">
                        <td className="p-3 font-semibold">{label}</td>
                        <td className="p-3">
                          <div className="space-y-2">
                            {equippedItem ? (
                              <div>
                                <div className="font-medium">{equippedItem.name}</div>
                                <div className="text-xs text-slate-500">i{equippedItem.itemLevel} • Lv {equippedItem.requiredLevel}</div>
                                {renderDolStats(equippedItem, job, useHqEquipped)}
                                {renderHqToggle(
                                  equippedItem,
                                  useHqEquipped,
                                  () => toggleSlotHq(row.slot, equippedItem, "equipped"),
                                  { compact: true }
                                )}
                              </div>
                            ) : (
                              <span className="text-sm text-slate-400">None tracked</span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">{equippedItem?.itemLevel ?? "—"}</td>
                        <td className="p-3">{equippedItem?.requiredLevel ?? "—"}</td>
                        <td className="p-3">{equippedItem?.source ?? "—"}</td>
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (row.isEditingRow) {
                                  setEditingSlot(null);
                                  setPendingEquippedId("");
                                } else {
                                  setEditingSlot(row.slot);
                                  setPendingEquippedId(equippedId ?? recommended?.id ?? "");
                                }
                              }}
                              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${row.isEditingRow
                                ? "border-slate-300 bg-slate-200 text-slate-600"
                                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}
                              }`}
                            >
                              {row.isEditingRow ? "Hide picker" : "Choose item"}
                            </button>
                            {equippedId && (
                              <button
                                type="button"
                                onClick={() => setEquipped(row.slot, null)}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                              >
                                Clear
                              </button>
                            )}
                            {recommended && (
                              <button
                                type="button"
                                onClick={() => setEquipped(row.slot, recommended.id)}
                                className="inline-flex items-center gap-2 rounded-xl border border-emerald-500 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                              >
                                Use recommendation
                              </button>
                            )}
                          </div>
                          {choosePanel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-2xl border bg-white shadow">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-3 font-semibold">Slot</th>
                    <th className="p-3 font-semibold">Recommended</th>
                    <th className="p-3 font-semibold">iLvl</th>
                    <th className="p-3 font-semibold">Req Lv</th>
                    <th className="p-3 font-semibold">Source</th>
                    <th className="p-3 font-semibold">Notes</th>
                    <th className="p-3 font-semibold">Next Upgrade</th>
                    <th className="p-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {slotRows.map((row) => {
                    const { slot, label, recommended, up, currentItem, isRecommendedEquipped, useHqRecommended, useHqUpgrade } = row;
                    const choosePanel = renderChoosePanel(row);
                    return (
                      <tr key={slot} className={`border-t ${isRecommendedEquipped ? "bg-emerald-50/70" : ""}`}>
                        <td className="p-3 font-semibold">{label}</td>
                        <td className="p-3">
                          {recommended ? (
                            <div className="space-y-2">
                              <div className="font-medium">{recommended.name}</div>
                              <div className="text-xs text-slate-500">{recommended.jobs?.length ? recommended.jobs.join(", ") : ""}</div>
                              {renderDolStats(recommended, job, useHqRecommended)}
                              {renderHqToggle(
                                recommended,
                                useHqRecommended,
                                () => toggleSlotHq(row.slot, recommended, "recommended"),
                                { compact: true }
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3">{recommended?.itemLevel ?? "—"}</td>
                        <td className="p-3">{recommended?.requiredLevel ?? "—"}</td>
                        <td className="p-3">{recommended?.source ?? "—"}</td>
                        <td className="p-3">{recommended?.notes ?? ""}</td>
                        <td className="p-3">
                          {up ? (
                            <div>
                              <div className="text-xs text-slate-500">Lv {up.level}</div>
                              <div className="font-medium">{up.item.name}</div>
                              <div className="text-xs text-slate-500">i{up.item.itemLevel} • {up.item.source}</div>
                              {renderDolStats(up.item, job, useHqUpgrade)}
                              {renderHqToggle(
                                up.item,
                                useHqUpgrade,
                                () => toggleSlotHq(row.slot, up.item, "upgrade"),
                                { compact: true }
                              )}
                              {renderDolDelta(currentItem, up.item, job, useHqUpgrade)}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3">
                          {recommended ? (
                            <button
                              type="button"
                              onClick={() => setEquipped(row.slot, recommended.id)}
                              className="inline-flex items-center gap-2 rounded-xl border border-emerald-500 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                            >
                              Use recommendation
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 text-white shadow-xl">
              <div className="relative px-6 py-8 sm:px-10">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="text-sm uppercase tracking-widest text-white/70">Active Retainer</p>
                    <h2 className="text-3xl font-bold sm:text-4xl">{activeRetainer?.name ?? "Unnamed"}</h2>
                    <p className="text-white/80">{jobLabel} • Lv {level}</p>
                  </div>
                  {loadoutSummary && (
                    <div className="rounded-2xl bg-white/10 px-5 py-3 text-sm font-semibold backdrop-blur-md">
                      {loadoutSummary.type === "dol" ? (
                        <div className="space-y-1">
                          <div>Gathering: {loadoutSummary.totals.Gathering}</div>
                          <div>Perception: {loadoutSummary.totals.Perception}</div>
                          <div>GP: {loadoutSummary.totals.GP}</div>
                        </div>
                      ) : (
                        <div className="flex flex-col">
                          <span>Avg iLvl: {loadoutSummary.avgItemLevel.toFixed(1)}</span>
                          <span className={`text-sm ${loadoutSummary.delta >= 0 ? "text-lime-200" : "text-rose-200"}`}>
                            Δ {loadoutSummary.delta >= 0 ? "+" : ""}{loadoutSummary.delta.toFixed(1)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-slate-700">Gear Overview</h3>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Tap cards for actions</span>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {slotRows.map((row) => {
                  const { slot, label, recommended, up, equippedItem, equippedId, currentItem, useHqEquipped, useHqRecommended, useHqUpgrade } = row;
                  const choosePanel = renderChoosePanel(row);
                  const deltaIlvl = (recommended?.itemLevel ?? recommended?.requiredLevel ?? 0) - (equippedItem?.itemLevel ?? equippedItem?.requiredLevel ?? 0);
                  const deltaText = deltaIlvl ? `${deltaIlvl > 0 ? "+" : ""}${deltaIlvl}` : "0";
                  const isDoLGear = isDoL(job);
                  const primaryDolDelta = renderDolDelta(equippedItem, recommended ?? null, job, useHqRecommended);
                  const upgradeDolDelta = renderDolDelta(equippedItem, up?.item ?? null, job, useHqUpgrade);
                  return (
                    <article key={slot} className="group relative overflow-hidden rounded-3xl border border-slate-200 bg-white/90 p-4 shadow-lg transition-all hover:-translate-y-1 hover:shadow-xl">
                      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-teal-400 to-sky-400 opacity-0 group-hover:opacity-100" />
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
                          <h4 className="text-lg font-semibold text-slate-800">{recommended?.name ?? equippedItem?.name ?? "No item"}</h4>
                        </div>
                      </div>

                      <div className="mt-4 grid gap-4 md:grid-cols-2">
                        <div className="rounded-2xl border border-slate-200/70 bg-slate-50/80 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Equipped</p>
                          {equippedItem ? (
                            <>
                              <p className="mt-1 text-sm font-semibold text-slate-700">{equippedItem.name}</p>
                              <p className="text-xs text-slate-500">i{equippedItem.itemLevel} • Lv {equippedItem.requiredLevel}</p>
                              {renderDolStats(equippedItem, job, useHqEquipped)}
                              {renderHqToggle(equippedItem, useHqEquipped, () => toggleSlotHq(row.slot, equippedItem, "equipped"), { compact: true })}
                            </>
                          ) : (
                            <p className="mt-1 text-sm text-slate-400">None tracked</p>
                          )}
                        </div>

                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Recommendation</p>
                          {recommended ? (
                            <>
                              <p className="mt-1 text-sm font-semibold text-emerald-800">{recommended.name}</p>
                              <p className="text-xs text-emerald-700/80">i{recommended.itemLevel} • Lv {recommended.requiredLevel}</p>
                              {renderDolStats(recommended, job, useHqRecommended)}
                              {renderHqToggle(recommended, useHqRecommended, () => toggleSlotHq(row.slot, recommended, "recommended"), { compact: true })}
                            </>
                          ) : (
                            <p className="mt-1 text-sm text-emerald-700/70">No recommendation available</p>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (row.isEditingRow) {
                              setEditingSlot(null);
                              setPendingEquippedId("");
                            } else {
                              setEditingSlot(row.slot);
                              setPendingEquippedId(equippedId ?? recommended?.id ?? "");
                            }
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
                        >
                          {row.isEditingRow ? "Hide picker" : "Choose manual item"}
                        </button>
                        {recommended && (
                          <button
                            type="button"
                            onClick={() => setEquipped(row.slot, recommended.id)}
                            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white shadow hover:bg-emerald-700"
                          >
                            Equip recommendation
                          </button>
                        )}
                        {equippedId && (
                          <button
                            type="button"
                            onClick={() => setEquipped(row.slot, null)}
                            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-100"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {isDoLGear ? (
                        <div className="mt-4 text-xs text-emerald-700">
                          {primaryDolDelta ?? upgradeDolDelta ?? "Balanced stats"}
                        </div>
                      ) : (
                        <div className="mt-4 text-xs font-semibold text-slate-500">
                          iLvl Δ {deltaText}
                        </div>
                      )}

                      {choosePanel && <div className="mt-4">{choosePanel}</div>}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}


        <details className="mt-6 rounded-2xl border bg-white shadow">
          <summary className="cursor-pointer select-none rounded-2xl px-4 py-3 text-lg font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
            Quick add item
          </summary>
          <div className="border-t px-4 py-4 md:px-5">
            <form
              className="grid grid-cols-1 md:grid-cols-3 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                addItem();
              }}
            >
              <input className="border rounded-xl px-3 py-2" placeholder="Name" value={newItem.name || ""} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} />
              <select className="border rounded-xl px-3 py-2" value={(newItem.slot as Slot) || "Head"} onChange={(e) => setNewItem({ ...newItem, slot: e.target.value as Slot })}>
                {SLOT_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <input className="border rounded-xl px-3 py-2" type="number" placeholder="Req Lv" value={newItem.requiredLevel as any || ""} onChange={(e) => setNewItem({ ...newItem, requiredLevel: Number(e.target.value) })} />
              <input className="border rounded-xl px-3 py-2" type="number" placeholder="Item Lv" value={newItem.itemLevel as any || ""} onChange={(e) => setNewItem({ ...newItem, itemLevel: Number(e.target.value) })} />
              <input className="border rounded-xl px-3 py-2" placeholder="Jobs (comma codes)" value={(newItem.jobs as string[] | undefined)?.join(", ") || ""} onChange={(e) => setNewItem({ ...newItem, jobs: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
              <input className="border rounded-xl px-3 py-2 md:col-span-2" placeholder="Source" value={newItem.source || ""} onChange={(e) => setNewItem({ ...newItem, source: e.target.value })} />
              <input className="border rounded-xl px-3 py-2 md:col-span-3" placeholder="Notes" value={newItem.notes || ""} onChange={(e) => setNewItem({ ...newItem, notes: e.target.value })} />
              <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white shadow hover:bg-emerald-700">Add item</button>
            </form>
          </div>
        </details>

        {/* Dataset peek */}
        <details className="mt-6">
          <summary className="cursor-pointer select-none font-semibold">Peek data (debug)</summary>
          <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl overflow-x-auto text-xs">
            {data
              ? JSON.stringify(data, null, 2)
              : loadError
                ? "// Dataset unavailable — add/import gear to get started."
                : "// Loading dataset…"}
          </pre>
        </details>

        <footer className="mt-8 text-xs text-slate-500">
          Made for Eric · Local storage; use Import/Export to move your pack.
        </footer>
      </div>
    </div>
  );
}
