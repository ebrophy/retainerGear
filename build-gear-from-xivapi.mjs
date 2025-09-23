#!/usr/bin/env node
// build-gear-from-xivapi.mjs
// Usage:
//   node build-gear-from-xivapi.mjs --maxLevel=25 --jobs=GLA,MRD,PGL,LNC,ARC,ROG,CNJ,THM,ACN,MIN,BTN,FSH --outfile=retainer_gear_from_api.json

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const RETAINER_CLASS_CODES = [
  "GLA", "MRD", "PGL", "LNC", "ARC", "ROG",
  "CNJ", "THM", "ACN",
  "MIN", "BTN", "FSH",
];

// ---------- CLI ----------
const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const [k, v] = a.startsWith("--") ? a.slice(2).split("=") : [a, true];
    return [k, v === undefined ? true : v];
  })
);

const MAX_LEVEL = Number(args.maxLevel ?? 25);
const OUTFILE   = String(args.outfile ?? `retainer_gear_from_api.json`);
const JOB_ARG   = args.jobs ?? RETAINER_CLASS_CODES.join(",");
const parsedJobs = String(JOB_ARG)
  .split(",")
  .map((s) => s.trim().toUpperCase())
  .filter((code) => RETAINER_CLASS_CODES.includes(code));
const JOBS_WANTED = parsedJobs.length > 0 ? parsedJobs : [...RETAINER_CLASS_CODES];

// ---------- Job mapping ----------
const TOK_TO_CODES = {
  // Base classes and job aliases (retainer-eligible only)
  GLA:["GLA"], GLADIATOR:["GLA"], PLD:["GLA"], PALADIN:["GLA"],
  MRD:["MRD"], MARAUDER:["MRD"], WAR:["MRD"], WARRIOR:["MRD"],
  PGL:["PGL"], PUGILIST:["PGL"], MNK:["PGL"], MONK:["PGL"],
  LNC:["LNC"], LANCER:["LNC"], DRG:["LNC"], DRAGOON:["LNC"],
  ARC:["ARC"], ARCHER:["ARC"], BRD:["ARC"], BARD:["ARC"],
  ROG:["ROG"], ROGUE:["ROG"], NIN:["ROG"], NINJA:["ROG"],
  CNJ:["CNJ"], CONJURER:["CNJ"], WHM:["CNJ"],
  THM:["THM"], THAUMATURGE:["THM"], BLM:["THM"],
  ACN:["ACN"], ARCANIST:["ACN"], SMN:["ACN"], SUMMONER:["ACN"], SCH:["ACN"], SCHOLAR:["ACN"],
  MIN:["MIN"], MINER:["MIN"],
  BTN:["BTN"], BOTANIST:["BTN"],
  FSH:["FSH"], FISHER:["FSH"],
  // Role/gear buckets
  TANK:["GLA","MRD"],
  HEALER:["CNJ","ACN"], HEALING:["CNJ","ACN"],
  CASTER:["THM","ACN"], CASTING:["THM","ACN"],
  MELEE:["PGL","LNC","ROG"],
  MAIMING:["LNC"], STRIKING:["PGL"], SCOUTING:["ROG"], AIMING:["ARC"], SLAYING:["PGL","LNC","ROG"],
  RANGED:["ARC"],
  // Gathering buckets
  GATHERING:["MIN","BTN","FSH"],
  MINING:["MIN"],
  FISHING:["FSH"],
  DOW:["GLA","PGL","MRD","LNC","ARC","ROG"],
  DOM:["CNJ","THM","ACN"],
  DOL:["MIN","BTN","FSH"],
  ALL:[...RETAINER_CLASS_CODES],
};

const PHRASE_TO_CODES = [
  [/WHITE[\s-]*MAGE/, ["CNJ"]],
  [/BLACK[\s-]*MAGE/, ["THM"]],
  [/SUMMONER/, ["ACN"]],
  [/SCHOLAR/, ["ACN"]],
  [/PALADIN/, ["GLA"]],
  [/WARRIOR/, ["MRD"]],
  [/MONK/, ["PGL"]],
  [/DRAGOON/, ["LNC"]],
  [/BARD/, ["ARC"]],
  [/NINJA/, ["ROG"]],
];

