import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_IDS,
  ALLOWED_ACTION_IDS,
  runOptionalLocalClassifier,
  validateAction,
  validateActionList,
} from "../services/assistantActionRegistry.js";
import {
  INTENTS,
  buildPlaceDictionary,
  detectLanguage,
  normalizeInput,
  parseUserMessage,
} from "../services/assistantParser.js";

const DISTRICTS = [
  "Srikakulam",
  "Visakhapatnam",
  "Anakapalli",
  "Kakinada",
  "Dr. B.R. Ambedkar Konaseema",
  "Krishna",
  "Bapatla",
  "Prakasam",
  "Sri Potti Sriramulu Nellore",
];

const dictionary = buildPlaceDictionary({
  censusDistricts: DISTRICTS,
  shelterDistricts: DISTRICTS,
});

describe("Phase 1: Action Registry", () => {
  it("lists all 12 allowed actions and marks dangerous/consent actions", () => {
    assert.equal(ALLOWED_ACTION_IDS.length, 12);
    assert.equal(validateAction({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } }).action.requiresConfirmation, true);
    assert.equal(validateAction({ id: ACTION_IDS.SHARE_LOCATION }).action.requiresConfirmation, true);
    assert.equal(validateAction({ id: ACTION_IDS.OPEN_DIRECTIONS }).action.requiresConfirmation, true);
  });

  it("rejects unknown actions and invalid params, and enforces Windy URL-only params", () => {
    assert.equal(validateAction({ id: "delete_database" }).ok, false);
    assert.equal(validateAction({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "999" } }).ok, false);
    assert.equal(validateAction({ id: ACTION_IDS.SWITCH_MAP_TYPE, params: { mapType: "mars" } }).ok, false);

    const windy = validateAction({
      id: ACTION_IDS.SWITCH_MAP_TYPE,
      params: { mapType: "windy", lat: 17.69, lon: 83.22, zoom: 9, overlay: "wind", marker: true, evalJs: "bad" },
    });
    assert.equal(windy.ok, true);
    assert.deepEqual(windy.action.params, {
      mapType: "windy",
      lat: 17.69,
      lon: 83.22,
      zoom: 9,
      overlay: "wind",
      marker: true,
    });

    const std = validateAction({
      id: ACTION_IDS.SWITCH_MAP_TYPE,
      params: { mapType: "standard", overlay: "wind", marker: true },
    });
    assert.equal(std.ok, true);
    assert.deepEqual(std.action.params, { mapType: "standard" });

    assert.equal(
      validateActionList([{ id: "bad" }, { id: ACTION_IDS.OPEN_HISTORY }]).length,
      1
    );
  });

  it("keeps the local-only small-model hook disabled by default and validates proposals strictly", async () => {
    const disabled = await runOptionalLocalClassifier({ message: "hello" });
    assert.equal(disabled.used, false);
    assert.equal(disabled.action, null);

    const rejected = await runOptionalLocalClassifier({
      message: "test",
      localClassifier: async () => ({ action: { id: "hack_app" }, confidence: 0.99 }),
    });
    assert.equal(rejected.used, true);
    assert.equal(rejected.action, null);

    const accepted = await runOptionalLocalClassifier({
      message: "show warnings",
      language: "en",
      localClassifier: async () => ({
        action: { id: ACTION_IDS.SHOW_ALERTS, params: { district: "Nellore" } },
        confidence: 0.86,
      }),
    });
    assert.equal(accepted.action.id, ACTION_IDS.SHOW_ALERTS);
    assert.equal(accepted.action.params.district, "Nellore");
  });
});

