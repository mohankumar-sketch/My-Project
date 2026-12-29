// Phase 1: Rule-based message parser for AlertX AI (no LLM, no API key).
// Reads a user message and returns: intent, place, urgency, and specialNeeds.
// Places are derived dynamically from loaded AP census and shelter district data
// plus common short aliases (e.g. Konaseema, Nellore, Vizag).

export const MAX_MESSAGE_LENGTH = 2000;

export const INTENTS = Object.freeze({
  EMERGENCY: "emergency",
  UNSUPPORTED_DISASTER: "unsupported_disaster",
  MEDICAL_NO_DIAGNOSE: "medical_no_diagnose",
  SAFETY_GUIDE: "safety_guide",
  PREP_KIT: "prep_kit",
  CHECK_HAZARD: "check_hazard",
  WEATHER_INFO: "weather_info",
  SHOW_ROUTE: "show_route",
  ANOTHER_SHELTER: "another_shelter",
  FIND_SHELTER: "find_shelter",
  CAPABILITIES: "capabilities",
  THANKS: "thanks",
  BYE: "bye",
  GREETING: "greeting",
  UNRELATED: "unrelated",
});

export const ALLOWED_COMMANDS = Object.freeze([
  "emergency",
  "check_hazard",
  "find_shelter",
  "another_shelter",
  "show_route",
  "help",
]);

export const COMMAND_TO_INTENT = Object.freeze({
  emergency: INTENTS.EMERGENCY,
  check_hazard: INTENTS.CHECK_HAZARD,
  find_shelter: INTENTS.FIND_SHELTER,
  another_shelter: INTENTS.ANOTHER_SHELTER,
  show_route: INTENTS.SHOW_ROUTE,
  help: INTENTS.CAPABILITIES,
});

const EMERGENCY_PHRASES = Object.freeze([
  "emergency help",
  "need rescue",
  "help me",
  "save me",
  "sos",
  "trapped",
  "drowning",
  "injured",
  "ambulance",
  "bleeding",
  "cannot move",
  "can't move",
  "cannot breathe",
  "can't breathe",
  "not breathing",
  "chest pain",
  "unconscious",
  "heart attack",
  "stroke",
  "choking",
  "dying",
  "collapsed",
  "life in danger",
  "danger to life",
  "serious injury",
  "heavy bleeding",
  "head injury",
  "electrocuted",
  "snake bite",
  "snakebite",
  "poison",
]);

const MEDICAL_EMERGENCY_PHRASES = Object.freeze([
  "injured",
  "ambulance",
  "bleeding",
  "cannot breathe",
  "can't breathe",
  "not breathing",
  "chest pain",
  "unconscious",
  "heart attack",
  "stroke",
  "choking",
  "serious injury",
  "heavy bleeding",
  "head injury",
  "snake bite",
  "snakebite",
  "poison",
]);

const MEDICAL_NO_DIAGNOSE_PHRASES = Object.freeze([
  "diagnose",
  "diagnosis",
  "what medicine",
  "which medicine",
  "should i take",
  "is it broken",
  "do i have",
  "what do i have",
  "what is wrong with me",
  "symptom",
  "symptoms",
  "fever",
  "rash",
  "cough",
  "headache",
  "dizzy",
  "vomiting",
  "stomach pain",
  "infection",
  "fracture",
  "allergic",
]);

const SPECIAL_NEEDS_PHRASES = Object.freeze([
  "cannot walk",
  "can't walk",
  "elderly",
  "grandmother",
  "grandfather",
  "child",
  "baby",
  "pregnant",
  "disabled",
  "wheelchair",
]);

const UNSUPPORTED_DISASTER_PHRASES = Object.freeze([
  "fire",
  "wildfire",
  "earthquake",
  "quake",
]);