function jobsFromCategory(catName) {
  if (!catName) return [];
  const raw = String(catName).toUpperCase();
  const out = new Set();

  // tokenise (e.g., "PLD WAR DRK GNB")
  const tokens = raw.split(/[^A-Z]+/).filter(Boolean);
  for (const t of tokens) if (TOK_TO_CODES[t]) TOK_TO_CODES[t].forEach(j => out.add(j));

  if (/DISCIPLES?\s+OF\s+THE\s+LAND/.test(raw)) TOK_TO_CODES.DOL.forEach(j => out.add(j));
  if (/DISCIPLES?\s+OF\s+WAR/.test(raw))       TOK_TO_CODES.DOW.forEach(j => out.add(j));
  if (/DISCIPLES?\s+OF\s+MAGIC/.test(raw))     TOK_TO_CODES.DOM.forEach(j => out.add(j));
  if (/ALL\s+CLASSES|ALL\s+JOBS/.test(raw))    TOK_TO_CODES.ALL.forEach(j => out.add(j));

  for (const [regex, codes] of PHRASE_TO_CODES) {
    if (regex.test(raw)) codes.forEach(code => out.add(code));
  }

  return [...out].filter(j => JOBS_WANTED.includes(j));
}

// ---------- Slot mapping ----------
const SLOT_MAP = new Map([
  ["Head","Head"], ["Body","Body"], ["Hands","Hands"], ["Legs","Legs"], ["Feet","Feet"],
  ["Earrings","Ears"], ["Necklace","Neck"], ["Bracelets","Wrist"], ["Ring","Ring"],
  ["Off Hand","Offhand"], ["Shield","Offhand"],
  ["Main Hand","Weapon"], ["One-Handed","Weapon"], ["Tool","Weapon"],

  // Job/gatherer specifics that often appear on ItemUICategory
  ["Gladiator's Arm","Weapon"],
  ["Pugilist's Arm","Weapon"],
  ["Thaumaturge's Arm","Weapon"],
  ["Miner's Primary Tool","Weapon"],
  ["Miner's Secondary Tool","Offhand"],
  ["Botanist's Primary Tool","Weapon"],
  ["Botanist's Secondary Tool","Offhand"],
  ["Fisher's Primary Tool","Weapon"],
]);

// Normalize Unicode punctuation/dashes for robust matching
function normalizeLabel(s) {
  if (!s) return s;
  return String(s)
    .normalize("NFKD")
    .replace(/[’‘]/g, "'")   // curly → straight apostrophes
    .replace(/[–—]/g, "-")   // en/em dashes → hyphen
    .trim();
}

function mapSlotByName(name) {
  if (!name) return null;

  const raw = normalizeLabel(name);
  // exact table first (after normalization)
  const exact = SLOT_MAP.get(raw);
  if (exact) return exact;

  const lower = raw.toLowerCase();

  // *** Prefer specific patterns BEFORE the generic "tool" catch ***
  // Secondary tool → Offhand (covers "Miner's Secondary Tool", "Botanist's Secondary Tool", etc.)
  if (/\bsecondary tool\b/i.test(lower)) return "Offhand";

  // Specific keywords for DoL offhands
  if (/\bsledgehammer\b/i.test(lower)) return "Offhand";  // MIN offhand
  if (/\bscythe\b/i.test(lower)) return "Offhand";        // BTN offhand

  // Primary tool → Weapon
  if (/\bprimary tool\b/i.test(lower)) return "Weapon";

  // Shields / off hand (some UICategories/SearchCategories say these directly)
  if (/shield|off hand/i.test(lower)) return "Offhand";

  // Accessories
  if (/earrings?/i.test(lower)) return "Ears";
  if (/bracelets?/i.test(lower)) return "Wrist";
  if (/necklaces?/i.test(lower) || /\bneck\b/i.test(lower)) return "Neck";
  if (/rings?/i.test(lower)) return "Ring";

  // Weapons/arms/tools (generic LAST)
  if (/gladiator.*arm|pugilist.*arm|thaumaturge.*arm/i.test(lower)) return "Weapon";
  if (/\b(main hand|one-?handed|tool)\b/i.test(lower)) return "Weapon";

  return null;
}


