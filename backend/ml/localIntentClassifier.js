// Pure-JS, zero-dependency local intent classifier (Option A):
// Character n-gram (3-5) + word unigram TF-IDF + Multinomial Logistic Regression.
// - Unicode-safe: preserves \p{L}, \p{M}, \p{N} with /u so Telugu & Hindi stay intact.
// - Never calls external APIs; never stores or logs user messages.
// - Disabled by default (ENABLE_LOCAL_CLASSIFIER === "true" required to enable).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MODEL_PATH = path.resolve(__dirname, "model.json");

export function normalizeForClassifier(rawText) {
  return String(rawText || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractFeatures(rawText, { minCharN = 3, maxCharN = 5 } = {}) {
  const norm = normalizeForClassifier(rawText);
  if (!norm) return new Map();

  const counts = new Map();
  const bump = (key) => counts.set(key, (counts.get(key) || 0) + 1);

  const words = norm.split(" ").filter(Boolean);
  for (const w of words) {
    bump(`w:${w}`);
    // Pad each word with boundary spaces for prefix/suffix awareness across romanised/inflected forms.
    const padded = `^${w}$`;
    const chars = Array.from(padded); // code-point safe
    for (let n = minCharN; n <= maxCharN; n += 1) {
      if (chars.length < n) continue;
      for (let i = 0; i <= chars.length - n; i += 1) {
        bump(`c:${chars.slice(i, i + n).join("")}`);
      }
    }
  }
  return counts;
}

function vectorize(rawText, vocab, idf, options = {}) {
  const counts = extractFeatures(rawText, options);
  const vec = [];
  let normSq = 0;
  for (const [feat, cnt] of counts.entries()) {
    const idx = vocab[feat];
    if (idx === undefined) continue;
    const val = (1 + Math.log(cnt)) * idf[idx];
    vec.push([idx, val]);
    normSq += val * val;
  }
  if (normSq > 0) {
    const inv = 1 / Math.sqrt(normSq);
    for (const pair of vec) pair[1] *= inv;
  }
  return vec;
}

function softmax(logits) {
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i += 1) {
    if (logits[i] > maxVal) maxVal = logits[i];
  }
  const exps = new Float64Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i += 1) {
    const e = Math.exp(logits[i] - maxVal);
    exps[i] = e;
    sum += e;
  }
  const probs = new Array(logits.length);
  for (let i = 0; i < logits.length; i += 1) {
    probs[i] = sum > 0 ? exps[i] / sum : 1 / logits.length;
  }
  return probs;
}

export function trainTfIdfLogReg(
  trainSamples,
  {
    labels,
    minDf = 1,
    minCharN = 3,
    maxCharN = 5,
    epochs = 260,
    learningRate = 0.8,
    l2 = 0.002,
  } = {}
) {
  const uniqueLabels =
    Array.isArray(labels) && labels.length > 0
      ? [...labels]
      : [...new Set(trainSamples.map((s) => s.intent))].sort();
  const labelToIdx = new Map(uniqueLabels.map((l, i) => [l, i]));

  // Build vocabulary & document frequency.
  const df = new Map();
  for (const sample of trainSamples) {
    const feats = extractFeatures(sample.text, { minCharN, maxCharN });
    for (const key of feats.keys()) {
      df.set(key, (df.get(key) || 0) + 1);
    }
  }

  const vocabKeys = [...df.entries()]
    .filter(([, count]) => count >= minDf)
    .map(([key]) => key)
    .sort();

  const vocab = {};
  const idf = new Array(vocabKeys.length);
  const N = trainSamples.length;
  for (let i = 0; i < vocabKeys.length; i += 1) {
    const k = vocabKeys[i];
    vocab[k] = i;
    // Smooth IDF matching scikit-learn's default formula.
    idf[i] = Number((Math.log((1 + N) / (1 + df.get(k))) + 1).toFixed(5));
  }

  const F = vocabKeys.length;
  const C = uniqueLabels.length;
  const vectors = trainSamples.map((s) => ({
    x: vectorize(s.text, vocab, idf, { minCharN, maxCharN }),
    y: labelToIdx.get(s.intent),
  }));

  // Initialize weights & biases deterministically at 0.
  const weights = Array.from({ length: C }, () => new Float64Array(F));
  const biases = new Float64Array(C);

  for (let epoch = 0; epoch < epochs; epoch += 1) {
    const gradW = Array.from({ length: C }, () => new Float64Array(F));
    const gradB = new Float64Array(C);
    const invN = 1 / vectors.length;

    for (const { x, y } of vectors) {
      if (y === undefined) continue;
      const logits = new Float64Array(C);
      for (let c = 0; c < C; c += 1) {
        let s = biases[c];
        const wc = weights[c];
        for (const [idx, val] of x) s += wc[idx] * val;
        logits[c] = s;
      }
      const probs = softmax(logits);
      for (let c = 0; c < C; c += 1) {
        const diff = (probs[c] - (c === y ? 1 : 0)) * invN;
        gradB[c] += diff;
        const gwc = gradW[c];
        for (const [idx, val] of x) gwc[idx] += diff * val;
      }
    }

    const lr = learningRate / (1 + 0.004 * epoch);
    for (let c = 0; c < C; c += 1) {
      biases[c] -= lr * gradB[c];
      const wc = weights[c];
      const gwc = gradW[c];
      for (let f = 0; f < F; f += 1) {
        wc[f] -= lr * (gwc[f] + l2 * wc[f]);
      }
    }
  }

  // Round weights slightly to keep model.json compact.
  const compactWeights = weights.map((row) =>
    Array.from(row, (v) => Number(v.toFixed(4)))
  );
  const compactBiases = Array.from(biases, (v) => Number(v.toFixed(4)));

  return {
    version: "1.0.0",
    type: "tfidf_char_word_logreg",
    licence: "MIT / BSD-3-Clause compatible (pure JS, zero runtime deps)",
    minCharN,
    maxCharN,
    labels: uniqueLabels,
    vocab,
    idf,
    weights: compactWeights,
    biases: compactBiases,
    selectedThreshold: 0.7,
    enabledByDefault: false,
  };
}

