#!/usr/bin/env node
// build-gear-from-garland.mjs
// Usage:
//   node build-gear-from-garland.mjs --maxLevel=25 --jobs=GLA,MRD,PGL,LNC,ARC,ROG,CNJ,THM,ACN,MIN,BTN,FSH --outfile=retainer_gear_from_garland.json
//
// Strategy:
// - Probe Garland version (9..2) for item index: https://www.garlandtools.org/db/doc/item/en/{ver}/item.json
// - Map fields to your app schema (jobs[], slot, requiredLevel, itemLevel)
// - Deduplicate and write { items: [...] }.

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
const OUTFILE   = String(args.outfile ?? `retainer_gear_from_garland.json`);
const JOB_ARG   = args.jobs ?? RETAINER_CLASS_CODES.join(",");
const parsedJobs = String(JOB_ARG)
  .split(",")
  .map((s) => s.trim().toUpperCase())
  .filter((code) => RETAINER_CLASS_CODES.includes(code));
const JOBS_WANTED = parsedJobs.length > 0 ? parsedJobs : [...RETAINER_CLASS_CODES];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": "gear-planner" }});
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Try versions from newest to older until one works
async function findWorkingIndexUrl() {
  const lang = "en";
  const base = "https://www.garlandtools.org/db/doc/item";
  const candidates = [];
  for (let v = 9; v >= 2; v--) {
    candidates.push(`${base}/${lang}/${v}/item.json`);
  }
  let lastErr;
  for (const url of candidates) {
    try {
      const j = await fetchJson(url);
      if (j && j.item) return { url, json: j };
    } catch (e) {
      lastErr = e;
      continue;
    }
  }
  throw lastErr ?? new Error("No working Garland version found");
}

// Map Garland-ish slot hints to your app slots
const SLOT_MAP = new Map([
  ["Main Hand", "Weapon"], ["One-Handed", "Weapon"], ["Tool", "Weapon"],
  ["Off Hand", "Offhand"], ["Shield", "Offhand"],
  ["Head", "Head"], ["Body", "Body"], ["Hands", "Hands"],
  ["Legs", "Legs"], ["Feet", "Feet"],
  ["Earrings", "Ears"], ["Necklace", "Neck"], ["Bracelets", "Wrist"], ["Ring", "Ring"],
]);

function mapSlotFromGarland(it) {
  const candidates = [
    it?.slot,
    it?.category,
    it?.equipSlotCategory,
    it?.equipSlot,   // sometimes present
  ].filter(Boolean).map(String);

  for (const c of candidates) {
    if (SLOT_MAP.has(c)) return SLOT_MAP.get(c);
    const k = c.trim().toLowerCase();
    for (const [key, val] of SLOT_MAP.entries()) {
      if (key.toLowerCase() === k) return val;
    }
  }
  return null;
}

// Minimal name→code for our target jobs only
const JOB_NAME_TO_CODE = new Map([
  ["GLA", "GLA"], ["GLADIATOR", "GLA"], ["PALADIN", "GLA"], ["PLD", "GLA"],
  ["MRD", "MRD"], ["MARAUDER", "MRD"], ["WARRIOR", "MRD"], ["WAR", "MRD"],
  ["PGL", "PGL"], ["PUGILIST", "PGL"], ["MONK", "PGL"], ["MNK", "PGL"],
  ["LNC", "LNC"], ["LANCER", "LNC"], ["DRAGOON", "LNC"], ["DRG", "LNC"],
  ["ARC", "ARC"], ["ARCHER", "ARC"], ["BARD", "ARC"], ["BRD", "ARC"],
  ["ROG", "ROG"], ["ROGUE", "ROG"], ["NINJA", "ROG"], ["NIN", "ROG"],
  ["CNJ", "CNJ"], ["CONJURER", "CNJ"], ["WHITE MAGE", "CNJ"], ["WHM", "CNJ"],
  ["THM", "THM"], ["THAUMATURGE", "THM"], ["BLACK MAGE", "THM"], ["BLM", "THM"],
  ["ACN", "ACN"], ["ARCANIST", "ACN"], ["SUMMONER", "ACN"], ["SCHOLAR", "ACN"], ["SMN", "ACN"], ["SCH", "ACN"],
  ["MIN", "MIN"], ["MINER", "MIN"],
  ["BTN", "BTN"], ["BOTANIST", "BTN"],
  ["FSH", "FSH"], ["FISHER", "FSH"],
]);

