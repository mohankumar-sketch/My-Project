// Phase 1: Unicode-safe rule-based message parser for AlertX AI.
// Keeps \p{L}, \p{M}, and \p{N} with the /u flag so Telugu and Hindi words stay unchanged.
// Emergency rules (fire, injury, drowning, help) run FIRST in English, Telugu, and Hindi,
// with negation checks so phrases like "no fire" or "అగ్ని లేదు" do not falsely trigger alerts.
// No external LLM calls; optional local classifier hook lives in assistantActionRegistry.js.

import {
  ACTION_IDS,
  validateActionList,
} from "./assistantActionRegistry.js";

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
  OPEN_DIRECTIONS: "open_directions",
  ANOTHER_SHELTER: "another_shelter",
  FIND_SHELTER: "find_shelter",
  SHOW_ALERTS: "show_alerts",
  OPEN_TELEMETRY: "open_telemetry",
  SWITCH_MAP_TYPE: "switch_map_type",
  OPEN_HISTORY: "open_history",
  SHARE_LOCATION: "share_location",
  LOCATE_ON_MAP: "locate_on_map",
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
  "open_directions",
  "open_telemetry",
  "show_alerts",
  "switch_map_type",
  "open_history",
  "share_location",
  "locate_on_map",
  "help",
]);

export const COMMAND_TO_INTENT = Object.freeze({
  emergency: INTENTS.EMERGENCY,
  check_hazard: INTENTS.CHECK_HAZARD,
  find_shelter: INTENTS.FIND_SHELTER,
  another_shelter: INTENTS.ANOTHER_SHELTER,
  show_route: INTENTS.SHOW_ROUTE,
  open_directions: INTENTS.OPEN_DIRECTIONS,
  open_telemetry: INTENTS.OPEN_TELEMETRY,
  show_alerts: INTENTS.SHOW_ALERTS,
  switch_map_type: INTENTS.SWITCH_MAP_TYPE,
  open_history: INTENTS.OPEN_HISTORY,
  share_location: INTENTS.SHARE_LOCATION,
  locate_on_map: INTENTS.LOCATE_ON_MAP,
  help: INTENTS.CAPABILITIES,
});

// ---- Multilingual emergency rules (run FIRST) ----
const EMERGENCY_PHRASES = Object.freeze([
  // English — help / SOS / rescue
  "emergency help",
  "need rescue",
  "help me",
  "save me",
  "sos",
  "help",
  // English — drowning / trapped / urgent flood danger
  "drowning",
  "swept away",
  "trapped",
  "stuck in flood",
  "stuck on the roof",
  "stuck on roof",
  "trapped on the roof",
  "trapped on roof",
  "water is entering my house",
  "water entering my house",
  "water entering house",
  "water entered my house",
  "house is flooded",
  "can't get out",
  "cannot get out",
  // English — injury / medical emergency
  "injured",
  "injury",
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
  // Telugu — help / drowning / injury
  "సహాయం",
  "సహాయం చేయండి",
  "కాపాడండి",
  "రక్షించండి",
  "అత్యవసరం",
  "మునిగిపోతున్న",
  "మునిగిపోతున్నాను",
  "మునిగిపోతున్నాడు",
  "మునిగిపోతోంది",
  "మునిగిపోతున్నారు",
  "మునిగిపోయాడు",
  "చిక్కుకున్నాను",
  "చిక్కుకున్నాం",
  "ఇంట్లో నీళ్లు వస్తున్నాయి",
  "ఇంట్లోకి నీళ్లు",
  "పైకప్పుపై చిక్కుకున్నాం",
  "పైకప్పుపై చిక్కుకున్నాను",
  "కొట్టుకుపోతున్న",
  "కొట్టుకుపోతున్నాడు",
  "గాయం",
  "గాయపడ్డారు",
  "గాయపడ్డాను",
  "రక్తస్రావం",
  "రక్తం వస్తోంది",
  "అంబులెన్స్",
  "ఛాతీ నొప్పి",
  "అపస్మారక",
  "శ్వాస తీసుకోలేకపోతున్నాను",
  "శ్వాస తీసుకోవడం లేదు",
  "శ్వాస ఆగిపోయింది",
  "ఊపిరి ఆడటం లేదు",
  "ఊపిరి తీసుకోవడం లేదు",
  "పాము కాటు",
  // Romanized Telugu (Tenglish) emergencies
  "kapadandi",
  "sahayam",
  "munigipothunna",
  "munigipothunnadu",
  "chikkukunna",
  "chikkukunnam",
  "intlo neellu vastunnayi",
  "intlo neellu",
  "intlo water",
  "gayalu",
  "raktham",
  // Hindi — help / drowning / injury / urgent flood danger
  "मदद",
  "मदद करो",
  "बचाओ",
  "बचाइए",
  "आपातकाल",
  "इमरजेंसी",
  "डूब रहा",
  "डूब रही",
  "डूब रहे",
  "डूबने",
  "फंस गया",
  "फंस गई",
  "फंस गए",
  "छत पर फंसे हैं",
  "छत पर फंसा हूं",
  "घर में पानी आ गया",
  "घर में पानी भर गया",
  "बह रहा",
  "घायल",
  "चोट",
  "चोट लगी",
  "खून बह रहा",
  "खून",
  "एम्बुलेंस",
  "सीने में दर्द",
  "बेहोश",
  "सांस नहीं",
  "सांस नहीं ले रहा",
  "सांस नहीं ले रही",
  "सांप काट",
  // Romanized Hindi (Hinglish) emergencies
  "bachao",
  "bachaao",
  "bachaiye",
  "madad",
  "madad karo",
  "doob raha",
  "doob rahi",
  "doob rahe",
  "phans gaya",
  "phans gayi",
  "fans gaya",
  "ghar mein paani aa gaya",
  "ghar me pani aa gaya",
  "ghar mein pani aa gaya",
  "chhat par phanse",
  "chhat par fanse",
  "ghayal",
  "chot lagi",
  "khoon beh",
  "saans nahi",
  "saans nahi le raha",
]);