export function predictFromModel(model, rawText) {
  if (!model || !Array.isArray(model.labels) || !model.vocab || !model.weights) {
    return { intent: "unrelated", confidence: 0, probabilities: {} };
  }
  const vec = vectorize(rawText, model.vocab, model.idf, {
    minCharN: model.minCharN ?? 3,
    maxCharN: model.maxCharN ?? 5,
  });
  if (vec.length === 0) {
    return { intent: "unrelated", confidence: 0, probabilities: {} };
  }

  const C = model.labels.length;
  const logits = new Float64Array(C);
  for (let c = 0; c < C; c += 1) {
    let s = model.biases[c] || 0;
    const wc = model.weights[c];
    for (const [idx, val] of vec) s += (wc[idx] || 0) * val;
    logits[c] = s;
  }
  const probs = softmax(logits);
  let bestIdx = 0;
  let bestProb = -1;
  const probabilities = {};
  for (let c = 0; c < C; c += 1) {
    probabilities[model.labels[c]] = Number(probs[c].toFixed(4));
    if (probs[c] > bestProb) {
      bestProb = probs[c];
      bestIdx = c;
    }
  }
  return {
    intent: model.labels[bestIdx],
    confidence: Number(bestProb.toFixed(4)),
    probabilities,
  };
}

let cachedModel = null;

export function loadLocalModel(modelPath = DEFAULT_MODEL_PATH) {
  if (cachedModel && modelPath === DEFAULT_MODEL_PATH) return cachedModel;
  const raw = readFileSync(modelPath, "utf8");
  const parsed = JSON.parse(raw);
  if (modelPath === DEFAULT_MODEL_PATH) cachedModel = parsed;
  return parsed;
}

export function clearCachedLocalModel() {
  cachedModel = null;
}

/**
 * Adapter compatible with assistantActionRegistry.runOptionalLocalClassifier().
 * Returns an allow-listed action proposal ONLY if enabled and above threshold.
 * Never logs or persists message text.
 */
const INTENT_TO_ACTION = Object.freeze({
  find_shelter: { id: "list_shelters", params: { useGps: true } },
  another_shelter: { id: "list_shelters", params: { useGps: true } },
  show_route: { id: "show_route", params: { useLastPlace: true } },
  open_directions: { id: "open_directions", params: { useLastPlace: true } },
  check_hazard: { id: "check_hazard", params: { useGps: true } },
  open_telemetry: { id: "open_telemetry", params: { useGps: true } },
  show_alerts: { id: "show_alerts", params: {} },
  switch_map_type: { id: "switch_map_type", params: { mapType: "windy" } },
  open_shelters_panel: { id: "open_shelters_panel", params: {} },
  open_history: { id: "open_history", params: {} },
  share_location: { id: "share_location", params: {} },
});

export function createLocalClassifierHook({
  model = null,
  modelPath = DEFAULT_MODEL_PATH,
  threshold = null,
} = {}) {
  let loaded = model;
  return async ({ message }) => {
    if (!loaded) {
      loaded = loadLocalModel(modelPath);
    }
    const minConf =
      typeof threshold === "number" && Number.isFinite(threshold)
        ? threshold
        : typeof loaded.selectedThreshold === "number"
          ? loaded.selectedThreshold
          : 0.7;

    const pred = predictFromModel(loaded, message);
    if (pred.intent === "unrelated" || pred.confidence < minConf) {
      return { action: null, intent: "unrelated", confidence: pred.confidence };
    }
    const action = Object.hasOwn(INTENT_TO_ACTION, pred.intent)
      ? INTENT_TO_ACTION[pred.intent]
      : null;
    return {
      action,
      intent: pred.intent,
      confidence: pred.confidence,
    };
  };
}