describe("Phase 1: Unicode preservation (Telugu & Hindi)", () => {
  it("preserves \\p{L}, \\p{M}, and \\p{N} characters in Telugu and Hindi words", () => {
    const te = "నెల్లూరు సురక్షిత ఆశ్రయాలు 2";
    const hi = "नेल्लोर सुरक्षित आश्रय 112";
    assert.equal(normalizeInput(te), te);
    assert.equal(normalizeInput(hi), hi);
    assert.equal(detectLanguage(te), "te");
    assert.equal(detectLanguage(hi), "hi");
    assert.equal(detectLanguage("nellore safe shelters"), "en");
  });

  it("matches districts in English, Telugu, and Hindi", () => {
    assert.equal(
      parseUserMessage("nellore safe shelters", { placeDictionary: dictionary }).place,
      "Sri Potti Sriramulu Nellore"
    );
    assert.equal(
      parseUserMessage("నెల్లూరు సురక్షిత ఆశ్రయాలు", { placeDictionary: dictionary }).place,
      "Sri Potti Sriramulu Nellore"
    );
    assert.equal(
      parseUserMessage("नेल्लोर सुरक्षित आश्रय", { placeDictionary: dictionary }).place,
      "Sri Potti Sriramulu Nellore"
    );
  });
});

describe("Phase 1: Multilingual emergencies & negations (run first)", () => {
  it("detects fire, injury, drowning, and help in English, Telugu, and Hindi", () => {
    // Fire (critical, unsupported_disaster with call_emergency action)
    for (const msg of ["fire in house", "అగ్ని ప్రమాదం", "मकान में आग"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.UNSUPPORTED_DISASTER, msg);
      assert.equal(r.urgency, "critical", msg);
      assert.ok(r.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY), msg);
    }

    // Injury
    for (const msg of ["someone is injured", "నాకు గాయం అయింది", "कोई घायल है"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.needsAmbulance, true, msg);
    }

    // Drowning
    for (const msg of ["child drowning in flood", "అబ్బాయి మునిగిపోతున్నాడు", "बच्चा डूब रहा है"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.urgency, "critical", msg);
    }

    // Help
    for (const msg of ["help!", "కాపాడండి", "बचाओ"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.urgency, "critical", msg);
    }
  });

  it("handles negations in English, Telugu, and Hindi without false emergency alerts", () => {
    for (const msg of [
      "no fire here",
      "I am not injured",
      "do not need help",
      "not drowning",
      "fire safety tips",
      "అగ్ని లేదు",
      "గాయం కాలేదు",
      "సహాయం అవసరం లేదు",
      "आग नहीं है",
      "चोट नहीं लगी",
      "मदद नहीं चाहिए",
    ]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.notEqual(r.intent, INTENTS.EMERGENCY, `false emergency for: ${msg}`);
      assert.notEqual(r.intent, INTENTS.UNSUPPORTED_DISASTER, `false disaster for: ${msg}`);
    }
  });

  it("still triggers emergency on mixed negated + active danger clauses", () => {
    const r = parseUserMessage("no fire, but I am injured", { placeDictionary: dictionary });
    assert.equal(r.intent, INTENTS.EMERGENCY);
    assert.equal(r.needsAmbulance, true);
  });

  it("detects urgent cyclone and flood emergencies in English, Telugu, Hindi, and romanised text", () => {
    const urgentFloodCases = [
      "water is entering my house",
      "we are stuck on the roof",
      "intlo neellu vastunnayi",
      "ghar mein paani aa gaya",
      "ఇంట్లో నీళ్లు వస్తున్నాయి",
      "పైకప్పుపై చిక్కుకున్నాం",
      "घर में पानी आ गया",
      "छत पर फंसे हैं",
    ];
    for (const msg of urgentFloodCases) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.urgency, "critical", msg);
      assert.ok(r.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY), msg);
    }
  });

  it("classifies live-data cyclone and road-flood questions without false SOS", () => {
    const eta = parseUserMessage("cyclone eppudu vastundi", { placeDictionary: dictionary });
    assert.equal(eta.intent, INTENTS.CHECK_HAZARD);
    assert.equal(eta.questionType, "cyclone_eta");

    const road = parseUserMessage("is the road flooded", { placeDictionary: dictionary });
    assert.equal(road.intent, INTENTS.CHECK_HAZARD);
    assert.equal(road.questionType, "road_flood");
  });

  it("treats fire as unsupported_disaster with Call 112 (no cyclone shelters suggested)", () => {
    const r = parseUserMessage("fire in house", { placeDictionary: dictionary });
    assert.equal(r.intent, INTENTS.UNSUPPORTED_DISASTER);
    assert.equal(r.urgency, "critical");
    assert.ok(r.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY));
    assert.ok(!r.proposedActions.some((a) => a.id === ACTION_IDS.LIST_SHELTERS));
  });

  it("treats all 8 stressed emergency edge cases as critical emergencies", () => {
    const criticalCases = [
      { msg: "my friend is not breathing", expectIntent: INTENTS.EMERGENCY, ambulance: true },
      { msg: "I can't get out, there is fire", expectIntent: INTENTS.EMERGENCY, ambulance: false },
      { msg: "the fire is not stopping", expectIntent: INTENTS.UNSUPPORTED_DISASTER, ambulance: false },
      { msg: "no one is helping me, I am bleeding", expectIntent: INTENTS.EMERGENCY, ambulance: true },
      { msg: "నా స్నేహితుడు శ్వాస తీసుకోవడం లేదు", expectIntent: INTENTS.EMERGENCY, ambulance: true },
      { msg: "मेरा दोस्त सांस नहीं ले रहा", expectIntent: INTENTS.EMERGENCY, ambulance: true },
      { msg: "fire vachindi help", expectIntent: INTENTS.EMERGENCY, ambulance: false },
      { msg: "bachao aag lagi hai", expectIntent: INTENTS.EMERGENCY, ambulance: false },
    ];
    for (const tc of criticalCases) {
      const r = parseUserMessage(tc.msg, { placeDictionary: dictionary });
      assert.equal(r.intent, tc.expectIntent, tc.msg);
      assert.equal(r.urgency, "critical", tc.msg);
      assert.equal(r.needsAmbulance, tc.ambulance, tc.msg);
      assert.ok(r.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY), tc.msg);
    }
  });

  it("handles romanized fire emergencies and 'aag nahi hai' negation", () => {
    for (const msg of ["fire vachindi", "ma intlo mantalu", "ghar mein aag lagi"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.UNSUPPORTED_DISASTER, msg);
      assert.equal(r.urgency, "critical", msg);
      assert.ok(r.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY), msg);
    }

    const neg = parseUserMessage("aag nahi hai", { placeDictionary: dictionary });
    assert.notEqual(neg.intent, INTENTS.EMERGENCY);
    assert.notEqual(neg.intent, INTENTS.UNSUPPORTED_DISASTER);
    assert.ok(neg.negatedEmergencyTerms.includes("aag"));
  });

  it("does not treat 'help me find a shelter' as an SOS emergency", () => {
    const r = parseUserMessage("help me find a shelter in Nellore", { placeDictionary: dictionary });
    assert.equal(r.intent, INTENTS.FIND_SHELTER);
    assert.equal(r.place, "Sri Potti Sriramulu Nellore");
  });

  it("maps new action intents across English, Telugu, and Hindi", () => {
    assert.equal(parseUserMessage("show alerts", { placeDictionary: dictionary }).intent, INTENTS.SHOW_ALERTS);
    assert.equal(parseUserMessage("హెచ్చరికలు చూపించు", { placeDictionary: dictionary }).intent, INTENTS.SHOW_ALERTS);
    assert.equal(parseUserMessage("अलर्ट दिखाओ", { placeDictionary: dictionary }).intent, INTENTS.SHOW_ALERTS);
    assert.equal(parseUserMessage("switch to windy", { placeDictionary: dictionary }).mapType, "windy");
    assert.equal(parseUserMessage("satellite view", { placeDictionary: dictionary }).mapType, "satellite");
    assert.equal(parseUserMessage("open telemetry", { placeDictionary: dictionary }).intent, INTENTS.OPEN_TELEMETRY);
    assert.equal(parseUserMessage("open history", { placeDictionary: dictionary }).intent, INTENTS.OPEN_HISTORY);
    assert.equal(parseUserMessage("share my location", { placeDictionary: dictionary }).intent, INTENTS.SHARE_LOCATION);
  });
});