function mapSlot(r) {
  // Try EquipSlotCategory first
  let s = mapSlotByName(r?.EquipSlotCategory?.Name);
  if (s) return s;
  // Then try ItemSearchCategory
  s = mapSlotByName(r?.ItemSearchCategory?.Name);
  if (s) return s;
  // Then try ItemUICategory
  s = mapSlotByName(r?.ItemUICategory?.Name);
  if (s) return s;
  return null;
}

// ---------- Fetch helpers ----------
const BASE = "https://xivapi.com";

async function fetchJson(url, tries = 4, delayMs = 400) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { "Accept": "application/json", "User-Agent": "gear-planner" } });
    if (res.ok) return res.json();
    if (res.status >= 500 && res.status < 600 && i < tries - 1) {
      await new Promise(r => setTimeout(r, delayMs * Math.pow(2, i)));
      continue;
    }
    const txt = await res.text();
    throw new Error(`XIVAPI HTTP ${res.status}: ${txt.slice(0,200)}`);
  }
  throw new Error(`XIVAPI failed after ${tries} attempts`);
}

async function* itemPages(limit = 300) {
  let page = 1;
  while (true) {
    const u = new URL(`${BASE}/item`);
    u.searchParams.set("limit", String(limit));
    u.searchParams.set("page", String(page));
    u.searchParams.set("columns", [
  "ID","Name","LevelEquip","LevelItem",
  "ClassJobCategory.Name","EquipSlotCategory.Name",
  "ItemSearchCategory.Name","ItemUICategory.Name",
  "CanBeHq",

  // Base params (normal)
  "BaseParam0.Name","BaseParamValue0","BaseParamValue0HQ",
  "BaseParam1.Name","BaseParamValue1","BaseParamValue1HQ",
  "BaseParam2.Name","BaseParamValue2","BaseParamValue2HQ",
  "BaseParam3.Name","BaseParamValue3","BaseParamValue3HQ",
  "BaseParam4.Name","BaseParamValue4","BaseParamValue4HQ",
  "BaseParam5.Name","BaseParamValue5","BaseParamValue5HQ",
  "BaseParam6.Name","BaseParamValue6","BaseParamValue6HQ",
  "BaseParam7.Name","BaseParamValue7","BaseParamValue7HQ",
  "BaseParam8.Name","BaseParamValue8","BaseParamValue8HQ",
  "BaseParam9.Name","BaseParamValue9","BaseParamValue9HQ",

  // Special params (some DoL pieces use these)
  "BaseParamSpecial0.Name","BaseParamValueSpecial0","BaseParamValueSpecial0HQ",
  "BaseParamSpecial1.Name","BaseParamValueSpecial1","BaseParamValueSpecial1HQ",
  "BaseParamSpecial2.Name","BaseParamValueSpecial2","BaseParamValueSpecial2HQ",
  "BaseParamSpecial3.Name","BaseParamValueSpecial3","BaseParamValueSpecial3HQ",
  "BaseParamSpecial4.Name","BaseParamValueSpecial4","BaseParamValueSpecial4HQ",
  "BaseParamSpecial5.Name","BaseParamValueSpecial5","BaseParamValueSpecial5HQ",
  "Stats",
].join(","));
    const j = await fetchJson(u.toString());
    yield j?.Results ?? [];
    const next = j?.Pagination?.PageNext;
    if (!next) break;
    page = next;
  }
}