const MEDICAL_EMERGENCY_PHRASES = Object.freeze([
  // English
  "injured",
  "injury",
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
  // Telugu
  "గాయం",
  "గాయపడ్డారు",
  "గాయపడ్డాను",
  "రక్తస్రావం",
  "రక్తం వస్తోంది",
  "అంబులెన్స్",
  "ఛాతీ నొప్పి",
  "అపస్మారక",
  "శ్వాస తీసుకోలేకపోతున్నాను",
  "శ్వాస తీసుకోవడం లేదు",
  "శ్వాస ఆగిపోయింది",
  "ఊపిరి ఆడటం లేదు",
  "ఊపిరి తీసుకోవడం లేదు",
  "పాము కాటు",
  "gayalu",
  "raktham",
  // Hindi
  "घायल",
  "चोट",
  "चोट लगी",
  "खून बह रहा",
  "खून",
  "एम्बुलेंस",
  "सीने में दर्द",
  "बेहोश",
  "सांस नहीं",
  "सांस नहीं ले रहा",
  "सांस नहीं ले रही",
  "सांप काट",
  "ghayal",
  "chot lagi",
  "khoon beh",
  "saans nahi",
  "saans nahi le raha",
]);

const UNSUPPORTED_DISASTER_PHRASES = Object.freeze([
  // English
  "fire",
  "wildfire",
  "earthquake",
  "quake",
  // Telugu
  "అగ్ని",
  "మంటలు",
  "నిప్పు",
  "భూకంపం",
  // Romanized Telugu (Tenglish)
  "mantalu",
  "nippu",
  "agni",
  "bhookampam",
  // Hindi
  "आग",
  "अग्नि",
  "भूकंप",
  // Romanized Hindi (Hinglish)
  "aag",
  "aag lagi",
  "aag lagi hai",
  "bhukamp",
]);

// Phrases that inherently express danger via negation — must NEVER be suppressed as negated.
const SELF_NEGATED_EMERGENCY_PHRASES = Object.freeze(
  new Set([
    "not breathing",
    "cannot breathe",
    "can't breathe",
    "cannot move",
    "can't move",
    "can't get out",
    "cannot get out",
    "శ్వాస తీసుకోలేకపోతున్నాను",
    "శ్వాస తీసుకోవడం లేదు",
    "ఊపిరి ఆడటం లేదు",
    "ఊపిరి తీసుకోవడం లేదు",
    "सांस नहीं",
    "सांस नहीं ले रहा",
    "सांस नहीं ले रही",
    "saans nahi",
    "saans nahi le raha",
  ])
);

// Post-term negation patterns (strictly scoped to Telugu & Hindi post-verbal negation
// so phrases like English "the fire is not stopping" are NOT wrongly negated).
const POST_TERM_NEGATION_PATTERNS = Object.freeze([
  // Telugu post-verbal negations
  /^\s*(?:లేదు|కాదు|కాలేదు|అవసరం\s+లేదు|లేవు|పడలేదు|పోవడం\s+లేదు|పోవట్లేదు)(?![\p{L}\p{M}\p{N}])/u,
  // Hindi post-verbal negations
  /^\s*(?:नहीं|नही|मत|न\s+है|नहीं\s+है|नहीं\s+लगी|नहीं\s+चाहिए|नहीं\s+रहा|नहीं\s+रही)(?![\p{L}\p{M}\p{N}])/u,
  // Romanized Hinglish / Tenglish negations
  /^\s*(?:nahi|nahin|nahi\s+hai|ledu|kaadu|kaledu)(?![\p{L}\p{M}\p{N}])/iu,
]);

// Non-emergency phrases containing "help" or "fire" (e.g. "how can you help", "fire safety tips").
const SAFE_CONTEXT_HELP_PHRASES = Object.freeze([
  "what can you do",
  "how can you help",
  "how do you help",
  "can you help me find",
  "help me find",
  "fire safety",
  "fire drill",
  "అగ్ని భద్రత",
  "आग से सुरक्षा",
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
  "వృద్ధులు",
  "పిల్లలు",
  "గర్భిణి",
  "बुजुर्ग",
  "बच्चा",
  "गर्भवती",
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
  "cyclone eppudu vastundi",
  "when will the cyclone",
  "cyclone arrival",
  "landfall time",
  "cyclone kab aayega",
  "is the road flooded",
  "road flooded",
  "roads flooded",
  "water on the road",
  "రోడ్డు మునిగిందా",
  "తుఫాను ఎప్పుడు వస్తుంది",
  "चक्रवात कब आएगा",
  "सड़क पर पानी है",
  "ప్రమాదం",
  "ప్రమాద జోన్",
  "ఇక్కడ సురక్షితమా",
  "खतरा",
  "क्या यह सुरक्षित है",
  "जोखिम",
]);

const CYCLONE_ETA_QUESTION_PHRASES = Object.freeze([
  "cyclone eppudu vastundi",
  "when will the cyclone",
  "cyclone arrival",
  "landfall time",
  "cyclone kab aayega",
  "తుఫాను ఎప్పుడు వస్తుంది",
  "चक्रवात कब आएगा",
]);

const ROAD_FLOOD_QUESTION_PHRASES = Object.freeze([
  "is the road flooded",
  "road flooded",
  "roads flooded",
  "water on the road",
  "రోడ్డు మునిగిందా",
  "सड़क पर पानी है",
]);

const WEATHER_INFO_RULES = Object.freeze([
  { field: "rain", phrases: ["rain", "rainfall", "precipitation", "వర్షం", "बारिश"] },
  { field: "wind", phrases: ["wind", "wind speed", "gust", "gusts", "గాలి", "हवा"] },
  { field: "pressure", phrases: ["pressure", "atmospheric pressure", "పీడనం", "दबाव"] },
  { field: "elevation", phrases: ["elevation", "altitude", "ఎత్తు", "ऊंचाई"] },
]);

