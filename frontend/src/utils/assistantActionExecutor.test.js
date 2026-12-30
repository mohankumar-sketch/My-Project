import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildReplyActionButtons,
  executeAssistantAction,
  extractSubmitPlaceQuery,
  validateFrontendAction,
} from "./assistantActionExecutor.js";
import AlertxAiPanel from "../components/AlertxAiPanel.jsx";

describe("Phase 3: assistantActionExecutor", () => {
  it("shows ONLY the buttons that fit each reply and gates Call 112 / Share location / Directions behind confirmation", () => {
    // Greeting: zero buttons.
    expect(buildReplyActionButtons({ intent: "greeting" }).buttons).toEqual([]);

    // Unrelated / unsure: ALWAYS show Call 112 as an option (rules can miss phrased emergencies).
    const unsure = buildReplyActionButtons({ intent: "unrelated" });
    expect(unsure.buttons.map((b) => b.label)).toEqual(["Call 112"]);
    expect(unsure.buttons[0].requiresConfirmation).toBe(true);

    // Unsupported disaster (fire): ONLY Call 112 with confirmation; NO cyclone shelter buttons.
    const fire = buildReplyActionButtons({
      intent: "unsupported_disaster",
      urgency: "critical",
      chosenShelter: null,
    });
    expect(fire.buttons.map((b) => b.type)).toEqual(["confirm_dial"]);
    expect(fire.buttons[0].requiresConfirmation).toBe(true);
    expect(fire.buttons[0].label).toBe("Call 112");

    // Emergency (trapped/flood): Call 112 + Share location (both confirmation-gated).
    const em = buildReplyActionButtons(
      { intent: "emergency", urgency: "critical", chosenShelter: null },
      { needsAmbulance: true }
    );
    expect(em.buttons.map((b) => b.label)).toEqual(["Call 112", "Call 108", "Share location"]);
    expect(em.buttons.every((b) => b.requiresConfirmation)).toBe(true);

    // Check hazard: Locate + Telemetry only (no Route/Directions without a shelter).
    const hz = buildReplyActionButtons({
      intent: "check_hazard",
      place: "Bapatla",
      hazardZone: "ORANGE",
    });
    expect(hz.buttons.map((b) => b.label)).toEqual(["Locate", "Telemetry"]);

    // Find shelter with a SAMPLE shelter: Locate, Route, Directions, Telemetry + sample notice on buttons.
    const sample = {
      id: "S-SAMPLE-1",
      name: "Nellore Demo Shelter",
      latitude: 14.44,
      longitude: 79.98,
      isSample: true,
      sampleLabel: "Sample - not a real shelter",
    };
    const shelterRes = buildReplyActionButtons({
      intent: "find_shelter",
      place: "Sri Potti Sriramulu Nellore",
      chosenShelter: sample,
    });
    expect(shelterRes.buttons.map((b) => b.label)).toEqual([
      "Locate",
      "Route",
      "Directions",
      "Telemetry",
    ]);
    expect(shelterRes.sampleNotice).toBe("Sample - not a real shelter");
    expect(shelterRes.buttons.find((b) => b.label === "Route").isSample).toBe(true);
    expect(shelterRes.buttons.find((b) => b.label === "Directions").requiresConfirmation).toBe(true);
    expect(shelterRes.buttons.find((b) => b.label === "Directions").confirmText).toContain(
      "Sample - not a real shelter"
    );
  });

  it("enforces Windy URL-only params and blocks unknown actions", () => {
    expect(validateFrontendAction({ id: "rm_rf" }).ok).toBe(false);

    const windy = validateFrontendAction({
      id: "switch_map_type",
      params: {
        mapType: "windy",
        lat: 16.5,
        lon: 80.6,
        zoom: 8,
        overlay: "wind",
        marker: true,
        evalJs: "hack()",
      },
    });
    expect(windy.ok).toBe(true);
    expect(windy.action.params).toEqual({
      mapType: "windy",
      lat: 16.5,
      lon: 80.6,
      zoom: 8,
      overlay: "wind",
      marker: true,
    });

    const onSwitchMapType = vi.fn();
    const res = executeAssistantAction(
      { id: "switch_map_type", params: { mapType: "windy", overlay: "wind", unsafe: 1 } },
      { onSwitchMapType }
    );
    expect(res.ok).toBe(true);
    expect(onSwitchMapType).toHaveBeenCalledWith({ mapType: "windy", overlay: "wind" });
  });

  it("extracts town/address queries only for non-emergency, non-district submits", () => {
    const districts = ["Sri Potti Sriramulu Nellore", "Bapatla"];
    expect(extractSubmitPlaceQuery("shelters in Bhimavaram", { knownDistrictNames: districts })).toBe(
      "Bhimavaram"
    );
    expect(extractSubmitPlaceQuery("Ongole bus stand", { knownDistrictNames: districts })).toBe(
      "Ongole bus stand"
    );
    expect(extractSubmitPlaceQuery("route to Repalle", { knownDistrictNames: districts })).toBe(
      "Repalle"
    );
    // Must ignore emergencies, generic phrases, and known districts.
    expect(extractSubmitPlaceQuery("fire in my house", { knownDistrictNames: districts })).toBeNull();
    expect(extractSubmitPlaceQuery("water is entering my house", { knownDistrictNames: districts })).toBeNull();
    expect(extractSubmitPlaceQuery("nellore safe shelters", { knownDistrictNames: districts })).toBeNull();
    expect(extractSubmitPlaceQuery("route there", { knownDistrictNames: districts })).toBeNull();
    expect(extractSubmitPlaceQuery("switch to windy", { knownDistrictNames: districts })).toBeNull();
    expect(extractSubmitPlaceQuery("near me", { knownDistrictNames: districts })).toBeNull();
  });

  it("renders contextual buttons and 'Sample - not a real shelter' note in AlertxAiPanel", () => {
    const html = renderToStaticMarkup(
      createElement(AlertxAiPanel, {
        messages: [
          {
            id: "a1",
            role: "assistant",
            text: "Found Nellore Demo Shelter",
            sampleNotice: "Sample - not a real shelter",
            actions: [
              { type: "locate", label: "Locate", isSample: true },
              { type: "route", label: "Route", isSample: true },
              { type: "confirm_directions", label: "Directions", requiresConfirmation: true, isSample: true },
              { type: "telemetry", label: "Telemetry" },
            ],
          },
        ],
      })
    );
    expect(html).toContain("Sample - not a real shelter");
    expect(html).toContain("Locate");
    expect(html).toContain("Route");
    expect(html).toContain("Directions");
    expect(html).toContain("Telemetry");
  });
});