// ---------- Stats extraction ----------
const BASE_PARAM_NAME_MAP = new Map([
  ["STRENGTH", "STR"],
  ["DEXTERITY", "DEX"],
  ["VITALITY", "VIT"],
  ["INTELLIGENCE", "INT"],
  ["MIND", "MND"],
  ["CRITICAL HIT", "CRT"],
  ["CRITICALHIT", "CRT"],
  ["CRITICAL HIT RATE", "CRT"],
  ["CRITICALHITRATE", "CRT"],
  ["DETERMINATION", "DET"],
  ["DIRECT HIT RATE", "DH"],
  ["DIRECTHITRATE", "DH"],
  ["SKILL SPEED", "SKS"],
  ["SKILLSPEED", "SKS"],
  ["SPELL SPEED", "SPS"],
  ["SPELLSPEED", "SPS"],
  ["TENACITY", "TEN"],
  ["PIETY", "PIE"],
  ["GATHERING", "Gathering"],
  ["PERCEPTION", "Perception"],
  ["GP", "GP"],
  ["PHYSICAL DAMAGE", "Physical Damage"],
  ["PHYSICALDAMAGE", "Physical Damage"],
  ["MAGIC DAMAGE", "Magic Damage"],
  ["MAGICDAMAGE", "Magic Damage"],
  ["CRAFTSMANSHIP", "Craftsmanship"],
  ["CONTROL", "Control"],
  ["CP", "CP"],
  ["DEFENSE", "Defense"],
  ["MAGIC DEFENSE", "MagicDefense"],
  ["MAGICDEFENSE", "MagicDefense"],
]);

function canonicalBaseParamName(name) {
  if (!name) return null;
  const normalized = String(name).trim();
  if (!normalized) return null;
  const upper = normalized.toUpperCase();
  if (BASE_PARAM_NAME_MAP.has(upper)) return BASE_PARAM_NAME_MAP.get(upper);
  return normalized;
}

function applyStat(target, key, value) {
  if (!key) return;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return;
  const prev = target[key];
  if (prev === undefined || num > prev) target[key] = num;
}

function extractStatsFromBaseParams(r) {
  const stats = {};
  const hqStats = {};

  for (let i = 0; i <= 9; i++) {
    const key = canonicalBaseParamName(r?.[`BaseParam${i}`]?.Name);
    if (!key) continue;
    applyStat(stats, key, r?.[`BaseParamValue${i}`]);
    applyStat(hqStats, key, r?.[`BaseParamValue${i}HQ`]);
  }

  // special slots (often where DoL stats live)
  for (let i = 0; i <= 5; i++) {
    const key = canonicalBaseParamName(r?.[`BaseParamSpecial${i}`]?.Name);
    if (!key) continue;
    applyStat(stats, key, r?.[`BaseParamValueSpecial${i}`]);
    applyStat(hqStats, key, r?.[`BaseParamValueSpecial${i}HQ`]);
  }

  if (r?.Stats && typeof r.Stats === "object" && !Array.isArray(r.Stats)) {
    for (const [rawName, payload] of Object.entries(r.Stats)) {
      if (payload === null || payload === false) continue;
      const key = canonicalBaseParamName(rawName);
      if (!key) continue;
      const data = (payload && typeof payload === "object") ? payload : { NQ: payload };
      applyStat(stats, key, data?.NQ ?? data?.Value ?? data?.value ?? data?.nq);
      applyStat(hqStats, key, data?.HQ ?? data?.ValueHQ ?? data?.valuehq ?? data?.hq);
    }
  }

  // prune HQ stats that do not improve on NQ
  for (const [key, val] of Object.entries(hqStats)) {
    const base = stats[key] ?? 0;
    if (!(val > base)) delete hqStats[key];
  }

  return { stats, hqStats };
}