const SHOW_ROUTE_PHRASES = Object.freeze([
  "show route",
  "show the route",
  "route to shelter",
  "route there",
  "get route",
  "draw route",
  "how to reach",
  "how to get there",
  "route",
  "directions",
  "మార్గం",
  "దారి చూపు",
  "రాస్తా",
  "रास्ता",
  "मार्ग",
  "रूट",
]);

const OPEN_DIRECTIONS_PHRASES = Object.freeze([
  "open directions",
  "navigate",
  "google maps",
  "turn by turn",
  "దిశలు",
  "నావిగేట్",
  "दिशा-निर्देश",
  "नेविगेट",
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
  "మరొక ఆశ్రయం",
  "వేరే ఆశ్రయం",
  "दूसरा आश्रय",
  "अन्य शेल्टर",
]);

const SHOW_ALERTS_PHRASES = Object.freeze([
  "show alerts",
  "open alerts",
  "alerts",
  "imd alerts",
  "warnings",
  "హెచ్చరికలు",
  "అలర్ట్",
  "अलर्ट",
  "चेतावनी",
]);

const OPEN_TELEMETRY_PHRASES = Object.freeze([
  "live telemetry",
  "open telemetry",
  "telemetry",
  "live readings",
  "లైవ్ డేటా",
  "టెలిమెట్రీ",
  "लाइव डेटा",
  "टेलीमेट्री",
]);

const OPEN_HISTORY_PHRASES = Object.freeze([
  "chat history",
  "open history",
  "show history",
  "past chats",
  "history",
  "చాట్ హిస్టరీ",
  "పాత చాట్లు",
  "चैट हिस्ट्री",
  "पुराने चैट",
]);

const SHARE_LOCATION_PHRASES = Object.freeze([
  "share my location",
  "share location",
  "send my location",
  "నా లొకేషన్ షేర్",
  "లొకేషన్ పంపు",
  "लोकेशन शेयर",
  "मेरा स्थान साझा",
]);

const LOCATE_ON_MAP_PHRASES = Object.freeze([
  "locate on map",
  "show on map",
  "find on map",
  "zoom to",
  "మ్యాప్‌లో చూపు",
  "मैप पर दिखाओ",
]);

const SWITCH_MAP_RULES = Object.freeze([
  { mapType: "satellite", phrases: ["satellite view", "satellite map", "satellite", "శాటిలైట్", "ఉపగ్రహ", "सैटेलाइट"] },
  { mapType: "windy", phrases: ["windy view", "windy map", "switch to windy", "open windy", "windy", "విండీ", "विंडी"] },
  { mapType: "standard", phrases: ["standard view", "standard map", "normal map", "default map", "స్టాండర్డ్", "सामान्य मैप", "स्टैंडर्ड"] },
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
  "ధన్యవాదాలు",
  "धन्यवाद",
  "शुक्रिया",
]);

const BYE_PHRASES = Object.freeze([
  "bye",
  "goodbye",
  "see you",
]);

const DISASTER_OR_SHELTER_PHRASES = Object.freeze([
  // English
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
  "safe shelter",
  "safe shelters",
  "relief camp",
  "evacuate",
  "evacuation",
  "safe place",
  "refuge",
  "nearest",
  // Telugu
  "ఆశ్రయం",
  "ఆశ్రయాలు",
  "సురక్షిత ఆశ్రయం",
  "సురక్షిత ఆశ్రయాలు",
  "షెల్టర్",
  "వరద",
  "తుఫాను",
  "పునరావాసం",
  // Hindi
  "आश्रय",
  "सुरक्षित आश्रय",
  "शेल्टर",
  "राहत शिविर",
  "बाढ़",
  "चक्रवात",
  "तूफान",
]);

const GREETING_PHRASES = Object.freeze([
  "hello",
  "hi",
  "hey",
  "namaste",
  "good morning",
  "good afternoon",
  "good evening",
  "నమస్కారం",
  "नमस्ते",
]);

// Short English, Telugu, and Hindi aliases mapped strictly to canonical AP district names.
const SHORT_DISTRICT_ALIASES = Object.freeze([
  { alias: "konaseema", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "ambedkar konaseema", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "కోనసీమ", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "कोनसीमा", canonical: "Dr. B.R. Ambedkar Konaseema" },
  { alias: "spsr nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "sps nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "nellore", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "నెల్లూరు", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "नेल्लोर", canonical: "Sri Potti Sriramulu Nellore" },
  { alias: "vizag", canonical: "Visakhapatnam" },
  { alias: "visakha", canonical: "Visakhapatnam" },
  { alias: "విశాఖపట్నం", canonical: "Visakhapatnam" },
  { alias: "విశాఖ", canonical: "Visakhapatnam" },
  { alias: "వైజాగ్", canonical: "Visakhapatnam" },
  { alias: "विशाखापत्तनम", canonical: "Visakhapatnam" },
  { alias: "विजाग", canonical: "Visakhapatnam" },
  { alias: "కాకినాడ", canonical: "Kakinada" },
  { alias: "काकीनाडा", canonical: "Kakinada" },
  { alias: "శ్రీకాకుళం", canonical: "Srikakulam" },
  { alias: "श्रीकाकुलम", canonical: "Srikakulam" },
  { alias: "కృష్ణ", canonical: "Krishna" },
  { alias: "कृष्णा", canonical: "Krishna" },
  { alias: "బాపట్ల", canonical: "Bapatla" },
  { alias: "बापटला", canonical: "Bapatla" },
  { alias: "ప్రకాశం", canonical: "Prakasam" },
  { alias: "प्रकासम", canonical: "Prakasam" },
  { alias: "అనకాపల్లి", canonical: "Anakapalli" },
  { alias: "अनकापल्ली", canonical: "Anakapalli" },
]);

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Unicode-safe normalizer preserving ALL letters (\p{L}), combining marks /
 * vowel signs / virama (\p{M}), and numbers (\p{N}) with the /u flag so Telugu
 * and Hindi words remain completely unchanged.
 */
export function normalizeInput(rawMessage) {
  if (typeof rawMessage !== "string") return "";
  return rawMessage
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}'\s.]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectLanguage(rawMessage) {
  const s = String(rawMessage || "");
  if (/[\u0C00-\u0C7F]/u.test(s)) return "te";
  if (/[\u0900-\u097F]/u.test(s)) return "hi";
  return "en";
}

