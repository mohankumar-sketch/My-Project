import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  INTENTS,
  MAX_MESSAGE_LENGTH,
  buildPlaceDictionary,
  parseUserMessage,
} from "../services/assistantParser.js";

const TEST_CENSUS_DISTRICTS = [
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

const TEST_SHELTER_DISTRICTS = ["Bapatla", "Anakapalli", "Dr. B.R. Ambedkar Konaseema"];

const dictionary = buildPlaceDictionary({
  censusDistricts: TEST_CENSUS_DISTRICTS,
  shelterDistricts: TEST_SHELTER_DISTRICTS,
});

describe("assistantParser (Phase 1)", () => {
  it("handles empty and whitespace-only input as greeting", () => {
    const empty = parseUserMessage("", { placeDictionary: dictionary });
    const spaces = parseUserMessage("   \n\t  ", { placeDictionary: dictionary });

    assert.equal(empty.intent, INTENTS.GREETING);
    assert.equal(empty.place, null);
    assert.equal(empty.urgency, "low");
    assert.deepEqual(empty.specialNeeds, []);
    assert.equal(spaces.intent, INTENTS.GREETING);
  });

  it("recognizes greeting messages", () => {
    const res = parseUserMessage("Hello there!", { placeDictionary: dictionary });
    assert.equal(res.intent, INTENTS.GREETING);
    assert.equal(res.urgency, "low");
  });

  it("detects emergency intent with highest priority (including uppercase & curly apostrophes)", () => {
    const res1 = parseUserMessage("I AM TRAPPED near Anakapalli during a flood", {
      placeDictionary: dictionary,
    });
    assert.equal(res1.intent, INTENTS.EMERGENCY);
    assert.equal(res1.urgency, "critical");
    assert.equal(res1.place, "Anakapalli");

    const res2 = parseUserMessage("My uncle CAN’T MOVE, bleeding badly!", {
      placeDictionary: dictionary,
    });
    assert.equal(res2.intent, INTENTS.EMERGENCY);
    assert.equal(res2.urgency, "critical");
    assert.ok(res2.emergencyTerms.includes("can't move"));
    assert.ok(res2.emergencyTerms.includes("bleeding"));
  });

  it("matches whole words only (no false positives inside longer words)", () => {
    const res = parseUserMessage("What is the cricket score for the hired team?", {
      placeDictionary: dictionary,
    });
    // "hi" inside "hired" or "fire" inside "fireworks" etc. must not match as whole words.
    assert.equal(res.intent, INTENTS.UNRELATED);

    const noFire = parseUserMessage("How about fireworks tonight?", {
      placeDictionary: dictionary,
    });
    assert.equal(noFire.intent, INTENTS.UNRELATED);
  });

  it("detects unsupported disasters (fire, earthquake) with priority over shelter queries", () => {
    const res1 = parseUserMessage("earthquake here, find a shelter", {
      placeDictionary: dictionary,
    });
    assert.equal(res1.intent, INTENTS.UNSUPPORTED_DISASTER);
    assert.equal(res1.urgency, "critical");

    const res2 = parseUserMessage("FIRE in my building", { placeDictionary: dictionary });
    assert.equal(res2.intent, INTENTS.UNSUPPORTED_DISASTER);
  });

  it("detects another_shelter intent", () => {
    const res = parseUserMessage("Show me another shelter please", {
      placeDictionary: dictionary,
    });
    assert.equal(res.intent, INTENTS.ANOTHER_SHELTER);
    assert.equal(res.urgency, "normal");
  });

  it("matches find_shelter from disaster words, place names, and common short names", () => {
    const byDisaster = parseUserMessage("flood near Anakapalli", {
      placeDictionary: dictionary,
    });
    assert.equal(byDisaster.intent, INTENTS.FIND_SHELTER);
    assert.equal(byDisaster.place, "Anakapalli");

    const byShortName = parseUserMessage("KONASEEMA cyclone shelter", {
      placeDictionary: dictionary,
    });
    assert.equal(byShortName.intent, INTENTS.FIND_SHELTER);
    assert.equal(byShortName.place, "Dr. B.R. Ambedkar Konaseema");

    const byNellore = parseUserMessage("NELLORE", { placeDictionary: dictionary });
    assert.equal(byNellore.intent, INTENTS.FIND_SHELTER);
    assert.equal(byNellore.place, "Sri Potti Sriramulu Nellore");
  });

  it("detects special needs words and raises urgency to high", () => {
    const res = parseUserMessage("my grandmother can’t walk and we have a baby", {
      placeDictionary: dictionary,
    });
    assert.equal(res.intent, INTENTS.FIND_SHELTER);
    assert.equal(res.urgency, "high");
    assert.ok(res.specialNeeds.includes("grandmother"));
    assert.ok(res.specialNeeds.includes("can't walk"));
    assert.ok(res.specialNeeds.includes("baby"));
  });

  it("handles multiple matched places safely (sets place=null and lists matchedPlaces)", () => {
    const res = parseUserMessage("shelter between Bapatla and Krishna", {
      placeDictionary: dictionary,
    });
    assert.equal(res.intent, INTENTS.FIND_SHELTER);
    assert.equal(res.place, null);
    assert.deepEqual(res.matchedPlaces.sort(), ["Bapatla", "Krishna"]);
  });

  it("handles unknown places gracefully without inventing matches", () => {
    const res = parseUserMessage("flood near Atlantisville", {
      placeDictionary: dictionary,
    });
    assert.equal(res.intent, INTENTS.FIND_SHELTER);
    assert.equal(res.place, null);
    assert.deepEqual(res.matchedPlaces, []);
  });

  it("handles very long input safely by truncating to MAX_MESSAGE_LENGTH", () => {
    const longMsg = `${"lorem ipsum ".repeat(400)} cyclone in Bapatla`;
    const res = parseUserMessage(longMsg, { placeDictionary: dictionary });
    assert.ok(res.normalizedText.length <= MAX_MESSAGE_LENGTH);

    const longStart = `trapped ${"x ".repeat(2000)}`;
    const res2 = parseUserMessage(longStart, { placeDictionary: dictionary });
    assert.equal(res2.intent, INTENTS.EMERGENCY);
    assert.ok(res2.normalizedText.length <= MAX_MESSAGE_LENGTH);
  });

  it("classifies unrelated messages properly", () => {
    const res = parseUserMessage("what is the cricket score", {
      placeDictionary: dictionary,
    });
    assert.equal(res.intent, INTENTS.UNRELATED);
    assert.equal(res.urgency, "low");
  });

  it("classifies all 6 AlertX AI menu commands accurately", () => {
    assert.equal(
      parseUserMessage("Find nearest shelter", { placeDictionary: dictionary }).intent,
      INTENTS.FIND_SHELTER
    );
    assert.equal(
      parseUserMessage("Another shelter", { placeDictionary: dictionary }).intent,
      INTENTS.ANOTHER_SHELTER
    );
    assert.equal(
      parseUserMessage("Show route", { placeDictionary: dictionary }).intent,
      INTENTS.SHOW_ROUTE
    );
    assert.equal(
      parseUserMessage("Check hazard here", { placeDictionary: dictionary }).intent,
      INTENTS.CHECK_HAZARD
    );
    const emergency = parseUserMessage("Emergency help", { placeDictionary: dictionary });
    assert.equal(emergency.intent, INTENTS.EMERGENCY);
    assert.equal(emergency.urgency, "critical");
    assert.equal(
      parseUserMessage("What can you do?", { placeDictionary: dictionary }).intent,
      INTENTS.CAPABILITIES
    );
  });

  it("supports fixed command IDs and lets emergency terms take priority", () => {
    assert.equal(
      parseUserMessage("random text", { command: "emergency", placeDictionary: dictionary }).intent,
      INTENTS.EMERGENCY
    );
    assert.equal(
      parseUserMessage("random text", { command: "check_hazard", placeDictionary: dictionary }).intent,
      INTENTS.CHECK_HAZARD
    );
    assert.equal(
      parseUserMessage("random text", { command: "find_shelter", placeDictionary: dictionary }).intent,
      INTENTS.FIND_SHELTER
    );
    assert.equal(
      parseUserMessage("random text", { command: "another_shelter", placeDictionary: dictionary }).intent,
      INTENTS.ANOTHER_SHELTER
    );
    assert.equal(
      parseUserMessage("random text", { command: "show_route", placeDictionary: dictionary }).intent,
      INTENTS.SHOW_ROUTE
    );
    assert.equal(
      parseUserMessage("random text", { command: "help", placeDictionary: dictionary }).intent,
      INTENTS.CAPABILITIES
    );
    assert.equal(
      parseUserMessage("SOS!!!", { command: "help", placeDictionary: dictionary }).intent,
      INTENTS.EMERGENCY
    );
  });

  it("matches all 11 new typed rules ignoring capitals and extra punctuation", () => {
    // 1. Emergency phrases
    for (const msg of ["help me", "SOS!!!", "SAVE ME??", "trapped"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.urgency, "critical", msg);
    }

    // 2. Medical emergency phrases
    for (const msg of ["INJURED!", "Need ambulance!!", "bleeding badly"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.needsAmbulance, true, msg);
    }

    // 3. Hazard check phrases
    for (const msg of ["IS IT SAFE???", "any flood here?", "CYCLONE WARNING!"]) {
      assert.equal(
        parseUserMessage(msg, { placeDictionary: dictionary }).intent,
        INTENTS.CHECK_HAZARD,
        msg
      );
    }

    // 4. Weather info phrases
    for (const [msg, expectedField] of [
      ["rain?", "rain"],
      ["WIND!!", "wind"],
      ["pressure", "pressure"],
      ["ELEVATION??", "elevation"],
    ]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.WEATHER_INFO, msg);
      assert.ok(r.weatherFields.includes(expectedField), msg);
    }

    // 5. Route phrases
    for (const msg of ["route", "DIRECTIONS!", "how to reach?"]) {
      assert.equal(
        parseUserMessage(msg, { placeDictionary: dictionary }).intent,
        INTENTS.SHOW_ROUTE,
        msg
      );
    }

    // 6. Another / blocked phrases
    for (const msg of ["another", "NEXT!", "road blocked?"]) {
      assert.equal(
        parseUserMessage(msg, { placeDictionary: dictionary }).intent,
        INTENTS.ANOTHER_SHELTER,
        msg
      );
    }

    // 7. What to carry
    assert.equal(
      parseUserMessage("WHAT TO CARRY??", { placeDictionary: dictionary }).intent,
      INTENTS.PREP_KIT
    );

    // 8. Safety guidance topics
    assert.equal(
      parseUserMessage("before flood!", { placeDictionary: dictionary }).safetyTopic,
      "before_flood"
    );
    assert.equal(
      parseUserMessage("DURING CYCLONE??", { placeDictionary: dictionary }).safetyTopic,
      "during_cyclone"
    );
    assert.equal(
      parseUserMessage("after flood.", { placeDictionary: dictionary }).safetyTopic,
      "after_flood"
    );

    // 9. Special needs
    for (const msg of ["cannot walk", "elderly", "child", "pregnant"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.ok(r.specialNeeds.length > 0, msg);
      assert.equal(r.urgency, "high", msg);
    }

    // 10. hi / thanks / bye
    assert.equal(parseUserMessage("HI!!!", { placeDictionary: dictionary }).intent, INTENTS.GREETING);
    assert.equal(parseUserMessage("THANKS!", { placeDictionary: dictionary }).intent, INTENTS.THANKS);
    assert.equal(parseUserMessage("bye!!", { placeDictionary: dictionary }).intent, INTENTS.BYE);
  });

  it("detects expanded danger-to-life emergencies and medical_no_diagnose queries", () => {
    for (const msg of ["my dad can't breathe", "chest pain!", "he is unconscious", "snakebite"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.EMERGENCY, msg);
      assert.equal(r.urgency, "critical", msg);
      assert.equal(r.needsAmbulance, true, msg);
    }

    for (const msg of ["what medicine should I take?", "I have a fever and rash", "diagnose this pain"]) {
      const r = parseUserMessage(msg, { placeDictionary: dictionary });
      assert.equal(r.intent, INTENTS.MEDICAL_NO_DIAGNOSE, msg);
      assert.equal(r.urgency, "high", msg);
    }
  });
});