function toAppItems(results, dbg) {
  const items = [];
  for (const r of results) {
    const req = Number(r.LevelEquip ?? 0);
    if (!req || req < 1 || req > MAX_LEVEL) { dbg.outOfLevel++; continue; }

    const slot = mapSlot(r);
    if (!slot) { dbg.noSlot++; continue; }

    const jobs = jobsFromCategory(r?.ClassJobCategory?.Name);
    if (jobs.length === 0) { dbg.noJob++; continue; }

    const ilvl = Number(r.LevelItem ?? 0);

    const { stats, hqStats } = extractStatsFromBaseParams(r);
    const canHq = Boolean(r?.CanBeHq);

    items.push({
      id: `xiv_${r.ID}`,
      name: r.Name,
      jobs,
      slot,
      requiredLevel: req,
      itemLevel: (Number.isFinite(ilvl) && ilvl > 0) ? ilvl : req,
      stats,  // <- now populated for DoL + combat stats
      ...(Object.keys(hqStats).length ? { hqStats } : {}),
      ...(canHq ? { canHq } : {}),
      source: r?.ItemSearchCategory?.Name ? String(r.ItemSearchCategory.Name) : "Vendor / Unknown",
    });
    dbg.kept++;
  }
  return items;
}

// --- Add to build-gear-from-xivapi.mjs ---
// after imports and helpers

async function fetchItemDetail(id) {
  const u = new URL(`https://xivapi.com/item/${id}`);
  // Pull only what we need
  u.searchParams.set("columns", [
    "ID",
    "Name",
    "Recipes.ID",
    "Recipes.ClassJob.ID",
    "GameContentLinks.InstanceContent",
    "InstanceContent.ID",
    "InstanceContent.Name",
    "ItemSearchCategory.Name",
    "ItemUICategory.Name",
  ].join(","));
  const res = await fetch(u.toString(), { headers: { "Accept":"application/json", "User-Agent":"gear-planner" } });
  if (!res.ok) return null;
  return res.json();
}



async function enrichSources(items, { batchSize = 50, delayMs = 80, dropDated = true } = {}) {
  // optional: remove "Dated " items from the list
  if (dropDated) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (typeof items[i].name === "string" && items[i].name.startsWith("Dated ")) {
        items.splice(i, 1);
      }
    }
  }

  const ids = items.map(it => Number(String(it.id).replace(/^xiv_/, ""))).filter(n => Number.isFinite(n));
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    // fetch sequentially to be gentle with the API (can parallelize if you want)
    for (const id of chunk) {
      try {
        const d = await fetchItemDetail(id);
        if (!d) continue;
        const src = inferSourceFromDetail(d);
        const idx = items.findIndex(it => Number(String(it.id).replace(/^xiv_/, "")) === id);
        if (idx >= 0) items[idx].source = src;
      } catch {}
      // tiny delay to avoid hammering
      if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    }
  }
  return items;
}