const SAFETY_GUIDE_RULES = Object.freeze([
  { topic: "before_flood", phrases: ["before flood", "before a flood", "before floods"] },
  { topic: "during_cyclone", phrases: ["during cyclone", "during a cyclone", "during cyclones"] },
  { topic: "after_flood", phrases: ["after flood", "after a flood", "after floods"] },
  { topic: "during_flood", phrases: ["during flood", "during a flood", "during floods"] },
  { topic: "before_cyclone", phrases: ["before cyclone", "before a cyclone", "before cyclones"] },
  { topic: "after_cyclone", phrases: ["after cyclone", "after a cyclone", "after cyclones"] },
]);

const PREP_KIT_PHRASES = Object.freeze([
  "what to carry",
  "what should i carry",
  "what to pack",
  "things to carry",
  "items to carry",
  "emergency kit",
  "evacuation kit",
  "go bag",
]);

const CHECK_HAZARD_PHRASES = Object.freeze([
  "check hazard here",
  "check hazard",
  "hazard here",
  "hazard status",
  "check zone",
  "my zone",
  "is it safe here",
  "is it safe",
  "am i in a red zone",
  "am i safe",
  "any flood here",
  "cyclone warning",
]);

const WEATHER_INFO_RULES = Object.freeze([
  { field: "rain", phrases: ["rain", "rainfall", "precipitation"] },
  { field: "wind", phrases: ["wind", "wind speed", "gust", "gusts"] },
  { field: "pressure", phrases: ["pressure", "atmospheric pressure"] },
  { field: "elevation", phrases: ["elevation", "altitude"] },
]);

const SHOW_ROUTE_PHRASES = Object.freeze([
  "show route",
  "show the route",
  "route to shelter",
  "get route",
  "draw route",
  "directions",
  "how to reach",
  "how to get there",
  "route",
]);

const ANOTHER_SHELTER_PHRASES = Object.freeze([
  "another shelter",
  "next shelter",
  "different shelter",
  "other shelter",
  "alternative shelter",
  "another one",
  "next one",
  "road blocked",
  "blocked road",
  "another",
  "next",
]);

const CAPABILITIES_PHRASES = Object.freeze([
  "what can you do",
  "how can you help",
  "your commands",
  "capabilities",
]);

const THANKS_PHRASES = Object.freeze([
  "thanks",
  "thank you",
  "thx",
  "tysm",
]);

const BYE_PHRASES = Object.freeze([
  "bye",
  "goodbye",
  "see you",
]);

const DISASTER_OR_SHELTER_PHRASES = Object.freeze([
  "flood",
  "floods",
  "flooding",
  "cyclone",
  "cyclones",
  "cyclonic",
  "storm",
  "heavy rain",
  "rain",
  "shelter",
  "shelters",
  "relief camp",
  "evacuate",
  "evacuation",
  "safe place",
  "refuge",
  "route",
  "nearest",
]);

const GREETING_PHRASES = Object.freeze([
  "hello",
  "hi",
  "hey",
  "namaste",
  "good morning",
  "good afternoon",
  "good evening",
]);

