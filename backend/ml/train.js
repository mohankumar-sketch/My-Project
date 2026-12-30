// Offline training script for ALERTX Option A local intent classifier.
// - Trains ONLY on TRAIN_DATA.
// - Chooses the confidence threshold STRICTLY on VAL_DATA (never on test data).
// - Exports compact JSON weights to backend/ml/model.json (enabledByDefault: false).

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLASSIFIER_INTENTS,
  TRAIN_DATA,
  VAL_DATA,
} from "./data/dataset.js";
import {
  predictFromModel,
  trainTfIdfLogReg,
} from "./localIntentClassifier.js";
import { parseUserMessage } from "../services/assistantParser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "model.json");

export const THRESHOLD_CANDIDATES = [
  0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85,
];

function computeMetrics(records) {
  const correct = records.filter((r) => r.pred === r.expected).length;
  const acc = records.length > 0 ? correct / records.length : 0;

  const unrelated = records.filter((r) => r.expected === "unrelated");
  const falseActions = unrelated.filter((r) => r.pred !== "unrelated").length;
  const falseActionRate = unrelated.length > 0 ? falseActions / unrelated.length : 0;

  const classes = [...new Set(records.map((r) => r.expected))];
  let f1Sum = 0;
  for (const cls of classes) {
    const tp = records.filter((r) => r.expected === cls && r.pred === cls).length;
    const fp = records.filter((r) => r.expected !== cls && r.pred === cls).length;
    const fn = records.filter((r) => r.expected === cls && r.pred !== cls).length;
    const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
    const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
    f1Sum += prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  }
  const macroF1 = classes.length > 0 ? f1Sum / classes.length : 0;

  return { acc, macroF1, falseActionRate, falseActions, unrelatedTotal: unrelated.length };
}

export function selectThresholdOnValidation(model, valSamples) {
  const sweep = [];
  for (const th of THRESHOLD_CANDIDATES) {
    const records = valSamples.map((sample) => {
      const rule = parseUserMessage(sample.text);
      let pred = rule.intent;
      if (pred === "unrelated") {
        const cls = predictFromModel(model, sample.text);
        if (cls.intent !== "unrelated" && cls.confidence >= th) {
          pred = cls.intent;
        }
      }
      return { expected: sample.intent, pred };
    });
    const m = computeMetrics(records);
    sweep.push({ threshold: th, ...m });
  }

  // Pick threshold maximizing macroF1 subject to falseActionRate <= 0.05 (prefer higher threshold on ties).
  const safe = sweep.filter((s) => s.falseActionRate <= 0.05);
  const pool = safe.length > 0 ? safe : sweep;
  pool.sort((a, b) => {
    if (Math.abs(b.macroF1 - a.macroF1) > 1e-6) return b.macroF1 - a.macroF1;
    if (Math.abs(b.acc - a.acc) > 1e-6) return b.acc - a.acc;
    return b.threshold - a.threshold;
  });

  return { best: pool[0], sweep };
}

function main() {
  console.log(`Training Option A classifier on ${TRAIN_DATA.length} synthetic samples...`);
  const model = trainTfIdfLogReg(TRAIN_DATA, {
    labels: CLASSIFIER_INTENTS,
    minDf: 1,
    minCharN: 3,
    maxCharN: 5,
    epochs: 300,
    learningRate: 0.9,
    l2: 0.001,
  });

  const { best } = selectThresholdOnValidation(model, VAL_DATA);
  model.selectedThreshold = best.threshold;
  model.validationSummary = {
    valSize: VAL_DATA.length,
    selectedThreshold: best.threshold,
    valMacroF1: Number(best.macroF1.toFixed(4)),
    valAccuracy: Number(best.acc.toFixed(4)),
    valFalseActionRate: Number(best.falseActionRate.toFixed(4)),
  };
  model.trainedAt = new Date().toISOString();

  const json = JSON.stringify(model);
  writeFileSync(OUT_PATH, json, "utf8");
  const sizeKb = (Buffer.byteLength(json, "utf8") / 1024).toFixed(1);
  console.log(
    `Saved ${OUT_PATH} (${sizeKb} KB, vocab=${Object.keys(model.vocab).length}, labels=${model.labels.length}, val-selected threshold=${best.threshold})`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