function buildWholeWordRegex(phrase) {
  return new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{M}\\p{N}])`,
    "iu"
  );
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

function splitIntoClauses(rawMessage) {
  return String(rawMessage || "")
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/[\u2018\u2019]/g, "'")
    .split(/(?:[,.!?;]|(?<![\p{L}\p{M}\p{N}])(?:but|however|except|కానీ|लेकिन)(?![\p{L}\p{M}\p{N}]))/iu)
    .map((c) => normalizeInput(c))
    .filter(Boolean);
}

function isPhraseNegatedInClause(clause, phrase) {
  if (SELF_NEGATED_EMERGENCY_PHRASES.has(phrase.toLowerCase())) {
    return false;
  }
  const re = buildWholeWordRegex(phrase);
  const match = re.exec(clause);
  if (!match) return false;
  const before = clause.slice(0, match.index);
  const after = clause.slice(match.index + match[0].length);
  // Prefix negation directly before term (English / Hinglish / Hindi "नहीं")
  if (/(?<![\p{L}\p{M}\p{N}])(?:no|not|never|no\s+longer|without|don't|dont|do not|didn't|did not|isn't|is not|aren't|are not|none|false alarm|just asking about|asking about|tips for|safety about|koi\s+nahi|nahi|nahin)\s+(?:a\s+|an\s+|any\s+|real\s+|in\s+|me\s+|need\s+|have\s+|being\s+)?$/iu.test(before)) {
    return true;
  }
  // Hypothetical / informational question clause should not trigger phrase emergencies.
  if (NON_EMERGENCY_SITUATION_PATTERNS.some((p) => p.test(clause))) {
    return true;
  }
  // Post-term negation (strictly anchored immediately after the matched phrase).
  // Never match English "is not stopping" as negating "fire".
  if (POST_TERM_NEGATION_PATTERNS.some((p) => p.test(after))) {
    return true;
  }
  if (/^\s*(?:is\s+not\s+(?:a\s+fire|real|true|happening)|isn't\s+(?:real|true|happening)|is\s+false|has\s+stopped|is\s+over|was\s+fake|is\s+a\s+drill|drill|safety|tips|info|information)\b/iu.test(after)) {
    return true;
  }
  return false;
}

// ---- Multilingual emergency situation rules (general patterns, not exact sentences) ----
// Covers: (1) unconscious / not waking, (2) water rising to waist/chest/neck/knee,
// (3) trapped/stranded by water, (4) vehicle being swept away / sinking.
const EMERGENCY_SITUATION_PATTERNS = Object.freeze([
  // 1. Unconscious or not waking (medical = true)
  {
    id: "unconscious_en",
    medical: true,
    regex:
      /(?<![\p{L}\p{M}\p{N}])(?:not|isn't|isnt|won't|wont|can't|cant|unable\s+to|stopped)\s+(?:[\p{L}\p{M}]+\s+){0,2}(?:wak(?:e|ing)\s*up|respond(?:ing)?|conscious|opening\s+(?:his|her|their)?\s*eyes)|(?<![\p{L}\p{M}\p{N}])(?:unresponsive|passed\s+out|fainted|blacked\s+out|lost\s+consciousness|collapsed\s+and\s+(?:not|isn't|won't|can't)|fell\s+(?:down\s+)?and\s+(?:is\s+|isn't\s+|won't\s+|can't\s+|not\s+)?(?:not\s+)?(?:wak|respond|mov|conscious))(?![\p{L}\p{M}\p{N}])/iu,
  },
  {
    id: "unconscious_te",
    medical: true,
    regex:
      /(?:స్పృహ\s*(?:లేదు|కోల్పో|తప్ప|రాలేదు|లేకుండా)|లేవడం\s*లేదు|లేవట్లేదు|మేల్కోవడం\s*లేదు|పలకడం\s*లేదు|కదలడం\s*లేదు|పడిపోయి\s*(?:లేవడం|కదలడం|స్పృహ)|స్పృహలో\s*లేరు|స్పృహలో\s*లేడు|స్పృహలో\s*లేదు)/u,
  },
  {
    id: "unconscious_hi",
    medical: true,
    regex:
      /(?:होश\s*(?:नहीं|खो|में\s*नहीं|गया)|बेसुध|उठ\s*नहीं\s*(?:रहा|रही|रहे)|जग\s*नहीं\s*(?:रहा|रही|रहे)|हिल\s*नहीं\s*(?:रहा|रही|रहे)|गिरकर\s*बेहोश|जवाब\s*नहीं\s*दे\s*(?:रहा|रही|रहे))/u,
  },
  {
    id: "unconscious_rom",
    medical: true,
    regex:
      /(?:conscious|spruha|spruhalo|hosh)\s*(?:ga\s+|lo\s+|me\s+|mein\s+)?(?:ledu|leru|lekapoth|nahi|nahin|kho|tapp)|(?:levadam|melkovadam|palakadam|uth|utth|jag)\s+(?:ledu|leru|nahi|nahin)|(?<![\p{L}\p{M}\p{N}])(?:behosh|unconscious|fainted|passed\s+out)(?![\p{L}\p{M}\p{N}])/iu,
  },

  // 2. Water rising to waist / chest / knee / neck / shoulder / head (medical = false)
  {
    id: "water_level_en",
    medical: false,
    regex:
      /(?:water|floodwater|flood)\s+(?:level\s+)?(?:has\s+|is\s+|was\s+|already\s+|now\s+)?(?:risen|rising|reached|reaching|up\s+to|came\s+up\s+to|come\s+up\s+to|above|till|over|entering|pouring\s+into|flooded)\s+(?:[\p{L}\p{M}]+\s+){0,3}(?:waist|chest|neck|knee|knees|shoulder|shoulders|head|thigh|thighs|roof|terrace|second\s+floor|first\s+floor|ground\s+floor|ceiling|window|bed|room|house|home)|(?:waist|chest|neck|knee|shoulder)[\s-]*deep\s+(?:water|flood|floodwater)|(?:water|flood)\s+(?:level\s+)?(?:keeps?\s+rising|rising\s+fast|getting\s+higher)/iu,
  },
  {
    id: "water_level_te",
    medical: false,
    regex:
      /(?:నీళ్లు|నీరు|వరద\s*నీళ్లు|వరద).{0,28}(?:నడుము|ఛాతీ|మోకాళ్ల|మోకాలి|గొంతు|భుజం|తల|పైకప్పు|ఇంట్లో|ఇంటిలో|లోపలికి|గదిలో).{0,20}(?:వచ్చాయి|వస్తున్నాయి|వచ్చింది|చేరింది|చేరాయి|ఎక్కింది|ఎక్కుతున్నాయి|పెరుగుతోంది|పెరుగుతున్నాయి|వరకు|మునిగి)|(?:నడుము|ఛాతీ|గొంతు|మోకాలి|మోకాళ్ల)\s*(?:వరకు|లోతు)\s*(?:నీళ్లు|నీరు|వరద)/u,
  },
  {
    id: "water_level_hi",
    medical: false,
    regex:
      /(?:पानी|बाढ़(?:\s*का\s*पानी)?).{0,28}(?:कमर|छाती|सीने|घुटने|घुटनों|गले|कंधे|सिर|छत|कमरे|घर|मंजिल).{0,20}(?:तक|आ\s*गया|आ\s*गई|भर\s*गया|भर\s*गई|पहुंच\s*गया|पहुंच\s*गई|चढ़\s*रहा|बढ़\s*रहा|ऊपर|डूब)|(?:कमर|छाती|सीने|गले|घुटनों)\s*(?:तक|बराबर|जितना)\s*(?:पानी|बाढ़)/u,
  },
  {
    id: "water_level_rom",
    medical: false,
    regex:
      /(?:neellu|neeru|water|pani|paani).{0,26}(?:nadumu|chaathi|chati|chest|waist|neck|knee|mokaallu|kamar|seene|gale|ghutne|roof|chhat|floor|room|intlo|ghar).{0,20}(?:varaku|vachayi|vastunnayi|vachindi|perugut|tak|aa\s+gaya|aa\s+gayi|bhar|badh|chad|up|lo)|(?:waist|chest|neck|nadumu|kamar|chati|chaathi)\s*(?:varaku|tak|deep|level)\s*(?:neellu|pani|paani|water)|(?:pani|paani|neellu)\s+(?:badh|bhad|chad|perugut)\s*(?:raha|rahi|rha|undi|unnayi)/iu,
  },

  // 3. Trapped / stranded by water or unable to get out (medical = false)
  {
    id: "trapped_en",
    medical: false,
    regex:
      /(?:trapped|stuck|stranded|cornered|surrounded|marooned)\s+(?:by|in|inside|on|due\s+to|with)\s+(?:[\p{L}\p{M}]+\s+){0,3}(?:water|flood|floodwater|house|home|room|roof|terrace|building|car|bus|bridge|tree|island|village|area)|(?:can't|cant|cannot|unable\s+to)\s+(?:get\s+out|escape|leave|come\s+out|step\s+out|go\s+out)(?:.{0,24}(?:water|flood|rain|house|home|room|roof|terrace|here))?|(?<![\p{L}\p{M}\p{N}])(?:we\s+are|i\s+am|we're|i'm|family\s+is|people\s+are|kids\s+are)\s+(?:stuck|stranded|trapped|cut\s+off)(?![\p{L}\p{M}\p{N}])/iu,
  },
  {
    id: "trapped_te",
    medical: false,
    regex:
      /(?:బయటకు|బయటికి)\s*(?:రాలేకపోతున్న|వెళ్లలేకపోతున్న|వెళ్ళలేకపోతున్న|రాలేము|రాలేకపోయాం|వెళ్లలేము)|(?:నీళ్లలో|వరదలో|ఇంట్లో|మేడపై|పైకప్పుపై|కారులో|గ్రామంలో)\s*(?:చిక్కుకు|ఇరుక్కు|ఆగిపోయ)|(?:చిక్కుకు|ఇరుక్కు)(?:పోయాం|పోయాను|పోయారు|న్నాం|న్నాను|న్నారు)/u,
  },
  {
    id: "trapped_hi",
    medical: false,
    regex:
      /(?:बाहर\s+नहीं\s+(?:निकल|जा|आ)\s*(?:सक|पा))|(?:पानी|बाढ़|छत|घर|कमरे|गाड़ी|कार|बस|गांव)\s*(?:में|पर|के\s*अंदर)\s*(?:.{0,12})?(?:फंस|फँस|अटक|घिर)\s*(?:गए|गया|गई|हैं|हूं|हूँ)|(?:फंस|फँस|घिर)\s*(?:गए|गया|गई|चुके)\s*(?:हैं|हूं|हूँ)/u,
  },
  {
    id: "trapped_rom",
    medical: false,
    regex:
      /(?:bayataku|bayatiki|bahar|baahar)\s*(?:raleka|raaleka|vella\s*leka|nahi\s+nikal|nikal\s+nahi)|(?:phas|fas|fans|chikkuk|irukkuk)\s*(?:gaye|gaya|gayi|poya|poyam|kunna|kunnam|hai)|(?:roof|chhat|terrace|paikappu|medapai|intlo|car\s*lo|water\s*lo|pani\s*me|paani\s*mein|ghar\s*me|ghar\s*mein)\s*.{0,14}(?:phas|fas|stuck|trapped|stranded|chikkuk|irukkuk)/iu,
  },

  // 4. Vehicle being swept away / washed away / sinking (medical = false)
  {
    id: "vehicle_swept_en",
    medical: false,
    regex:
      /(?:car|bike|scooter|bus|auto|van|truck|vehicle|lorry|tractor|boat|rickshaw|jeep|ambulance)\s+(?:is\s+|was\s+|got\s+|getting\s+|being\s+|almost\s+)?(?:swept\s+away|washed\s+away|carried\s+away|drifting|floating|submerged|sinking|underwater|filling\s+with\s+water|stuck\s+in\s+(?:flood|water|deep))|(?:swept\s+away|washed\s+away|carried\s+away)\s+(?:by|in)\s+(?:the\s+)?(?:flood|water|current|stream|river)/iu,
  },
  {
    id: "vehicle_swept_te",
    medical: false,
    regex:
      /(?:కారు|బైక్|స్కూటర్|బస్సు|ఆటో|లారీ|వ్యాన్|వాహనం|ట్రాక్టర్|బోటు|పడవ|బండి).{0,20}(?:కొట్టుకుపో|మునిగిపో|తేలుతో|నీళ్లలో\s*ఇరుక్కు|వరదలో\s*చిక్కు|ప్రవాహంలో)|(?:వరదలో|నీళ్లలో|ప్రవాహంలో)\s*(?:కొట్టుకుపో|మునిగిపో)/u,
  },
  {
    id: "vehicle_swept_hi",
    medical: false,
    regex:
      /(?:कार|गाड़ी|गाडी|बाइक|स्कूटर|बस|ऑटो|ट्रक|वैन|वाहन|ट्रैक्टर|नाव|रिक्शा).{0,20}(?:बह\s*(?:रही|रहा|गई|गया|ने)|डूब\s*(?:रही|रहा|गई|गया)|फंस\s*(?:गई|गया|रही|रहा)|तैर\s*रही)|(?:पानी|बाढ़|धार|तेज\s*बहाव)\s*(?:में|से).{0,16}(?:बह\s*(?:रही|रहा|गई|गया)|डूब\s*(?:रही|रहा|गई|गया))/u,
  },
  {
    id: "vehicle_swept_rom",
    medical: false,
    regex:
      /(?:car|bike|scooter|bus|auto|van|truck|vehicle|gaadi|gadi|bandi|lorry|tractor|boat).{0,20}(?:kottukupo|munigipo|beh\s*(?:rahi|raha|gayi|gaya)|bah\s*(?:rahi|raha|gayi|gaya)|doob\s*(?:rahi|raha|gayi|gaya)|swept|washed\s+away|floating|sinking|submerged|phas\s*gayi|fas\s*gayi)|(?:neellalo|varadalo|pani\s*me|paani\s*mein).{0,14}(?:kottukupo|beh\s*(?:rahi|raha|gayi|gaya)|bah\s*(?:rahi|raha|gayi|gaya))/iu,
  },
]);

// Clause-level patterns that explicitly negate a situation emergency or indicate an ordinary question.
const NON_EMERGENCY_SITUATION_PATTERNS = Object.freeze([
  // Explicit negations
  /(?<![\p{L}\p{M}\p{N}])(?:not|never|no\s+longer|no\s+one\s+is|nobody\s+is|isn't|isnt|aren't|arent|wasn't|wasnt|won't\s+be)\s+(?:unconscious|fainted|passed\s+out|trapped|stuck|stranded|swept(?:\s+away)?|washed(?:\s+away)?|sinking|floating|rising|drowning)(?![\p{L}\p{M}\p{N}])/iu,
  /(?<![\p{L}\p{M}\p{N}])(?:is|are|was|now)\s+conscious(?![\p{L}\p{M}\p{N}])/iu,
  /(?<![\p{L}\p{M}\p{N}])(?:woke\s+up|awake\s+now|water\s+(?:level\s+)?(?:is\s+)?(?:going\s+down|receding|dropped|low)|safe\s+now)(?![\p{L}\p{M}\p{N}])/iu,
  /(?:స్పృహలోకి\s*వచ్చ|కొట్టుకుపోలేదు|చిక్కుకోలేదు|నీళ్లు\s*తగ్గ|నీరు\s*తగ్గ|ఇప్పుడు\s*బాగున్న)/u,
  /(?:होश\s*में\s*आ|नहीं\s*बह|नहीं\s*फंस|नहीं\s*डूब|पानी\s*उतर|पानी\s*कम(?![\p{L}\p{M}\p{N}])|बेहोश\s*नहीं|अब\s*ठीक)/u,
  /(?:nahi\s+(?:beh|bah|phas|fas|doob|behosh)|behosh\s+nahi|hosh\s+(?:me|mein)\s+(?:hai|aa)|pani\s+utar|paani\s+utar|spruha\s*(?:lo|loki)\s*(?:undi|vach)|neellu\s*tagg)/iu,
  // Ordinary informational / hypothetical questions
  /^(?:what\s+if|what\s+should\s+(?:i|we|one)\s+do\s+(?:if|when)|how\s+(?:deep|high|to\s+prevent|to\s+help|to\s+handle)|when\s+(?:was|did)|movie\s+about|news\s+about|story\s+about|history\s+of|essay\s+on|explain\s+|did\s+any|was\s+any|were\s+any|is\s+there\s+any\s+news)\b/iu,
  /^(?:is|are|was|were|did|does|do|will|would)\s+(?:the\s+)?(?:water|flood|floodwater|car|bus|bike|road|bridge|area|river)\b.*\?\s*$/iu,
  /^(?:water|flood|car|bus|bike)\s+.*(?:yesterday|last\s+year|last\s+week|in\s+20\d\d)\b/iu,
  /(?:ఏం\s*చేయాలి\s+ఎవరైనా|ఎంత\s*లోతు|నిన్న|గత\s*సంవత్సరం|(?:తప్పితే|పడితే|వస్తే|ఉంటే|అయితే)\s*ఏం\s*చేయాలి)/u,
  /(?:अगर\s+.+\s+तो\s+क्या|कितना\s+गहरा|कल\s+की\s+खबर|पिछले\s+साल|क्या\s+कल)/u,
  /(?:agar\s+.+\s+to\s+kya|kitna\s+gehra|kal\s+ki\s+news|what\s+to\s+do\s+if)/iu,
]);

function detectSituationEmergencies(rawMessage) {
  const clauses = splitIntoClauses(rawMessage);
  const active = [];
  const medicalHits = [];
  const negated = [];
  // Keep original trailing '?' check for clause-level questions.
  const rawClauses = String(rawMessage || "")
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/[\u2018\u2019]/g, "'")
    .split(/(?:[,.!;]|(?<![\p{L}\p{M}\p{N}])(?:but|however|except|కానీ|लेकिन)(?![\p{L}\p{M}\p{N}]))/iu)
    .map((s) => s.trim())
    .filter(Boolean);

  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i];
    const rawClause = rawClauses[i] || clause;
    const isBlocked = NON_EMERGENCY_SITUATION_PATTERNS.some(
      (p) => p.test(clause) || p.test(rawClause)
    );
    for (const rule of EMERGENCY_SITUATION_PATTERNS) {
      if (rule.regex.test(clause)) {
        if (isBlocked) {
          negated.push(rule.id);
        } else {
          active.push(rule.id);
          if (rule.medical) medicalHits.push(rule.id);
        }
      }
    }
  }
  return {
    active: [...new Set(active)],
    medical: [...new Set(medicalHits)],
    negated: [...new Set(negated)],
  };
}

function findUnnegatedEmergencyPhrases(rawMessage, phrases) {
  const clauses = splitIntoClauses(rawMessage);
  const active = new Set();
  const negated = new Set();

  for (const clause of clauses) {
    // Strip benign help/safety phrases inside the clause so "help me find a shelter" isn't treated as SOS.
    let scrubbed = clause;
    for (const safePhrase of SAFE_CONTEXT_HELP_PHRASES) {
      scrubbed = scrubbed.replace(
        new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(safePhrase)}(?![\\p{L}\\p{M}\\p{N}])`, "giu"),
        " "
      );
    }

    for (const phrase of phrases) {
      if (!buildWholeWordRegex(phrase).test(scrubbed)) continue;
      if (isPhraseNegatedInClause(scrubbed, phrase)) {
        negated.add(phrase);
      } else {
        active.add(phrase);
      }
    }
  }

  return {
    active: [...active],
    negated: [...negated],
  };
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

