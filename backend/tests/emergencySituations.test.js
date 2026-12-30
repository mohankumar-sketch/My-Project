import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseUserMessage, INTENTS } from "../services/assistantParser.js";
import { planAssistantResponse } from "../services/assistantService.js";
import { ACTION_IDS } from "../services/assistantActionRegistry.js";
import {
  DEV_EMERGENCY_EXAMPLES,
  UNSEEN_EMERGENCY_EVAL_DATA,
} from "../ml/data/dataset.js";

describe("Emergency situation rules (classifier OFF by default)", () => {
  it("catches all 6 development examples moved out of the unseen test set", () => {
    for (const tc of DEV_EMERGENCY_EXAMPLES) {
      const r = parseUserMessage(tc.text);
      assert.equal(r.intent, INTENTS.EMERGENCY, `Missed dev case: ${tc.text}`);
    }
  });

  it("handles negations and ordinary questions without false alarms", () => {
    const nonEmergencies = UNSEEN_EMERGENCY_EVAL_DATA.filter(
      (s) => s.intent === "non_emergency"
    );
    const falseAlarms = [];
    for (const tc of nonEmergencies) {
      const r = parseUserMessage(tc.text);
      if (r.intent === INTENTS.EMERGENCY || r.intent === INTENTS.UNSUPPORTED_DISASTER) {
        falseAlarms.push(`${tc.text} -> ${r.intent} (${r.emergencyTerms.join(",")})`);
      }
    }
    assert.deepEqual(falseAlarms, []);
  });

  it("shows localized 'If anyone is in danger, call 112' text AND Call 112 button for unsure replies", async () => {
    const cases = [
      { msg: "xyzzy unknown question", expect: /If anyone is in danger, call 112/ },
      { msg: "ఎక్కడో ఏదో జరిగింది కాఫీ షాప్", expect: /ఎవరైనా ప్రమాదంలో ఉంటే, 112 కి కాల్ చేయండి/ },
      { msg: "कुछ अजीब सा सवाल चाय की दुकान", expect: /अगर कोई खतरे में है, तो 112 पर कॉल करें/ },
    ];
    for (const tc of cases) {
      const res = await planAssistantResponse({ message: tc.msg });
      assert.equal(res.intent, INTENTS.UNRELATED, tc.msg);
      assert.match(res.reply, tc.expect, tc.msg);
      assert.ok(
        res.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY),
        `Missing Call 112 action for: ${tc.msg}`
      );
    }
  });
});