// ---- Bulk enrichment (fast) ----
async function fetchItemsBulk(idChunk) {
  const idsParam = idChunk.join(",");
  const u = new URL(`https://xivapi.com/item`);
  u.searchParams.set("ids", idsParam);
  u.searchParams.set("columns", [
  "ID","Name","LevelEquip","LevelItem",
  "ClassJobCategory.Name","EquipSlotCategory.Name",
  "ItemSearchCategory.Name","ItemUICategory.Name",
  "CanBeHq",

  // Base params (normal)
  "BaseParam0.Name","BaseParamValue0","BaseParamValue0HQ",
  "BaseParam1.Name","BaseParamValue1","BaseParamValue1HQ",
  "BaseParam2.Name","BaseParamValue2","BaseParamValue2HQ",
  "BaseParam3.Name","BaseParamValue3","BaseParamValue3HQ",
  "BaseParam4.Name","BaseParamValue4","BaseParamValue4HQ",
  "BaseParam5.Name","BaseParamValue5","BaseParamValue5HQ",
  "BaseParam6.Name","BaseParamValue6","BaseParamValue6HQ",
  "BaseParam7.Name","BaseParamValue7","BaseParamValue7HQ",
  "BaseParam8.Name","BaseParamValue8","BaseParamValue8HQ",
  "BaseParam9.Name","BaseParamValue9","BaseParamValue9HQ",

  // Special params (some DoL pieces use these)
  "BaseParamSpecial0.Name","BaseParamValueSpecial0","BaseParamValueSpecial0HQ",
  "BaseParamSpecial1.Name","BaseParamValueSpecial1","BaseParamValueSpecial1HQ",
  "BaseParamSpecial2.Name","BaseParamValueSpecial2","BaseParamValueSpecial2HQ",
  "BaseParamSpecial3.Name","BaseParamValueSpecial3","BaseParamValueSpecial3HQ",
  "BaseParamSpecial4.Name","BaseParamValueSpecial4","BaseParamValueSpecial4HQ",
  "BaseParamSpecial5.Name","BaseParamValueSpecial5","BaseParamValueSpecial5HQ",
  "Stats",
].join(","));
  const res = await fetch(u.toString(), { headers: { "Accept":"application/json", "User-Agent":"gear-planner" } });
  if (!res.ok) throw new Error(`XIVAPI HTTP ${res.status}`);
  const data = await res.json();
  // multi-ids returns either {Results: [...] } or an array depending on API rev; normalize:
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.Results)) return data.Results;
  // Some API versions return an object keyed by id:
  if (data && typeof data === "object") return Object.values(data);
  return [];
}

function inferSourceFromDetail(detail) {
  // Crafted?
  if (Array.isArray(detail?.Recipes) && detail.Recipes.length > 0) return "Crafted";
  // Dungeon / Instance?
  if (detail?.InstanceContent?.Name) return `Dungeon: ${detail.InstanceContent.Name}`;
  if (detail?.GameContentLinks?.InstanceContent) return "Dungeon: (Instance)";
  // Fallback to categories
  const sc = detail?.ItemSearchCategory?.Name;
  const uc = detail?.ItemUICategory?.Name;
  if (sc) return `Vendor / ${sc}`;
  if (uc) return `Vendor / ${uc}`;
  return "Vendor / Unknown";
}

async function enrichSourcesBulk(items, { batchSize = 100, dropDated = true, logEvery = 10 } = {}) {
  // Optionally drop ARR-1.0 legacy “Dated ” items
  if (dropDated) {
    for (let i = items.length - 1; i >= 0; i--) {
      const nm = items[i]?.name || "";
      if (typeof nm === "string" && nm.startsWith("Dated ")) items.splice(i, 1);
    }
  }
  const ids = items
    .map(it => Number(String(it.id).replace(/^xiv_/, "")))
    .filter(n => Number.isFinite(n));

  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    const details = await fetchItemsBulk(chunk);
    // Index by ID for quick assignment
    const byId = new Map(details.map(d => [d.ID, d]));
    for (const id of chunk) {
      const d = byId.get(id);
      if (!d) continue;
      const src = inferSourceFromDetail(d);
      const idx = items.findIndex(it => Number(String(it.id).replace(/^xiv_/, "")) === id);
      if (idx >= 0) items[idx].source = src;
    }
    if ((i / batchSize) % logEvery === 0) {
      console.log(`Enriched ${Math.min(i + batchSize, ids.length)} / ${ids.length}`);
    }
  }
  // Ensure every item has a string source (so isPractical doesn’t crash)
  items.forEach(it => { if (typeof it.source !== "string") it.source = "Vendor / Unknown"; });
  return items;
}

// ===== Recipe-based Crafted detection (fast, one scan) =====

