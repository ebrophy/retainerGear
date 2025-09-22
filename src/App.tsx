import React, { useMemo, useState, useEffect } from "react";

/**
 * FFXIV Retainer Gear Planner — Jobs (1–25)
 * --------------------------------------------------
 * Changes in this version
 * - Uses SPECIFIC CLASSES/JOBS (e.g., Gladiator) — no role heuristics
 * - Seeded a low-level (Lv 1–25) dataset for several jobs you’ve been using: GLA, PGL, THM, MIN
 * - You can extend to any job via Import JSON / Add Item — format unchanged except items drop the `roles` field
 *
 * Recommender rules
 * - Filters items with `requiredLevel <= selectedLevel` and with the selected job in `jobs[]`
 * - Scores by itemLevel with simple job-preference tiebreakers (per-job main/substat preferences)
 * - "Practical only" excludes Dungeon/Trial/Raid sources
 *
 * Notes
 * - Low-level item names are illustrative and vendor/crafted-centric to keep it practical for retainers.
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
  source: string; // Vendor, Marketboard, Crafted (WVR), Dungeon: …
  notes?: string;
}

interface DataPack {
  items: GearItem[];
}

// -----------------------------
// Built-in seed data (Lv 1–25 focus)
// -----------------------------

const BUILTIN: DataPack = {
  items: [
    // ---- GLADIATOR (GLA) 1–25 (vendor/crafted leaning) ----
    { id: "gla_wpn_1_weathered", name: "Weathered Shortsword", jobs: ["GLA"], slot: "Weapon", requiredLevel: 1, itemLevel: 1, stats: { STR: 1, VIT: 1 }, source: "Starting / Quest" },
    { id: "gla_wpn_5_bronze_gladius", name: "Bronze Gladius", jobs: ["GLA"], slot: "Weapon", requiredLevel: 5, itemLevel: 7, stats: { STR: 2, VIT: 2 }, source: "Vendor / Marketboard", notes: "Cheap and easy upgrade" },
    { id: "gla_off_5_bronze_hoplon", name: "Bronze Hoplon", jobs: ["GLA"], slot: "Offhand", requiredLevel: 5, itemLevel: 7, stats: { VIT: 2 }, source: "Vendor / Marketboard" },

    { id: "gla_head_10_bronze_sallet", name: "Bronze Sallet", jobs: ["GLA"], slot: "Head", requiredLevel: 10, itemLevel: 12, stats: { VIT: 3 }, source: "Vendor / Marketboard" },
    { id: "gla_body_10_bronze_cuirass", name: "Bronze Cuirass", jobs: ["GLA"], slot: "Body", requiredLevel: 10, itemLevel: 12, stats: { VIT: 3 }, source: "Vendor / Marketboard" },
    { id: "gla_hands_10_bronze_gauntlets", name: "Bronze Gauntlets", jobs: ["GLA"], slot: "Hands", requiredLevel: 10, itemLevel: 12, stats: { VIT: 3 }, source: "Vendor / Marketboard" },
    { id: "gla_legs_10_bronze_cuisses", name: "Bronze Cuisses", jobs: ["GLA"], slot: "Legs", requiredLevel: 10, itemLevel: 12, stats: { VIT: 3 }, source: "Vendor / Marketboard" },
    { id: "gla_feet_10_bronze_sabatons", name: "Bronze Sabatons", jobs: ["GLA"], slot: "Feet", requiredLevel: 10, itemLevel: 12, stats: { VIT: 3 }, source: "Vendor / Marketboard" },

    // Accessories (Fending equivalents) — usable by GLA
    { id: "fend_ear_10_copper", name: "Copper Earrings of Fending", jobs: ["GLA"], slot: "Ears", requiredLevel: 10, itemLevel: 12, stats: { VIT: 2 }, source: "Marketboard / Crafted (GSM)" },
    { id: "fend_neck_10_copper", name: "Copper Gorget of Fending", jobs: ["GLA"], slot: "Neck", requiredLevel: 10, itemLevel: 12, stats: { VIT: 2 }, source: "Marketboard / Crafted (GSM)" },
    { id: "fend_wrist_10_copper", name: "Copper Wristlets of Fending", jobs: ["GLA"], slot: "Wrist", requiredLevel: 10, itemLevel: 12, stats: { VIT: 2 }, source: "Marketboard / Crafted (GSM)" },
    { id: "fend_ring_10_copper", name: "Copper Ring of Fending", jobs: ["GLA"], slot: "Ring", requiredLevel: 10, itemLevel: 12, stats: { VIT: 2 }, source: "Marketboard / Crafted (GSM)" },

    // Optional illustrative dungeon piece (you can toggle off Practical to allow it)
    { id: "gla_body_15_plundered", name: "Plundered Cuirass", jobs: ["GLA"], slot: "Body", requiredLevel: 15, itemLevel: 19, stats: { VIT: 4 }, source: "Dungeon: Sastasha" },

    // ---- PUGILIST (PGL) 1–25 ----
    { id: "pgl_wpn_1_weathered", name: "Weathered Hora", jobs: ["PGL"], slot: "Weapon", requiredLevel: 1, itemLevel: 1, stats: { STR: 1, DEX: 1 }, source: "Starting / Quest" },
    { id: "pgl_wpn_8_bronze_knuckles", name: "Bronze Knuckles", jobs: ["PGL"], slot: "Weapon", requiredLevel: 8, itemLevel: 9, stats: { STR: 2, DEX: 2 }, source: "Vendor / Marketboard" },
    { id: "str_head_12_hempen", name: "Hempen Coif of Striking", jobs: ["PGL"], slot: "Head", requiredLevel: 12, itemLevel: 14, stats: { STR: 2, DH: 1 }, source: "Vendor / Marketboard" },

    // ---- THAUMATURGE (THM) 1–25 ----
    { id: "thm_wpn_1_weathered", name: "Weathered Cane", jobs: ["THM"], slot: "Weapon", requiredLevel: 1, itemLevel: 1, stats: { INT: 1, VIT: 1 }, source: "Starting / Quest" },
    { id: "thm_wpn_8_ash_wand", name: "Ash Wand", jobs: ["THM"], slot: "Weapon", requiredLevel: 8, itemLevel: 9, stats: { INT: 2, VIT: 1 }, source: "Vendor / Marketboard" },
    { id: "thm_head_12_hempen", name: "Hempen Hat of Casting", jobs: ["THM"], slot: "Head", requiredLevel: 12, itemLevel: 14, stats: { INT: 2, CRT: 1 }, source: "Vendor / Marketboard" },

    // ---- MINER (MIN) 1–25 ----
    { id: "min_tool_1_weathered", name: "Weathered Pickaxe", jobs: ["MIN"], slot: "Weapon", requiredLevel: 1, itemLevel: 1, stats: {}, source: "Starting / Quest", notes: "Primary tool" },
    { id: "min_tool_10_bronze", name: "Bronze Pickaxe", jobs: ["MIN"], slot: "Weapon", requiredLevel: 10, itemLevel: 12, stats: {}, source: "Vendor / Marketboard", notes: "Primary tool" },
    { id: "min_head_10_initiates", name: "Initiate's Headgear", jobs: ["MIN"], slot: "Head", requiredLevel: 10, itemLevel: 12, stats: {}, source: "Vendor / Marketboard" },

    // ---- Generic early accessories for multiple jobs (you can clone/edit) ----
    { id: "dps_ring_10_copper", name: "Copper Ring of Slaying", jobs: ["PGL"], slot: "Ring", requiredLevel: 10, itemLevel: 12, stats: { STR: 2 }, source: "Marketboard / Crafted (GSM)" },
    { id: "cast_ring_10_copper", name: "Copper Ring of Casting", jobs: ["THM"], slot: "Ring", requiredLevel: 10, itemLevel: 12, stats: { INT: 2 }, source: "Marketboard / Crafted (GSM)" },
  ],
};

// -----------------------------
// Job metadata (classes; no roles)
// -----------------------------

const JOBS: { code: string; label: string }[] = [
  // Tanks (classes/jobs but treated individually)
  { code: "GLA", label: "Gladiator (PLD)" },
  { code: "MRD", label: "Marauder (WAR)" },
  { code: "DRK", label: "Dark Knight" },
  { code: "GNB", label: "Gunbreaker" },
  // Healers
  { code: "CNJ", label: "Conjurer (WHM)" },
  { code: "SCH", label: "Scholar" },
  { code: "AST", label: "Astrologian" },
  { code: "SGE", label: "Sage" },
  // Melee
  { code: "PGL", label: "Pugilist (MNK)" },
  { code: "LNC", label: "Lancer (DRG)" },
  { code: "ROG", label: "Rogue (NIN)" },
  { code: "SAM", label: "Samurai" },
  { code: "RPR", label: "Reaper" },
  { code: "VPR", label: "Viper" },
  // Ranged
  { code: "ARC", label: "Archer (BRD)" },
  { code: "MCH", label: "Machinist" },
  { code: "DNC", label: "Dancer" },
  // Caster
  { code: "THM", label: "Thaumaturge (BLM)" },
  { code: "ACN", label: "Arcanist (SMN/SCH)" },
  { code: "RDM", label: "Red Mage" },
  { code: "BLU", label: "Blue Mage" },
  // Gatherers
  { code: "MIN", label: "Miner" },
  { code: "BTN", label: "Botanist" },
  { code: "FSH", label: "Fisher" },
  // Crafters
  { code: "GSM", label: "Goldsmith" },
  { code: "BSM", label: "Blacksmith" },
  { code: "ARM", label: "Armorer" },
  { code: "WVR", label: "Weaver" },
  { code: "LTW", label: "Leatherworker" },
  { code: "CRP", label: "Carpenter" },
  { code: "ALC", label: "Alchemist" },
  { code: "CUL", label: "Culinarian" },
];

const SLOTS: Slot[] = ["Weapon", "Offhand", "Head", "Body", "Hands", "Legs", "Feet", "Ears", "Neck", "Wrist", "Ring"];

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

function hasDolMainStat(it?: GearItem) {
  const s = (it?.stats as any) || {};
  // Gathering or Perception > 0 makes it a meaningful DoL accessory
  return (Number(s.Gathering) > 0) || (Number(s.Perception) > 0);
}

// Accessory filter for DoL: hide if it's an accessory and has no Gathering/Perception
function isStatlessDolAccessory(it: GearItem, job: string) {
  return isDoL(job) && isAccessory(it.slot) && !hasDolMainStat(it);
}

function renderDolStats(it: GearItem | null | undefined, job: string) {
  if (!it || !["MIN","BTN","FSH"].includes(job)) return null;
  const s = it.stats as any || {};
  const bits = ["Gathering","Perception","GP"]
    .filter(k => Number(s[k]) > 0)
    .map(k => `${k}: ${s[k]}`);
  if (bits.length === 0) return null;
  return <div className="text-xs text-slate-500">{bits.join(" • ")}</div>;
}

// Weighted DoL score used to decide if an upgrade is *actually* better
function dolScore(it: GearItem | null | undefined, job: string) {
  if (!it || !isDoL(job)) return 0;
  const s = (it.stats as any) || {};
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
function renderDolDelta(curr: GearItem | null | undefined, next: GearItem | null | undefined, job: string) {
  if (!["MIN","BTN","FSH"].includes(job) || !next) return null;
  const cs = (curr?.stats as any) || {};
  const ns = (next?.stats as any) || {};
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

function scoreItemForJob(item: GearItem, job: string) {
  // base: item level dominates when stats are missing
  let score = item.itemLevel * 1000;

  // generic tie-break: keep your existing per-job prefs but give them some lift
  const prefs = JOB_PREFS[job] || [];
  prefs.forEach((k, i) => {
    const v = (item.stats as any)?.[k] ?? 0;
    score += v * (60 - i * 10); // slightly higher than before
  });

  // ----- Strong DoL weighting -----
  const isDoL = job === "MIN" || job === "BTN" || job === "FSH";

  if (isDoL) {
    // per-DoL weights (tweak to taste)
    // Miner/Botanist: Gathering > Perception, Fisher: Perception > Gathering
    const W = (job === "FSH")
      ? { Gathering: 40, Perception: 80, GP: 25 }   // FSH: perception matters a lot
      : { Gathering: 80, Perception: 50, GP: 25 };  // MIN/BTN

    const g = (item.stats as any)?.Gathering ?? 0;
    const p = (item.stats as any)?.Perception ?? 0;
    const gp = (item.stats as any)?.GP ?? 0;

    score += g * W.Gathering + p * W.Perception + gp * W.GP;

    // if none of the DoL stats appear, gently penalize so statted tools bubble up
    if (g === 0 && p === 0 && gp === 0) score -= 150;
  }

  return score;
}

function recommendForJobLevel(
  data: DataPack,
  job: string,
  level: number,
  practicalOnly: boolean,
  craftedOnly: boolean,
    hideStatlessDolAccessories: boolean

) {
  const recs: Record<Slot, GearItem | null> =
    Object.fromEntries(SLOTS.map((s) => [s, null])) as any;

  for (const slot of SLOTS) {
    const candidates = data.items.filter((it) =>
      it.slot === slot &&
      it.requiredLevel <= level &&
      matchesJob(it, job) &&
      (!practicalOnly || isPractical(it.source ?? "")) &&
      (!craftedOnly   || isCrafted(it.source)) &&
            (!hideStatlessDolAccessories || !isStatlessDolAccessory(it, job))

    );

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => scoreItemForJob(b, job) - scoreItemForJob(a, job));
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
  current: Record<Slot, GearItem | null>
) {
  const result: Partial<Record<Slot, { level: number; item: GearItem }>> = {};

  for (const slot of SLOTS) {
    const curr = current[slot];
    let best: { level: number; item: GearItem } | undefined;

    const currDol = isDoL(job) ? dolScore(curr, job) : 0;

    for (let L = level + 1; L <= 100; L++) {
      const cands = data.items.filter((it) =>
        it.slot === slot &&
        it.requiredLevel <= L &&
        matchesJob(it, job) &&
        (!practicalOnly || isPractical(it.source ?? "")) &&
        (!craftedOnly   || isCrafted(it.source)) &&
        (!hideStatlessDolAccessories || !isStatlessDolAccessory(it, job))
      );

      if (cands.length === 0) continue;
      cands.sort((a, b) => scoreItemForJob(b, job) - scoreItemForJob(a, job));
      const top = cands[0];

      // For DoL: accept only if the DoL stat score is *better* than current
      if (isDoL(job)) {
        const topDol = dolScore(top, job);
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
  const [data, setData] = useState<DataPack>(() => {
    const saved = localStorage.getItem("ffxiv_gearpack_jobs");
    return saved ? JSON.parse(saved) : BUILTIN;
    });

  const [job, setJob] = useState<string>("GLA");
  const [level, setLevel] = useState<number>(14);
  const [practicalOnly, setPracticalOnly] = useState<boolean>(true);

  // state
const [craftedOnly, setCraftedOnly] = useState<boolean>(false);

const [hideStatlessDolAccessories, setHideStatlessDolAccessories] = useState<boolean>(true);

// helper


  useEffect(() => {
    localStorage.setItem("ffxiv_gearpack_jobs", JSON.stringify(data));
  }, [data]);

  useEffect(() => {
  setHideStatlessDolAccessories(job === "MIN" || job === "BTN" || job === "FSH");
}, [job]);

const recs = useMemo(
  () => recommendForJobLevel(
    data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories
  ),
  [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories]
);

const upcoming = useMemo(
  () => nextUpgrades(
    data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, recs
  ),
  [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, recs]
);
  // ---- Add Item Form state
  const [newItem, setNewItem] = useState<Partial<GearItem>>({ jobs: [], stats: {} });

  function exportJSON() {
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
      source: newItem.source || "Unknown",
      notes: newItem.notes || "",
    };
    setData((prev) => ({ items: [...prev.items, item] }));
    setNewItem({ jobs: [], stats: {} });
  }

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 p-4 md:p-6">
      <div className="max-w-6xl mx-auto">
        <header className="mb-4 md:mb-6">
          <h1 className="text-2xl md:text-3xl font-bold">FFXIV Retainer Gear Planner (Lv 1–25 focus)</h1>
          <p className="text-slate-600">Pick a <span className="font-semibold">job</span> and <span className="font-semibold">level</span>; we recommend one item per slot using simple job-aware scoring. Toggle <span className="font-semibold">Practical</span> to exclude dungeon/raid drops.</p>
        </header>

        {/* Controls */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 md:gap-4 items-end mb-4">
          <div className="flex flex-col">
            <label className="text-sm font-semibold mb-1">Job</label>
            <select className="border rounded-xl px-3 py-2 bg-white" value={job} onChange={(e) => setJob(e.target.value)}>
              {JOBS.map((j) => (
                <option key={j.code} value={j.code}>{j.label}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col">
            <label className="text-sm font-semibold mb-1">Level: {level}</label>
            <input type="range" min={1} max={100} value={level} onChange={(e) => setLevel(Number(e.target.value))} />
          </div>

          <div className="flex items-center gap-2">
            <input id="practical" type="checkbox" className="h-4 w-4" checked={practicalOnly} onChange={(e) => setPracticalOnly(e.target.checked)} />
            <label htmlFor="practical" className="text-sm font-semibold">Practical only</label>
          </div>
<div className="flex items-center gap-2">
  <input id="craftedOnly" type="checkbox" className="h-4 w-4"
         checked={craftedOnly}
         onChange={(e) => setCraftedOnly(e.target.checked)} />
  <label htmlFor="craftedOnly" className="text-sm font-semibold">Crafted only</label>
</div>
<div className="flex items-center gap-2">
  <input
    id="dolStatless"
    type="checkbox"
    className="h-4 w-4"
    checked={hideStatlessDolAccessories}
    onChange={(e) => setHideStatlessDolAccessories(e.target.checked)}
  />
  <label htmlFor="dolStatless" className="text-sm font-semibold">
    Hide stat-less accessories (DoL)
  </label>
</div>
          <div className="flex gap-2">
            <button onClick={exportJSON} className="px-3 py-2 rounded-xl bg-slate-900 text-white shadow">Export JSON</button>
            <label className="px-3 py-2 rounded-xl bg-white border shadow cursor-pointer">
              Import JSON
              <input type="file" accept="application/json" className="hidden" onChange={importJSON} />
            </label>
          </div>
        </div>

        {/* Recommendations table */}
        <div className="overflow-x-auto rounded-2xl border bg-white shadow">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="bg-slate-100 text-left">
                <th className="p-3 font-semibold">Slot</th>
                <th className="p-3 font-semibold">Recommended Item</th>
                <th className="p-3 font-semibold">iLvl</th>
                <th className="p-3 font-semibold">Req Lv</th>
                <th className="p-3 font-semibold">Source</th>
                <th className="p-3 font-semibold">Notes</th>
                <th className="p-3 font-semibold">Next Upgrade</th>
              </tr>
            </thead>
            <tbody>
              {SLOTS.map((slot) => {
                const item = recs[slot];
                const up = (upcoming as any)[slot] as { level: number; item: GearItem } | undefined;
                return (
                  <tr key={slot} className="border-t">
                    <td className="p-3 font-semibold">{slot}</td>
                    <td className="p-3">
                      {item ? (
                        <div>
                          <div className="font-medium">{item.name}</div>
                          <div className="text-slate-500 text-xs">{(item.jobs?.length ? item.jobs.join(", ") : "")}</div>
{renderDolStats(item, job)}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-3">{item?.itemLevel ?? "—"}</td>
                    <td className="p-3">{item?.requiredLevel ?? "—"}</td>
                    <td className="p-3">{item?.source ?? "—"}</td>
                    <td className="p-3">{item?.notes ?? ""}</td>
                    <td className="p-3">
                      {up ? (
                        <div>
                          <div className="text-xs text-slate-500">Lv {up.level}</div>
                          <div className="font-medium">{up.item.name}</div>
                          <div className="text-xs text-slate-500">i{up.item.itemLevel} • {up.item.source}</div>
                          {renderDolStats(up.item, job)}
                          {renderDolDelta(item, up.item, job)}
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

        {/* Quick Add Item */}
        <section className="mt-6">
          <h2 className="text-xl font-bold mb-2">Add Item (quick)</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input className="border rounded-xl px-3 py-2" placeholder="Name" value={newItem.name || ""} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} />
            <select className="border rounded-xl px-3 py-2" value={newItem.slot as any || "Head"} onChange={(e) => setNewItem({ ...newItem, slot: e.target.value as Slot })}>
              {SLOTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input className="border rounded-xl px-3 py-2" type="number" placeholder="Req Lv" value={newItem.requiredLevel as any || ""} onChange={(e) => setNewItem({ ...newItem, requiredLevel: Number(e.target.value) })} />
            <input className="border rounded-xl px-3 py-2" type="number" placeholder="Item Lv" value={newItem.itemLevel as any || ""} onChange={(e) => setNewItem({ ...newItem, itemLevel: Number(e.target.value) })} />
            <input className="border rounded-xl px-3 py-2" placeholder="Jobs (comma codes)" value={(newItem.jobs as string[] | undefined)?.join(", ") || ""} onChange={(e) => setNewItem({ ...newItem, jobs: e.target.value.split(",").map(s=>s.trim()).filter(Boolean) })} />
            <input className="border rounded-xl px-3 py-2 md:col-span-2" placeholder="Source" value={newItem.source || ""} onChange={(e) => setNewItem({ ...newItem, source: e.target.value })} />
            <input className="border rounded-xl px-3 py-2 md:col-span-3" placeholder="Notes" value={newItem.notes || ""} onChange={(e) => setNewItem({ ...newItem, notes: e.target.value })} />
            <button onClick={addItem} className="px-4 py-2 rounded-xl bg-emerald-600 text-white shadow">Add</button>
          </div>
        </section>

        {/* Dataset peek */}
        <details className="mt-6">
          <summary className="cursor-pointer select-none font-semibold">Peek data (debug)</summary>
          <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl overflow-x-auto text-xs">{JSON.stringify(data, null, 2)}</pre>
        </details>

        <footer className="mt-8 text-xs text-slate-500">
          Made for Eric · Local storage; use Import/Export to move your pack.
        </footer>
      </div>
    </div>
  );
}
