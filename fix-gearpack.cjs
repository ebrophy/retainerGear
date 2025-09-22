#!/usr/bin/env node
/**
 * fix-gearpack.js
 * Usage:
 *   node fix-gearpack.js input.json output.json
 * If output is omitted, writes input.fixed.json
 */

const fs = require("fs");
const path = require("path");

// Map human labels -> job codes used by the app
const JOB_CODE = {
  Gladiator: "GLA",
  Pugilist: "PGL",
  Thaumaturge: "THM",
  Miner: "MIN",
  Botanist: "BTN",
  Fisher: "FSH",
  Conjurer: "CNJ",
  Marauder: "MRD",
  Lancer: "LNC",
  Rogue: "ROG",
  Archer: "ARC",
  // add others here if you expand later
};

// Allowed slot names in the app
const VALID_SLOTS = new Set([
  "Weapon","Offhand","Head","Body","Hands","Legs","Feet","Ears","Neck","Wrist","Ring"
]);

// Normalize incoming slot strings to the exact slot names the app uses
function normalizeSlot(raw) {
  if (!raw) return raw;
  const s = String(raw).trim().toLowerCase();
  switch (s) {
    case "weapon": case "primarytool": return "Weapon";
    case "offhand": case "offHand".toLowerCase(): case "secondarytool": return "Offhand";
    case "head": return "Head";
    case "body": return "Body";
    case "hands": return "Hands";
    case "legs": return "Legs";
    case "feet": return "Feet";
    case "ears": return "Ears";
    case "neck": return "Neck";
    case "wrist": return "Wrist";
    case "ring": return "Ring";
    default:
      // Try a best-effort TitleCase if it matches valid slots
      const guess = s.charAt(0).toUpperCase() + s.slice(1);
      return VALID_SLOTS.has(guess) ? guess : raw;
  }
}

// Ensure jobs is an array of job codes
function normalizeJobs(item) {
  // If already an array of codes, keep it
  if (Array.isArray(item.jobs) && item.jobs.length) return item.jobs;

  // If there's a single 'job' string (could be label or code), convert it
  if (typeof item.job === "string" && item.job.trim()) {
    const raw = item.job.trim();
    const code = JOB_CODE[raw] || JOB_CODE[raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()] || raw.toUpperCase();
    return [code];
  }

  // If nothing, return [] (the app treats empty as wildcard in some versions, but jobs[] is better)
  return [];
}

function toNumber(n, dflt = 1) {
  const v = Number(n);
  return Number.isFinite(v) ? v : dflt;
}

function main() {
  const inPath = process.argv[2];
  if (!inPath) {
    console.error("Usage: node fix-gearpack.js input.json [output.json]");
    process.exit(1);
  }
  const outPath = process.argv[3] || (() => {
    const { dir, name, ext } = path.parse(inPath);
    return path.join(dir, `${name}.fixed${ext || ".json"}`);
  })();

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(inPath, "utf8"));
  } catch (e) {
    console.error("Failed to read/parse input JSON:", e.message);
    process.exit(1);
  }

  const items = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
  if (!Array.isArray(items) || items.length === 0) {
    console.error("No items found. Make sure your file is an array or { items: [...] }");
    process.exit(1);
  }

  const cleaned = items.map((it) => {
    const slot = normalizeSlot(it.slot);
    const jobs = normalizeJobs(it);
    const requiredLevel = toNumber(it.requiredLevel, toNumber(it.level, 1));
    const itemLevel = toNumber(it.itemLevel, 1);

    // Build a normalized item while preserving unknown fields
    return {
      ...it,
      jobs,
      slot,
      requiredLevel,
      itemLevel,
      // remove legacy single 'job' field to avoid confusion
      ...(it.job ? { job: undefined } : {})
    };
  }).map(it => {
    // Strip undefined cleanly (Node 18+ supports structuredClone; we’ll do a simple pass)
    const out = {};
    for (const k in it) if (it[k] !== undefined) out[k] = it[k];
    return out;
  });

  // Optional: warn about unexpected slots
  const badSlots = cleaned.filter(it => !VALID_SLOTS.has(it.slot));
  if (badSlots.length) {
    console.warn("Warning: Some items have unrecognized slots. First few:",
      badSlots.slice(0, 5).map(i => ({ id: i.id, slot: i.slot })));
  }

  const output = { items: cleaned };
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2), "utf8");

  // Small report
  const byJob = cleaned.reduce((m, it) => {
    (it.jobs || []).forEach(j => { m[j] = (m[j] || 0) + 1; });
    return m;
  }, {});
  console.log(`Wrote ${cleaned.length} items -> ${outPath}`);
  console.log("Counts by job:", byJob);
}

main();