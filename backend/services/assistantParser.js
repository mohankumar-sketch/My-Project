// Phase 1: Rule-based message parser for AlertX AI (no LLM, no API key).
// Reads a user message and returns: intent, place, urgency, and specialNeeds.
// Places are derived dynamically from loaded AP census and shelter district data
// plus common short aliases (e.g. Konaseema, Nellore, Vizag).

export const MAX_MESSAGE_LENGTH = 2000;

export const INTENTS = Object.freeze({
  EMERGENCY: "emergency",
  UNSUPPORTED_DISASTER: "unsupported_disaster",
  ANOTHER_SHELTER: "another_shelter",
  FIND_SHELTER: "find_shelter",
  GREETING: "greeting",
  UNRELATED: "unrelated",
});

const EMERGENCY_PHRASES = Object.freeze([
  "trapped",
  "drowning",
  "injured",
  "bleeding",
  "cannot move",
  "can't move",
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

const ANOTHER_SHELTER_PHRASES = Object.freeze([
  "another shelter",
  "next shelter",
  "different shelter",
  "other shelter",
  "alternative shelter",
  "another one",
  "next one",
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
  { censusDistricts = [], shelterDistricts = [], placeDictionary } = {}
) {
  const normalizedText = normalizeInput(rawMessage);
  const specialNeeds = findMatchingPhrases(normalizedText, SPECIAL_NEEDS_PHRASES);

  if (normalizedText === "") {
    return {
      intent: INTENTS.GREETING,
      place: null,
      matchedPlaces: [],
      urgency: "low",
      specialNeeds: [],
      emergencyTerms: [],
      normalizedText: "",
    };
  }

  const dictionary =
    Array.isArray(placeDictionary) && placeDictionary.length > 0
      ? placeDictionary
      : buildPlaceDictionary({ censusDistricts, shelterDistricts });

  const matchedPlaces = matchKnownPlaces(normalizedText, dictionary);
  const emergencyTerms = findMatchingPhrases(normalizedText, EMERGENCY_PHRASES);
  const unsupportedTerms = findMatchingPhrases(
    normalizedText,
    UNSUPPORTED_DISASTER_PHRASES
  );
  const anotherShelterTerms = findMatchingPhrases(
    normalizedText,
    ANOTHER_SHELTER_PHRASES
  );
  const disasterOrShelterTerms = findMatchingPhrases(
    normalizedText,
    DISASTER_OR_SHELTER_PHRASES
  );
  const greetingTerms = findMatchingPhrases(normalizedText, GREETING_PHRASES);

  // Strict priority: emergency > unsupported_disaster > another_shelter > find_shelter > greeting > unrelated
  let intent = INTENTS.UNRELATED;
  if (emergencyTerms.length > 0) {
    intent = INTENTS.EMERGENCY;
  } else if (unsupportedTerms.length > 0) {
    intent = INTENTS.UNSUPPORTED_DISASTER;
  } else if (anotherShelterTerms.length > 0) {
    intent = INTENTS.ANOTHER_SHELTER;
  } else if (
    disasterOrShelterTerms.length > 0 ||
    matchedPlaces.length > 0 ||
    specialNeeds.length > 0
  ) {
    intent = INTENTS.FIND_SHELTER;
  } else if (greetingTerms.length > 0) {
    intent = INTENTS.GREETING;
  }

  let urgency = "low";
  if (intent === INTENTS.EMERGENCY || intent === INTENTS.UNSUPPORTED_DISASTER) {
    urgency = "critical";
  } else if (specialNeeds.length > 0) {
    urgency = "high";
  } else if (intent === INTENTS.FIND_SHELTER || intent === INTENTS.ANOTHER_SHELTER) {
    urgency = "normal";
  }

  return {
    intent,
    place: matchedPlaces.length === 1 ? matchedPlaces[0] : null,
    matchedPlaces,
    urgency,
    specialNeeds,
    emergencyTerms,
    normalizedText,
  };
}