// Common short names mapped strictly to canonical AP district names when present in data.
const SHORT_DISTRICT_ALIASES = Object.freeze([
  { alias: "konaseema", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "ambedkar konaseema", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "spsr nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "sps nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "vizag", canonical: "Visakhapatnam" },
  { alias: "visakha", canonical: "Visakhapatnam" },
]);

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeInput(rawMessage) {
  if (typeof rawMessage !== "string") return "";
  return rawMessage
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/[\u2018\u2019]/g, "'") // curly apostrophes -> straight '
    .replace(/[^a-zA-Z0-9'\s.]/g, " ") // ignore extra punctuation (!, ?, commas, etc.)
    .replace(/\s+/g, " ")
    .trim();
}

function buildWholeWordRegex(phrase) {
  return new RegExp(`(?<![a-z0-9])${escapeRegExp(phrase)}(?![a-z0-9])`, "i");
}

function findMatchingPhrases(text, phrases) {
  const hits = [];
  for (const phrase of phrases) {
    if (buildWholeWordRegex(phrase).test(text)) {
      hits.push(phrase);
    }
  }
  return hits;
}

export function buildPlaceDictionary({
  censusDistricts = [],
  shelterDistricts = [],
} = {}) {
  const canonicalNames = new Set();

  for (const entry of censusDistricts) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name === "string" && name.trim() !== "") {
      canonicalNames.add(name.trim());
    }
  }

  for (const name of shelterDistricts) {
    if (typeof name === "string" && name.trim() !== "") {
      canonicalNames.add(name.trim());
    }
  }

  const patterns = [];
  const added = new Set();

  for (const canonical of canonicalNames) {
    const key = canonical.toLowerCase();
    if (!added.has(key)) {
      added.add(key);
      patterns.push({ term: canonical, canonical });
    }
  }

  for (const { alias, canonical } of SHORT_DISTRICT_ALIASES) {
    const matchedCanonical = [...canonicalNames].find(
      (n) => n.toLowerCase() === canonical.toLowerCase()
    );
    if (matchedCanonical && !added.has(alias.toLowerCase())) {
      added.add(alias.toLowerCase());
      patterns.push({ term: alias, canonical: matchedCanonical });
    }
  }

  // Match longest place names first so full names match before shorter substrings.
  patterns.sort((a, b) => b.term.length - a.term.length);
  return patterns;
}

export function matchKnownPlaces(text, placeDictionary = []) {
  if (!text || !Array.isArray(placeDictionary) || placeDictionary.length === 0) {
    return [];
  }
  const found = new Set();
  for (const { term, canonical } of placeDictionary) {
    if (buildWholeWordRegex(term).test(text)) {
      found.add(canonical);
    }
  }
  return [...found];
}

