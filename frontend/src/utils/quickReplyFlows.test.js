import { describe, it, expect } from "vitest";
import {
  PRIMARY_QUICK_REPLIES,
  buildCallEmergencyStep,
  buildShareLocationAskPermission,
  buildShareLocationDenied,
  buildShareLocationDone,
  buildShareLocationFromLandmark,
  buildShareLocationReady,
} from "./quickReplyFlows.js";

describe("quickReplyFlows", () => {
  it("exposes Call emergency and Share my location as primary quick replies", () => {
    expect(PRIMARY_QUICK_REPLIES.map((q) => q.label)).toEqual([
      "Call emergency",
      "Share my location",
    ]);
  });

  it("Call emergency opens dialer with 112 first and never claims a call was made", () => {
    const step = buildCallEmergencyStep("show_dialer");
    const dialAction = step.message.actions.find((a) => a.type === "dial");
    expect(dialAction).toBeTruthy();
    expect(dialAction.href).toBe("tel:112");
    expect(step.message.text).toMatch(/call 112 first/i);
    expect(step.message.text).toMatch(/does not place calls automatically/i);
    expect(step.message.text).not.toMatch(/call (was )?(placed|made|connected)/i);

    const noStep = buildCallEmergencyStep("safe_no");
    expect(noStep.message.actions.some((a) => a.href === "tel:112")).toBe(true);
    expect(noStep.message.text).toMatch(/call 112 first/i);

    const doneStep = buildCallEmergencyStep("em_done");
    expect(doneStep.flowState).toBeNull();
  });

  it("Share my location asks permission, shows coordinates with recipient choices, or asks landmark on denial", () => {
    const ask = buildShareLocationAskPermission();
    expect(ask.flowState.step).toBe("ask_permission");
    expect(ask.message.text).toMatch(/may i use your device location\?/i);
    expect(ask.message.quickReplies.map((q) => q.id)).toEqual([
      "loc_allow",
      "loc_deny",
    ]);

    const ready = buildShareLocationReady(
      { latitude: 17.6868, longitude: 83.2185, accuracy: 14.4 },
      { canNativeShare: true }
    );
    expect(ready.flowState.step).toBe("choose_recipient");
    expect(ready.message.text).toContain("17.68680, 83.21850");
    expect(ready.message.text).toMatch(/nothing has been sent yet/i);
    expect(ready.message.actions.some((a) => a.type === "dial" && a.href === "tel:112")).toBe(true);
    expect(ready.message.actions.some((a) => a.type === "sms" && a.href.startsWith("sms:?body="))).toBe(true);
    expect(ready.message.actions.some((a) => a.type === "copy")).toBe(true);
    expect(ready.message.actions.some((a) => a.type === "native_share")).toBe(true);

    const denied = buildShareLocationDenied("Location permission was denied.");
    expect(denied.flowState.step).toBe("ask_landmark");
    expect(denied.message.text).toMatch(/nearby landmark/i);

    const fromLandmark = buildShareLocationFromLandmark("Near RK Beach bus stop");
    expect(fromLandmark.flowState.step).toBe("choose_recipient");
    expect(fromLandmark.message.text).toContain("Near RK Beach bus stop");
    expect(fromLandmark.message.actions.some((a) => a.href === "tel:112")).toBe(true);
    expect(fromLandmark.message.actions.some((a) => a.type === "sms")).toBe(true);

    expect(buildShareLocationDone().flowState).toBeNull();
  });
});
