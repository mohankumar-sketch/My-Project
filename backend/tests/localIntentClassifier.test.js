import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createLocalClassifierHook,
  extractFeatures,
  normalizeForClassifier,
  predictFromModel,
  trainTfIdfLogReg,
} from "../ml/localIntentClassifier.js";
import { planAssistantResponse } from "../services/assistantService.js";
import { ACTION_IDS } from "../services/assistantActionRegistry.js";

describe("Option A: Local TF-IDF + Logistic Regression Classifier", () => {
  it("preserves Unicode letters and combining marks for Telugu and Hindi", () => {
    const te = "ఆశ్రయం ఎక్కడ ఉంది";
    const hi = "नजदीकी राहत शिविर बताओ";
    assert.equal(normalizeForClassifier(te), te);
    assert.equal(normalizeForClassifier(hi), hi);
    const feats = extractFeatures(te);
    assert.ok(feats.size > 0);
  });

  it("trains deterministically in pure JS and predicts above threshold", async () => {
    const sampleTrain = [
      { text: "biryani recipe", intent: "unrelated" },
      { text: "cricket score", intent: "unrelated" },
      { text: "kotta alerts unnaya", intent: "show_alerts" },
      { text: "official warnings", intent: "show_alerts" },
      { text: "paatha chats chupinchu", intent: "open_history" },
      { text: "old chat history", intent: "open_history" },
    ];
    const model = trainTfIdfLogReg(sampleTrain, {
      labels: ["show_alerts", "open_history", "unrelated"],
      epochs: 200,
    });
    const pred = predictFromModel(model, "kotta alerts");
    assert.equal(pred.intent, "show_alerts");
    assert.ok(pred.confidence > 0.35);

    const hook = createLocalClassifierHook({ model, threshold: 0.3 });
    const res = await hook({ message: "kotta alerts" });
    assert.equal(res.action?.id, ACTION_IDS.SHOW_ALERTS);
  });

  it("stays OFF by default and always includes Call 112 for unrelated/unsure replies", async () => {
    let called = false;
    const spyHook = async () => {
      called = true;
      return { action: { id: ACTION_IDS.SHOW_ALERTS, params: {} }, confidence: 0.99 };
    };

    const offRes = await planAssistantResponse({
      message: "xyzzy gibberish query",
      localClassifier: spyHook,
    });
    assert.equal(called, false);
    assert.equal(offRes.intent, "unrelated");
    assert.ok(offRes.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY));

    // When explicitly enabled, it runs ONLY on unrelated — never on emergencies.
    const emRes = await planAssistantResponse({
      message: "water is entering my house",
      enableLocalClassifier: true,
      localClassifier: spyHook,
    });
    assert.equal(called, false);
    assert.equal(emRes.intent, "emergency");

    const onRes = await planAssistantResponse({
      message: "xyzzy gibberish query",
      enableLocalClassifier: true,
      localClassifier: spyHook,
    });
    assert.equal(called, true);
    assert.ok(onRes.proposedActions.some((a) => a.id === ACTION_IDS.SHOW_ALERTS));
    assert.ok(onRes.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY));
  });
});
