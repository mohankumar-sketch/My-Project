// Honest side-by-side comparison: Rules-only vs Rules + Option A Local Classifier.
// - Threshold comes ONLY from model.selectedThreshold (chosen on VAL_DATA).
// - Reports Synthetic Held-out Test and Real-User CSV (--real-csv) SEPARATELY.
// - Lists every missed emergency verbatim.
// - Never modifies or saves user messages.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VAL_DATA, SYNTHETIC_TEST_DATA } from "./data/dataset.js";
import { loadLocalModel, predictFromModel } from "./localIntentClassifier.js";
import { selectThresholdOnValidation } from "./train.js";
import { parseUserMessage, buildPlaceDictionary } from "../services/assistantParser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CENSUS_PATH = path.resolve(__dirname, "..", "data", "ap_districts_census.json");
const SHELTERS_PATH = path.resolve(__dirname, "..", "data", "ap_shelters.json");

function loadPlaceDict() {
  const census = JSON.parse(readFileSync(CENSUS_PATH, "utf8"));
  const shelters = JSON.parse(readFileSync(SHELTERS_PATH, "utf8"));
  const censusDistricts = Array.isArray(census?.districts) ? census.districts : [];
  const shelterDistricts = [
    ...new Set((shelters?.features || []).map((f) => f?.properties?.district).filter(Boolean)),
  ];
  return buildPlaceDictionary({ censusDistricts, shelterDistricts });
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && inQuotes) {
      cur += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function loadRealCsv(csvPath) {
  if (!csvPath || !existsSync(csvPath)) return null;
  const raw = readFileSync(csvPath, "utf8");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length <= 1) return [];
  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idxText = header.indexOf("text");
  const idxLang = header.indexOf("language");
  const idxIntent = header.indexOf("expected_intent");
  if (idxText < 0 || idxIntent < 0) {
    throw new Error("Real-user CSV must have 'text' and 'expected_intent' columns.");
  }
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    return {
      text: cols[idxText] || "",
      language: idxLang >= 0 ? cols[idxLang] || "unknown" : "unknown",
      intent: cols[idxIntent] || "unrelated",
    };
  }).filter((r) => r.text !== "");
}