function jobCodeFromName(name) {
  const key = String(name ?? "").trim().toUpperCase();
  return JOB_NAME_TO_CODE.get(key) ?? null;
}

function jobsFromGarland(it) {
  const out = new Set();

  // Common: explicit list of job names
  if (Array.isArray(it?.jobs)) {
    it.jobs.forEach((n) => {
      const code = jobCodeFromName(n);
      if (code) out.add(code);
    });
  }

  // Single job label
  if (it?.job) {
    const code = jobCodeFromName(it.job);
    if (code) out.add(code);
  }

  // Role buckets (very coarse fallback)
  const role = (it?.role ? String(it.role) : "").toLowerCase();
  if (role.includes("tank")) ["GLA", "MRD"].forEach((j) => out.add(j));
  if (role.includes("melee")) ["PGL", "LNC", "ROG"].forEach((j) => out.add(j));
  if (role.includes("caster") || role.includes("magic")) ["THM", "ACN"].forEach((j) => out.add(j));
  if (role.includes("healer")) ["CNJ", "ACN"].forEach((j) => out.add(j));
  if (role.includes("gather")) ["MIN", "BTN", "FSH"].forEach((j) => out.add(j));
  if (role.includes("ranged") && !role.includes("magic")) ["ARC"].forEach((j) => out.add(j));

  // Keep only desired jobs
  return [...out].filter(j => JOBS_WANTED.includes(j));
}

function buildItems(indexJson) {
  const dict = indexJson?.item || {};
  const out = [];

  for (const id in dict) {
    const it = dict[id];
    const name = it?.n;
    const requiredLevel = Number(it?.elvl ?? 0); // equip level
    const itemLevel = Number(it?.ilvl ?? 0);

    if (!name || !requiredLevel || requiredLevel > MAX_LEVEL) continue;

    const slot = mapSlotFromGarland(it);
    if (!slot) continue;

    const jobs = jobsFromGarland(it);
    if (jobs.length === 0) continue;

    out.push({
      id: `gld_${id}`,
      name,
      jobs,
      slot,
      requiredLevel,
      itemLevel: itemLevel || requiredLevel,
      stats: {},
      source: "GarlandTools",
    });
  }

  // Deduplicate by (name|slot|requiredLevel|jobs) keeping highest itemLevel
  const key = (x) => `${x.name}|${x.slot}|${x.requiredLevel}|${[...x.jobs].sort().join("")}`;
  const uniq = new Map();
  for (const x of out) {
    const k = key(x);
    const prev = uniq.get(k);
    if (!prev || x.itemLevel > prev.itemLevel) uniq.set(k, x);
  }
  return [...uniq.values()];
}

async function main() {
  console.log("Probing Garland…");
  const { url, json } = await findWorkingIndexUrl();
  console.log("Using index:", url);

  const items = buildItems(json);
  const payload = { items };

  fs.writeFileSync(path.resolve(OUTFILE), JSON.stringify(payload, null, 2), "utf8");

  const byJob = items.reduce((m, it) => {
    it.jobs.forEach(j => m[j] = (m[j] || 0) + 1);
    return m;
  }, {});

  console.log(`Wrote ${items.length} items -> ${OUTFILE}`);
  console.log("Counts by job:", byJob);
}

main().catch(e => { console.error(e); process.exit(1); });