export function parseUserMessage(
  rawMessage,
  { censusDistricts = [], shelterDistricts = [], placeDictionary, command = null } = {}
) {
  const normalizedText = normalizeInput(rawMessage);
  const specialNeeds = findMatchingPhrases(normalizedText, SPECIAL_NEEDS_PHRASES);
  const medicalTerms = findMatchingPhrases(normalizedText, MEDICAL_EMERGENCY_PHRASES);
  const normalizedCommand =
    typeof command === "string" && Object.hasOwn(COMMAND_TO_INTENT, command.trim().toLowerCase())
      ? command.trim().toLowerCase()
      : null;

  if (normalizedText === "" && !normalizedCommand) {
    return {
      intent: INTENTS.GREETING,
      place: null,
      matchedPlaces: [],
      urgency: "low",
      specialNeeds: [],
      emergencyTerms: [],
      needsAmbulance: false,
      safetyTopic: null,
      weatherFields: [],
      command: null,
      normalizedText: "",
    };
  }

  const dictionary =
    Array.isArray(placeDictionary) && placeDictionary.length > 0
      ? placeDictionary
      : buildPlaceDictionary({ censusDistricts, shelterDistricts });

  const matchedPlaces = matchKnownPlaces(normalizedText, dictionary);
  const emergencyTerms = findMatchingPhrases(normalizedText, EMERGENCY_PHRASES);
  const medicalNoDiagnoseTerms = findMatchingPhrases(
    normalizedText,
    MEDICAL_NO_DIAGNOSE_PHRASES
  );
  const unsupportedTerms = findMatchingPhrases(
    normalizedText,
    UNSUPPORTED_DISASTER_PHRASES
  );
  const safetyMatch = SAFETY_GUIDE_RULES.find(
    (rule) => findMatchingPhrases(normalizedText, rule.phrases).length > 0
  );
  const prepKitTerms = findMatchingPhrases(normalizedText, PREP_KIT_PHRASES);
  const checkHazardTerms = findMatchingPhrases(normalizedText, CHECK_HAZARD_PHRASES);
  const weatherFields = WEATHER_INFO_RULES.filter(
    (rule) => findMatchingPhrases(normalizedText, rule.phrases).length > 0
  ).map((rule) => rule.field);
  const showRouteTerms = findMatchingPhrases(normalizedText, SHOW_ROUTE_PHRASES);
  const anotherShelterTerms = findMatchingPhrases(
    normalizedText,
    ANOTHER_SHELTER_PHRASES
  );
  const capabilitiesTerms = findMatchingPhrases(
    normalizedText,
    CAPABILITIES_PHRASES
  );
  const disasterOrShelterTerms = findMatchingPhrases(
    normalizedText,
    DISASTER_OR_SHELTER_PHRASES
  );
  const asksForShelterExplicitly = /\b(shelter|shelters|evacuate|evacuation|relief camp|safe place|refuge)\b/i.test(
    normalizedText
  );
  const thanksTerms = findMatchingPhrases(normalizedText, THANKS_PHRASES);
  const byeTerms = findMatchingPhrases(normalizedText, BYE_PHRASES);
  const greetingTerms = findMatchingPhrases(normalizedText, GREETING_PHRASES);

  // Fixed command IDs bypass keyword matching while still allowing emergency terms to take priority.
  let intent = INTENTS.UNRELATED;
  if (emergencyTerms.length > 0 || normalizedCommand === "emergency") {
    intent = INTENTS.EMERGENCY;
  } else if (normalizedCommand) {
    intent = COMMAND_TO_INTENT[normalizedCommand];
  } else if (unsupportedTerms.length > 0) {
    intent = INTENTS.UNSUPPORTED_DISASTER;
  } else if (medicalNoDiagnoseTerms.length > 0) {
    intent = INTENTS.MEDICAL_NO_DIAGNOSE;
  } else if (safetyMatch) {
    intent = INTENTS.SAFETY_GUIDE;
  } else if (prepKitTerms.length > 0) {
    intent = INTENTS.PREP_KIT;
  } else if (checkHazardTerms.length > 0) {
    intent = INTENTS.CHECK_HAZARD;
  } else if (weatherFields.length > 0 && !asksForShelterExplicitly) {
    intent = INTENTS.WEATHER_INFO;
  } else if (showRouteTerms.length > 0) {
    intent = INTENTS.SHOW_ROUTE;
  } else if (anotherShelterTerms.length > 0) {
    intent = INTENTS.ANOTHER_SHELTER;
  } else if (
    disasterOrShelterTerms.length > 0 ||
    matchedPlaces.length > 0 ||
    specialNeeds.length > 0
  ) {
    intent = INTENTS.FIND_SHELTER;
  } else if (capabilitiesTerms.length > 0) {
    intent = INTENTS.CAPABILITIES;
  } else if (thanksTerms.length > 0) {
    intent = INTENTS.THANKS;
  } else if (byeTerms.length > 0) {
    intent = INTENTS.BYE;
  } else if (greetingTerms.length > 0) {
    intent = INTENTS.GREETING;
  }

  let urgency = "low";
  if (intent === INTENTS.EMERGENCY || intent === INTENTS.UNSUPPORTED_DISASTER) {
    urgency = "critical";
  } else if (intent === INTENTS.MEDICAL_NO_DIAGNOSE) {
    urgency = "high";
  } else if (specialNeeds.length > 0) {
    urgency = "high";
  } else if (
    intent === INTENTS.FIND_SHELTER ||
    intent === INTENTS.ANOTHER_SHELTER ||
    intent === INTENTS.SHOW_ROUTE ||
    intent === INTENTS.CHECK_HAZARD ||
    intent === INTENTS.WEATHER_INFO
  ) {
    urgency = "normal";
  }

  return {
    intent,
    place: matchedPlaces.length === 1 ? matchedPlaces[0] : null,
    matchedPlaces,
    urgency,
    specialNeeds,
    emergencyTerms,
    needsAmbulance: medicalTerms.length > 0,
    safetyTopic: safetyMatch?.topic ?? null,
    weatherFields,
    command: normalizedCommand,
    normalizedText,
  };
}