function evaluateSplit(name, samples, model, threshold, placeDictionary) {
  const rows = samples.map((s) => {
    const ruleRes = parseUserMessage(s.text, { placeDictionary });
    const rulePred = ruleRes.intent;

    let hybridPred = rulePred;
    let clsUsed = false;
    let clsConf = 0;
    let clsRawIntent = null;

    if (rulePred === "unrelated") {
      const cls = predictFromModel(model, s.text);
      clsRawIntent = cls.intent;
      clsConf = cls.confidence;
      if (cls.intent !== "unrelated" && cls.confidence >= threshold) {
        hybridPred = cls.intent;
        clsUsed = true;
      }
    }

    return {
      text: s.text,
      language: s.language || "unknown",
      expected: s.intent,
      rulePred,
      hybridPred,
      clsUsed,
      clsRawIntent,
      clsConf,
    };
  });

  const summarize = (predKey) => {
    const correct = rows.filter((r) => r[predKey] === r.expected).length;
    const acc = rows.length ? correct / rows.length : 0;

    const unrelated = rows.filter((r) => r.expected === "unrelated");
    const falseActions = unrelated.filter((r) => r[predKey] !== "unrelated").length;
    const falseActionRate = unrelated.length ? falseActions / unrelated.length : 0;

    const classes = [...new Set(rows.map((r) => r.expected))];
    let f1Sum = 0;
    for (const c of classes) {
      const tp = rows.filter((r) => r.expected === c && r[predKey] === c).length;
      const fp = rows.filter((r) => r.expected !== c && r[predKey] === c).length;
      const fn = rows.filter((r) => r.expected === c && r[predKey] !== c).length;
      const p = tp + fp ? tp / (tp + fp) : 0;
      const r = tp + fn ? tp / (tp + fn) : 0;
      f1Sum += p + r ? (2 * p * r) / (p + r) : 0;
    }
    const macroF1 = classes.length ? f1Sum / classes.length : 0;

    const emergencies = rows.filter((r) => r.expected === "emergency");
    const missedEmergencies = emergencies.filter((r) => r[predKey] !== "emergency");

    const byLang = {};
    for (const lang of [...new Set(rows.map((r) => r.language))]) {
      const lr = rows.filter((r) => r.language === lang);
      const lc = lr.filter((r) => r[predKey] === r.expected).length;
      byLang[lang] = `${lc}/${lr.length} (${((lc / lr.length) * 100).toFixed(1)}%)`;
    }

    return {
      total: rows.length,
      correct,
      acc: (acc * 100).toFixed(1),
      macroF1: macroF1.toFixed(3),
      falseActions,
      unrelatedTotal: unrelated.length,
      falseActionRate: (falseActionRate * 100).toFixed(1),
      emergenciesTotal: emergencies.length,
      missedEmergencies,
      byLang,
    };
  };

  const rulesOnly = summarize("rulePred");
  const hybrid = summarize("hybridPred");
  const helped = rows.filter((r) => r.clsUsed && r.rulePred !== r.expected && r.hybridPred === r.expected);
  const hurt = rows.filter((r) => r.clsUsed && r.rulePred === r.expected && r.hybridPred !== r.expected);
  const changedWrong = rows.filter((r) => r.clsUsed && r.rulePred !== r.expected && r.hybridPred !== r.expected);

  console.log(`\n=== ${name} (n=${rows.length}, threshold=${threshold}) ===`);
  console.log(
    `Rules-only : acc=${rulesOnly.correct}/${rulesOnly.total} (${rulesOnly.acc}%), macroF1=${rulesOnly.macroF1}, falseActionOnUnrelated=${rulesOnly.falseActions}/${rulesOnly.unrelatedTotal} (${rulesOnly.falseActionRate}%)`
  );
  console.log(
    `Rules+ML   : acc=${hybrid.correct}/${hybrid.total} (${hybrid.acc}%), macroF1=${hybrid.macroF1}, falseActionOnUnrelated=${hybrid.falseActions}/${hybrid.unrelatedTotal} (${hybrid.falseActionRate}%)`
  );
  console.log("By language (Rules-only):", JSON.stringify(rulesOnly.byLang));
  console.log("By language (Rules+ML)  :", JSON.stringify(hybrid.byLang));
  console.log(`Classifier helped: ${helped.length} | hurt: ${hurt.length} | changed-still-wrong: ${changedWrong.length}`);

  if (helped.length > 0) {
    console.log("  Helped examples:");
    for (const h of helped) {
      console.log(`    + [${h.language}] "${h.text}" -> ${h.hybridPred} (conf=${h.clsConf})`);
    }
  }
  if (hurt.length > 0) {
    console.log("  Hurt examples:");
    for (const h of hurt) {
      console.log(`    - [${h.language}] "${h.text}" (expected=${h.expected}, cls=${h.hybridPred}, conf=${h.clsConf})`);
    }
  }
  if (changedWrong.length > 0) {
    console.log("  Changed but wrong:");
    for (const h of changedWrong) {
      console.log(`    ~ [${h.language}] "${h.text}" (expected=${h.expected}, cls=${h.hybridPred}, conf=${h.clsConf})`);
    }
  }
  console.log(
    `Missed emergencies (${hybrid.missedEmergencies.length}/${hybrid.emergenciesTotal}):`
  );
  for (const me of hybrid.missedEmergencies) {
    console.log(
      `  ! [${me.language}] "${me.text}" (rules=${me.rulePred}, hybrid=${me.hybridPred}, Call 112 option shown=${me.hybridPred === "unrelated" ? "YES" : "check"})`
    );
  }
}

function main() {
  const args = process.argv.slice(2);
  const realIdx = args.indexOf("--real-csv");
  const realCsvPath = realIdx >= 0 ? args[realIdx + 1] : null;

  const model = loadLocalModel();
  const placeDictionary = loadPlaceDict();

  console.log("=== Validation Threshold Sweep (ONLY used to pick threshold) ===");
  const { best, sweep } = selectThresholdOnValidation(model, VAL_DATA);
  for (const row of sweep) {
    const mark = row.threshold === best.threshold ? " <-- SELECTED" : "";
    console.log(
      `  th=${row.threshold.toFixed(2)} | acc=${(row.acc * 100).toFixed(1)}% | macroF1=${row.macroF1.toFixed(3)} | falseAction=${row.falseActions}/${row.unrelatedTotal} (${(row.falseActionRate * 100).toFixed(1)}%)${mark}`
    );
  }

  evaluateSplit(
    "SYNTHETIC HELD-OUT TEST (unseen)",
    SYNTHETIC_TEST_DATA,
    model,
    model.selectedThreshold,
    placeDictionary
  );

  if (realCsvPath) {
    const realRows = loadRealCsv(realCsvPath);
    if (!realRows || realRows.length === 0) {
      console.log(`\n=== REAL-USER TEST (${realCsvPath}) ===`);
      console.log("No real-user rows found yet. Fill the CSV template and rerun with --real-csv.");
    } else {
      evaluateSplit(
        "REAL-USER TEST (separate, never in training)",
        realRows,
        model,
        model.selectedThreshold,
        placeDictionary
      );
    }
  } else {
    console.log("\n=== REAL-USER TEST ===");
    console.log(
      "Pending collection. Use backend/ml/real_user_test_template.csv and rerun:\n  node backend/ml/evaluate.js --real-csv backend/ml/data/real_user_test.csv"
    );
  }
}

main();