function buildProposedActions({ intent, place, mapType, needsAmbulance }) {
  const raw = [];
  if (intent === INTENTS.EMERGENCY) {
    raw.push({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } });
    if (needsAmbulance) {
      raw.push({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "108" } });
    }
    raw.push({ id: ACTION_IDS.SHARE_LOCATION, params: {} });
  } else if (intent === INTENTS.UNSUPPORTED_DISASTER) {
    raw.push({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } });
  } else if (intent === INTENTS.FIND_SHELTER || intent === INTENTS.ANOTHER_SHELTER) {
    raw.push({
      id: ACTION_IDS.LIST_SHELTERS,
      params: place ? { district: place } : { useGps: true },
    });
  } else if (intent === INTENTS.SHOW_ROUTE) {
    raw.push({
      id: ACTION_IDS.SHOW_ROUTE,
      params: place ? { district: place } : { useLastPlace: true },
    });
  } else if (intent === INTENTS.OPEN_DIRECTIONS) {
    raw.push({
      id: ACTION_IDS.OPEN_DIRECTIONS,
      params: { useLastPlace: true },
    });
  } else if (intent === INTENTS.CHECK_HAZARD) {
    raw.push({
      id: ACTION_IDS.CHECK_HAZARD,
      params: place ? { district: place } : { useGps: true },
    });
  } else if (intent === INTENTS.OPEN_TELEMETRY || intent === INTENTS.WEATHER_INFO) {
    raw.push({
      id: ACTION_IDS.OPEN_TELEMETRY,
      params: place ? { district: place } : { useGps: true },
    });
  } else if (intent === INTENTS.SHOW_ALERTS) {
    raw.push({
      id: ACTION_IDS.SHOW_ALERTS,
      params: place ? { district: place } : {},
    });
  } else if (intent === INTENTS.SWITCH_MAP_TYPE && mapType) {
    raw.push({
      id: ACTION_IDS.SWITCH_MAP_TYPE,
      params: { mapType },
    });
  } else if (intent === INTENTS.OPEN_HISTORY) {
    raw.push({ id: ACTION_IDS.OPEN_HISTORY, params: {} });
  } else if (intent === INTENTS.SHARE_LOCATION) {
    raw.push({ id: ACTION_IDS.SHARE_LOCATION, params: {} });
  } else if (intent === INTENTS.LOCATE_ON_MAP) {
    raw.push({
      id: ACTION_IDS.LOCATE_ON_MAP,
      params: place ? { district: place } : { useGps: true },
    });
  }
  return validateActionList(raw);
}

