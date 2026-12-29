// Deterministic step-by-step quick-reply flows for AlertX AI.
// Every message uses short, calm sentences and asks one question at a time.
// Never claims a phone call was made or that a message was automatically sent.

export const EMERGENCY_NUMBER = "112";
export const AMBULANCE_NUMBER = "108";

export const PRIMARY_QUICK_REPLIES = Object.freeze([
  { id: "call_emergency", label: "Call emergency", tone: "emergency" },
  { id: "share_location", label: "Share my location", tone: "location" },
]);

export function buildDialerAction(number = EMERGENCY_NUMBER, label = `Open dialer (${number})`) {
  return {
    type: "dial",
    number,
    href: `tel:${number}`,
    label,
  };
}

export function buildSmsShareAction(bodyText, label = "Family or friend (SMS)") {
  const encoded = encodeURIComponent(String(bodyText || ""));
  return {
    type: "sms",
    href: `sms:?body=${encoded}`,
    label,
    shareText: String(bodyText || ""),
  };
}

export function buildCopyShareAction(bodyText, label = "Copy details") {
  return {
    type: "copy",
    label,
    shareText: String(bodyText || ""),
  };
}

export function buildNativeShareAction(bodyText, label = "Choose another app") {
  return {
    type: "native_share",
    label,
    shareText: String(bodyText || ""),
  };
}

export function formatSharedCoords(position) {
  const lat = position?.latitude;
  const lon = position?.longitude;
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    typeof lon !== "number" ||
    !Number.isFinite(lon)
  ) {
    return null;
  }
  const latText = lat.toFixed(5);
  const lonText = lon.toFixed(5);
  const acc =
    typeof position?.accuracy === "number" && Number.isFinite(position.accuracy)
      ? Math.round(position.accuracy)
      : null;
  const mapUrl = `https://www.google.com/maps?q=${latText},${lonText}`;
  return {
    latText,
    lonText,
    accuracyM: acc,
    mapUrl,
    displayLine: acc !== null ? `${latText}, ${lonText} (±${acc} m)` : `${latText}, ${lonText}`,
    shareText: `My current location: ${latText}, ${lonText}${acc !== null ? ` (accuracy ~${acc} m)` : ""}. Map: ${mapUrl}`,
  };
}

export function buildCallEmergencyStep(stepId = "show_dialer") {
  if (stepId === "safe_yes") {
    return {
      flowState: { flow: "call_emergency", step: "safe_yes" },
      message: {
        text: "Good. Stay where you are safe. Have you told anyone where you are?",
        actions: [],
        quickReplies: [
          { id: "share_location", label: "Share my location", tone: "location" },
          { id: "find_shelter", label: "Find nearest shelter" },
          { id: "em_done", label: "I am all set" },
        ],
      },
    };
  }

  if (stepId === "safe_no") {
    return {
      flowState: { flow: "call_emergency", step: "safe_no" },
      message: {
        text: [
          "Please call 112 first if you have not yet.",
          "• Move away from danger or to higher ground if you can.",
          "• Do not walk or drive through moving water.",
          "• This app only opens your dialer. It does not place the call for you.",
          "Can you share your location?",
        ].join("\n"),
        actions: [
          buildDialerAction(EMERGENCY_NUMBER, "Open dialer (112)"),
        ],
        quickReplies: [
          { id: "share_location", label: "Share my location", tone: "location" },
          { id: "loc_deny", label: "I can't share GPS" },
        ],
      },
    };
  }

  if (stepId === "em_done") {
    return {
      flowState: null,
      message: {
        text: "Take care. Tap Call emergency anytime if things change.",
        actions: [],
        quickReplies: PRIMARY_QUICK_REPLIES,
      },
    };
  }

  return {
    flowState: { flow: "call_emergency", step: "show_dialer" },
    message: {
      text: [
        "If there is danger to life, call 112 first.",
        "• Tap below to open your phone dialer with 112.",
        "• This app does not place calls automatically.",
        "• Stay calm and wait for the operator to answer.",
        "Are you in a safe spot right now?",
      ].join("\n"),
      actions: [
        buildDialerAction(EMERGENCY_NUMBER, "Open dialer (112)"),
      ],
      quickReplies: [
        { id: "safe_yes", label: "Yes, I am safe" },
        { id: "safe_no", label: "No, I need help", tone: "emergency" },
        { id: "share_location", label: "Share my location", tone: "location" },
      ],
    },
  };
}

