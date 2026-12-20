import { describe, it, expect, vi } from "vitest";
import { createNotificationDispatcher } from "./notifications.js";

describe("createNotificationDispatcher", () => {
  it("deduplicates foreground notifications and triggers toast fallback", () => {
    const onInAppToast = vi.fn();
    const dispatcher = createNotificationDispatcher({ onInAppToast });

    const alert = {
      dedupeKey: "IMD:CAP-1",
      title: "Cyclone warning",
      source: "IMD",
      severity: "Severe",
      recommendedAction: "Evacuate immediately.",
    };

    const first = dispatcher.notifyNewAlerts([alert]);
    const second = dispatcher.notifyNewAlerts([alert]);

    expect(first.length).toBe(1);
    expect(second.length).toBe(0);
    expect(onInAppToast).toHaveBeenCalledTimes(1);
    expect(dispatcher.getNotifiedCount()).toBe(1);
  });
});