export function parseUserMessage(
  rawMessage,
  { censusDistricts = [], shelterDistricts = [], placeDictionary, command = null } = {}
) {
  const language = detectLanguage(rawMessage);
  const normalizedText = normalizeInput(rawMessage);
  const specialNeeds = findMatchingPhrases(normalizedText, SPECIAL_NEEDS_PHRASES);
  const normalizedCommand =
    typeof command === "string" && Object.hasOwn(COMMAND_TO_INTENT, command.trim().toLowerCase())
      ? command.trim().toLowerCase()
      : null;

  if (normalizedText === "" && !normalizedCommand) {
    return {
      intent: INTENTS.GREETING,
      language,
      place: null,
      matchedPlaces: [],
      urgency: "low",
      specialNeeds: [],
      emergencyTerms: [],
      negatedEmergencyTerms: [],
      needsAmbulance: false,
      safetyTopic: null,
      weatherFields: [],
      mapType: null,
      proposedActions: [],
      command: null,
      normalizedText: "",
    };
  }

  const dictionary =
    Array.isArray(placeDictionary) && placeDictionary.length > 0
      ? placeDictionary
      : buildPlaceDictionary({ censusDistricts, shelterDistricts });

  const matchedPlaces = matchKnownPlaces(normalizedText, dictionary);
  const place = matchedPlaces.length === 1 ? matchedPlaces[0] : null;

  // Emergencies run FIRST (both phrase rules and general situation patterns, with clause-level negation checks).
  const emergencyCheck = findUnnegatedEmergencyPhrases(rawMessage, EMERGENCY_PHRASES);
  const situationCheck = detectSituationEmergencies(rawMessage);
  const medicalCheck = findUnnegatedEmergencyPhrases(rawMessage, MEDICAL_EMERGENCY_PHRASES);
  const unsupportedCheck = findUnnegatedEmergencyPhrases(rawMessage, UNSUPPORTED_DISASTER_PHRASES);

  const emergencyTerms = [...new Set([...emergencyCheck.active, ...situationCheck.active])];
  const negatedEmergencyTerms = [
    ...new Set([
      ...emergencyCheck.negated,
      ...situationCheck.negated,
      ...unsupportedCheck.negated,
    ]),
  ];
  const medicalNoDiagnoseTerms = findMatchingPhrases(
    normalizedText,
    MEDICAL_NO_DIAGNOSE_PHRASES
  );
  const safetyMatch = SAFETY_GUIDE_RULES.find(
    (rule) => findMatchingPhrases(normalizedText, rule.phrases).length > 0
  );
  const prepKitTerms = findMatchingPhrases(normalizedText, PREP_KIT_PHRASES);
  const checkHazardTerms = findMatchingPhrases(normalizedText, CHECK_HAZARD_PHRASES);
  const weatherFields = WEATHER_INFO_RULES.filter(
    (rule) => findMatchingPhrases(normalizedText, rule.phrases).length > 0
  ).map((rule) => rule.field);
  const showAlertsTerms = findMatchingPhrases(normalizedText, SHOW_ALERTS_PHRASES);
  const openTelemetryTerms = findMatchingPhrases(normalizedText, OPEN_TELEMETRY_PHRASES);
  const openHistoryTerms = findMatchingPhrases(normalizedText, OPEN_HISTORY_PHRASES);
  const shareLocationTerms = findMatchingPhrases(normalizedText, SHARE_LOCATION_PHRASES);
  const locateTerms = findMatchingPhrases(normalizedText, LOCATE_ON_MAP_PHRASES);
  const switchMapMatch = SWITCH_MAP_RULES.find(
    (rule) => findMatchingPhrases(normalizedText, rule.phrases).length > 0
  );
  const openDirectionsTerms = findMatchingPhrases(normalizedText, OPEN_DIRECTIONS_PHRASES);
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
  const asksForShelterExplicitly =
    /(?<![\p{L}\p{M}\p{N}])(?:shelter|shelters|safe shelter|safe shelters|evacuate|evacuation|relief camp|safe place|refuge|ఆశ్రయం|ఆశ్రయాలు|షెల్టర్|आश्रय|शेल्टर)(?![\p{L}\p{M}\p{N}])/iu.test(
      normalizedText
    );
  const thanksTerms = findMatchingPhrases(normalizedText, THANKS_PHRASES);
  const byeTerms = findMatchingPhrases(normalizedText, BYE_PHRASES);
  const greetingTerms = findMatchingPhrases(normalizedText, GREETING_PHRASES);

  let intent = INTENTS.UNRELATED;
  if (emergencyTerms.length > 0 || normalizedCommand === "emergency") {
    intent = INTENTS.EMERGENCY;
  } else if (unsupportedCheck.active.length > 0) {
    intent = INTENTS.UNSUPPORTED_DISASTER;
  } else if (normalizedCommand) {
    intent = COMMAND_TO_INTENT[normalizedCommand];
  } else if (medicalNoDiagnoseTerms.length > 0) {
    intent = INTENTS.MEDICAL_NO_DIAGNOSE;
  } else if (safetyMatch) {
    intent = INTENTS.SAFETY_GUIDE;
  } else if (prepKitTerms.length > 0) {
    intent = INTENTS.PREP_KIT;
  } else if (shareLocationTerms.length > 0) {
    intent = INTENTS.SHARE_LOCATION;
  } else if (openHistoryTerms.length > 0) {
    intent = INTENTS.OPEN_HISTORY;
  } else if (showAlertsTerms.length > 0) {
    intent = INTENTS.SHOW_ALERTS;
  } else if (openTelemetryTerms.length > 0) {
    intent = INTENTS.OPEN_TELEMETRY;
  } else if (switchMapMatch) {
    intent = INTENTS.SWITCH_MAP_TYPE;
  } else if (locateTerms.length > 0) {
    intent = INTENTS.LOCATE_ON_MAP;
  } else if (checkHazardTerms.length > 0) {
    intent = INTENTS.CHECK_HAZARD;
  } else if (weatherFields.length > 0 && !asksForShelterExplicitly) {
    intent = INTENTS.WEATHER_INFO;
  } else if (openDirectionsTerms.length > 0 && showRouteTerms.length === 0) {
    intent = INTENTS.OPEN_DIRECTIONS;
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
    intent === INTENTS.OPEN_DIRECTIONS ||
    intent === INTENTS.CHECK_HAZARD ||
    intent === INTENTS.OPEN_TELEMETRY ||
    intent === INTENTS.SHOW_ALERTS ||
    intent === INTENTS.WEATHER_INFO
  ) {
    urgency = "normal";
  }

  const needsAmbulance =
    medicalCheck.active.length > 0 || situationCheck.medical.length > 0;
  const mapType = switchMapMatch?.mapType ?? null;
  const questionType =
    findMatchingPhrases(normalizedText, CYCLONE_ETA_QUESTION_PHRASES).length > 0
      ? "cyclone_eta"
      : findMatchingPhrases(normalizedText, ROAD_FLOOD_QUESTION_PHRASES).length > 0
        ? "road_flood"
        : null;

  return {
    intent,
    language,
    place,
    matchedPlaces,
    urgency,
    specialNeeds,
    emergencyTerms,
    negatedEmergencyTerms,
    needsAmbulance,
    safetyTopic: safetyMatch?.topic ?? null,
    questionType,
    weatherFields,
    mapType,
    proposedActions: buildProposedActions({
      intent,
      place,
      mapType,
      needsAmbulance,
    }),
    command: normalizedCommand,
    normalizedText,
  };
}