// Scan /recipe pages and build a Set of item IDs that are craftable (result items).
async function buildCraftedSet(targetItemIdSet, { limit = 300 } = {}) {
  const crafted = new Set();
  let page = 1;
  while (true) {
    const u = new URL("https://xivapi.com/recipe");
    u.searchParams.set("limit", String(limit));
    u.searchParams.set("page", String(page));
    u.searchParams.set("columns", [
      "ID",
      "ItemResultTargetID"
    ].join(","));

    const res = await fetch(u.toString(), { headers: { "Accept":"application/json", "User-Agent":"gear-planner" } });
    if (!res.ok) throw new Error(`/recipe HTTP ${res.status}`);
    const j = await res.json();
    const rows = j?.Results ?? [];

    for (const r of rows) {
      const rid = Number(r?.ItemResultTargetID);
      if (Number.isFinite(rid) && targetItemIdSet.has(rid)) {
        crafted.add(rid);
      }
    }

    const next = j?.Pagination?.PageNext;
    if (!next) break;
    page = next;
  }
  return crafted;
}

// Heuristic: a lot of low-level dungeon drops are "Aetherial <item>"
function looksDungeonByName(name) {
  return typeof name === "string" && /^Aetherial\s/i.test(name);
}

// Enrich sources: Crafted via /recipe scan, Dungeon via heuristic, else Vendor fallback
async function enrichSourcesByRecipes(items, { dropDated = true } = {}) {
  // optional: drop legacy 1.0 items
  if (dropDated) {
    for (let i = items.length - 1; i >= 0; i--) {
      const nm = items[i]?.name || "";
      if (nm.startsWith("Dated ")) items.splice(i, 1);
    }
  }

  // Prepare set of raw XIV item IDs we care about
  const rawIds = items
    .map(it => Number(String(it.id).replace(/^xiv_/, "")))
    .filter(n => Number.isFinite(n));
  const idSet = new Set(rawIds);

  // Build crafted set in one pass over /recipe
  const craftedSet = await buildCraftedSet(idSet);

  // Apply labels
  for (const it of items) {
    const rawId = Number(String(it.id).replace(/^xiv_/, ""));
    if (craftedSet.has(rawId)) {
      it.source = "Crafted";
      continue;
    }
    if (looksDungeonByName(it.name)) {
      it.source = "Dungeon: Aetherial";
      continue;
    }
    // if the earlier mapping already gave you a category-based vendor label, keep it
    if (typeof it.source !== "string" || !it.source.startsWith("Vendor")) {
      it.source = "Vendor / Unknown";
    }
  }

  return items;
}

async function main() {
  console.log(`Fetching ≤ level ${MAX_LEVEL} for jobs: ${JOBS_WANTED.join(",")}`);
  const dbg = { total: 0, kept: 0, noSlot: 0, noJob: 0, outOfLevel: 0 };

  const raw = [];
  for await (const page of itemPages(300)) {
    dbg.total += page.length;
    raw.push(...page);
  }
  console.log(`Fetched raw rows: ${dbg.total}`);

  const mapped = toAppItems(raw, dbg);

  const key = (it) => `${it.name}|${it.slot}|${it.requiredLevel}|${[...it.jobs].sort().join("")}`;
  const uniq = new Map();
  for (const it of mapped) {
    const k = key(it);
    const prev = uniq.get(k);
    if (!prev || it.itemLevel > prev.itemLevel) uniq.set(k, it);
  }
  const cleaned = [...uniq.values()];

// after you build `cleaned`
await enrichSourcesByRecipes(cleaned, { dropDated: true });
fs.writeFileSync(path.resolve(OUTFILE), JSON.stringify({ items: cleaned }, null, 2), "utf8");
console.log(`Tagged sources. Wrote ${cleaned.length} items -> ${OUTFILE}`);

//  fs.writeFileSync(path.resolve(OUTFILE), JSON.stringify({ items: cleaned }, null, 2), "utf8");
  console.log(`Kept: ${dbg.kept}, Dropped(noSlot): ${dbg.noSlot}, Dropped(noJob): ${dbg.noJob}, Dropped(outOfLevel): ${dbg.outOfLevel}`);
  console.log(`Wrote ${cleaned.length} items -> ${OUTFILE}`);
}

main().catch(e => { console.error(e); process.exit(1); });