export function buildShareLocationAskPermission() {
  return {
    flowState: { flow: "share_location", step: "ask_permission" },
    message: {
      text: "I can show your location so you can share it. May I use your device location?",
      actions: [],
      quickReplies: [
        { id: "loc_allow", label: "Allow location", tone: "location" },
        { id: "loc_deny", label: "Don't allow" },
      ],
    },
  };
}

export function buildShareLocationReady(position, { canNativeShare = false } = {}) {
  const formatted = formatSharedCoords(position);
  if (!formatted) {
    return buildShareLocationDenied(
      "Could not read your location right now."
    );
  }
  const actions = [
    buildDialerAction(EMERGENCY_NUMBER, "Emergency services (112)"),
    buildSmsShareAction(formatted.shareText, "Family or friend (SMS)"),
    buildCopyShareAction(formatted.shareText, "Copy location"),
  ];
  if (canNativeShare) {
    actions.push(buildNativeShareAction(formatted.shareText, "Share via app"));
  }

  return {
    flowState: {
      flow: "share_location",
      step: "choose_recipient",
      location: {
        latitude: position.latitude,
        longitude: position.longitude,
        accuracy: position.accuracy ?? null,
        displayLine: formatted.displayLine,
        shareText: formatted.shareText,
      },
    },
    message: {
      text: [
        `Your location is: ${formatted.displayLine}`,
        "Nothing has been sent yet. Choosing a button below opens your phone app so you stay in control.",
        "Who would you like to send it to?",
      ].join("\n"),
      actions,
      quickReplies: [
        { id: "call_emergency", label: "Call emergency", tone: "emergency" },
        { id: "loc_done", label: "Done" },
      ],
    },
  };
}

export function buildShareLocationDenied(reasonText = "Location permission was denied.") {
  return {
    flowState: { flow: "share_location", step: "ask_landmark" },
    message: {
      text: `${reasonText} What is a nearby landmark, street, or town?`,
      actions: [],
      quickReplies: [
        { id: "call_emergency", label: "Call emergency", tone: "emergency" },
        { id: "loc_retry", label: "Try GPS again" },
      ],
    },
  };
}

export function buildShareLocationFromLandmark(landmarkText, { canNativeShare = false } = {}) {
  const clean = String(landmarkText || "").trim();
  const shareText = `My approximate location (landmark): ${clean}`;
  const actions = [
    buildDialerAction(EMERGENCY_NUMBER, "Emergency services (112)"),
    buildSmsShareAction(shareText, "Family or friend (SMS)"),
    buildCopyShareAction(shareText, "Copy landmark"),
  ];
  if (canNativeShare) {
    actions.push(buildNativeShareAction(shareText, "Share via app"));
  }

  return {
    flowState: {
      flow: "share_location",
      step: "choose_recipient",
      landmark: clean,
      shareText,
    },
    message: {
      text: [
        `Got it. I saved this landmark in the chat: "${clean}".`,
        "Nothing has been sent yet. Who would you like to send it to?",
      ].join("\n"),
      actions,
      quickReplies: [
        { id: "call_emergency", label: "Call emergency", tone: "emergency" },
        { id: "loc_done", label: "Done" },
      ],
    },
  };
}

export function buildShareLocationDone() {
  return {
    flowState: null,
    message: {
      text: "Okay. I am here if you need anything else. Call 112 in any emergency.",
      actions: [],
      quickReplies: PRIMARY_QUICK_REPLIES,
    },
  };
}
