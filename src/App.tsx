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

// -----------------------------
// Built-in dataset (lazy-loaded from JSON)
// -----------------------------

const DATASET_URL = `${import.meta.env.BASE_URL}retainer_gear_from_api-stats.json`;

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

function usingHqStats(it: GearItem | null | undefined, assumeHQ: boolean) {
  if (!assumeHQ || !it?.hqStats) return false;
  return Object.keys(it.hqStats).length > 0;
}

function activeStats(it: GearItem | null | undefined, assumeHQ: boolean) {
  if (!it) return {} as Record<string, number>;
  const base = (it.stats ?? {}) as Record<string, number>;
  if (!usingHqStats(it, assumeHQ)) return base;
  return (it.hqStats ?? {}) as Record<string, number>;
}

function hasDolMainStat(it: GearItem | null | undefined, assumeHQ: boolean) {
  const s = activeStats(it, assumeHQ);
  // Gathering or Perception > 0 makes it a meaningful DoL accessory
  return (Number(s.Gathering) > 0) || (Number(s.Perception) > 0);
}

// Accessory filter for DoL: hide if it's an accessory and has no Gathering/Perception
function isStatlessDolAccessory(it: GearItem, job: string, assumeHQ: boolean) {
  return isDoL(job) && isAccessory(it.slot) && !hasDolMainStat(it, assumeHQ);
}

function renderDolStats(it: GearItem | null | undefined, job: string, assumeHQ: boolean) {
  if (!it || !["MIN","BTN","FSH"].includes(job)) return null;
  const s = activeStats(it, assumeHQ) as any;
  const bits = ["Gathering","Perception","GP"]
    .filter(k => Number(s[k]) > 0)
    .map(k => `${k}: ${s[k]}`);
  if (bits.length === 0) return null;
  return <div className="text-xs text-slate-500">{bits.join(" • ")}</div>;
}

function renderHqChip(it: GearItem | null | undefined, assumeHQ: boolean) {
  if (!usingHqStats(it, assumeHQ)) return null;
  return (
    <div className="mt-1 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
      HQ stats
    </div>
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
function renderDolDelta(curr: GearItem | null | undefined, next: GearItem | null | undefined, job: string, assumeHQ: boolean) {
  if (!["MIN","BTN","FSH"].includes(job) || !next) return null;
  const cs = activeStats(curr, assumeHQ) as any;
  const ns = activeStats(next, assumeHQ) as any;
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
  // base: item level dominates when stats are missing
  let score = item.itemLevel * 1000;

  // generic tie-break: keep your existing per-job prefs but give them some lift
  const prefs = JOB_PREFS[job] || [];
  const stats = activeStats(item, assumeHQ) as any;
  prefs.forEach((k, i) => {
    const v = stats?.[k] ?? 0;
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

    const g = stats?.Gathering ?? 0;
    const p = stats?.Perception ?? 0;
    const gp = stats?.GP ?? 0;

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
  hideStatlessDolAccessories: boolean,
  assumeHQ: boolean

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
  current: Record<Slot, GearItem | null>
) {
  const result: Partial<Record<Slot, { level: number; item: GearItem }>> = {};

  for (const slot of SLOTS) {
    const curr = current[slot];
    let best: { level: number; item: GearItem } | undefined;

    const currDol = isDoL(job) ? dolScore(curr, job, assumeHQ) : 0;

    for (let L = level + 1; L <= 100; L++) {
      const cands = data.items.filter((it) =>
        it.slot === slot &&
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

  const [job, setJob] = useState<string>("GLA");
  const [level, setLevel] = useState<number>(14);
  const [practicalOnly, setPracticalOnly] = useState<boolean>(true);
  const [craftedOnly, setCraftedOnly] = useState<boolean>(false);
  const [hideStatlessDolAccessories, setHideStatlessDolAccessories] = useState<boolean>(true);
  const [assumeHQ, setAssumeHQ] = useState<boolean>(false);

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
    if (!data || isLoading || (loadError && data.items.length === 0)) return;
    localStorage.setItem("ffxiv_gearpack_jobs", JSON.stringify(data));
  }, [data, isLoading, loadError]);

  useEffect(() => {
    setHideStatlessDolAccessories(job === "MIN" || job === "BTN" || job === "FSH");
  }, [job]);

  const recs = useMemo(() => {
    if (!data) {
      return Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<Slot, GearItem | null>;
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
      recs,
    );
  }, [data, job, level, practicalOnly, craftedOnly, hideStatlessDolAccessories, assumeHQ, recs]);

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
            <input
              id="practical"
              type="checkbox"
              className="h-4 w-4"
              checked={practicalOnly}
              onChange={(e) => setPracticalOnly(e.target.checked)}
            />
            <label htmlFor="practical" className="text-sm font-semibold">Practical only</label>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="craftedOnly"
              type="checkbox"
              className="h-4 w-4"
              checked={craftedOnly}
              onChange={(e) => setCraftedOnly(e.target.checked)}
            />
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
          <div className="flex items-center gap-2">
            <input
              id="assumeHq"
              type="checkbox"
              className="h-4 w-4"
              checked={assumeHQ}
              onChange={(e) => setAssumeHQ(e.target.checked)}
            />
            <label htmlFor="assumeHq" className="text-sm font-semibold">Assume HQ stats when available</label>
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
                          {renderDolStats(item, job, assumeHQ)}
                          {renderHqChip(item, assumeHQ)}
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
                          {renderDolStats(up.item, job, assumeHQ)}
                          {renderHqChip(up.item, assumeHQ)}
                          {renderDolDelta(item, up.item, job, assumeHQ)}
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
