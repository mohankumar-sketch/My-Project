import { describe, it, expect } from "vitest";
import {
  LOCATION_UPDATE_MAX_AGE_MS,
  roundCoord2,
  shouldUpdatePushLocation,
} from "./webPush.js";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");

describe("webPush location helpers", () => {
  it("rounds coordinates to 2 decimal places", () => {
    expect(roundCoord2(17.6868)).toBe(17.69);
    expect(roundCoord2(83.2185)).toBe(83.22);
    expect(roundCoord2(0)).toBe(0);
    expect(roundCoord2(null)).toBeNull();
  });

  it("updates location only when missing, moved > 1 km, or > 24 h old", () => {
    // No saved metadata -> update
    expect(
      shouldUpdatePushLocation({
        savedMeta: null,
        currentLat: 17.7,
        currentLng: 83.2,
        nowMs: NOW,
      })
    ).toBe(true);

    // Moved ~0.3 km and only 1 hour old -> skip
    expect(
      shouldUpdatePushLocation({
        savedMeta: {
          lat: 17.7,
          lng: 83.2,
          updatedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
        },
        currentLat: 17.702,
        currentLng: 83.201,
        nowMs: NOW,
      })
    ).toBe(false);

    // Moved > 1 km (1.5+ km) -> update
    expect(
      shouldUpdatePushLocation({
        savedMeta: {
          lat: 17.7,
          lng: 83.2,
          updatedAt: new Date(NOW - 10 * 60 * 1000).toISOString(),
        },
        currentLat: 17.72,
        currentLng: 83.2,
        nowMs: NOW,
      })
    ).toBe(true);

    // Same location but > 24 h old -> update
    expect(
      shouldUpdatePushLocation({
        savedMeta: {
          lat: 17.7,
          lng: 83.2,
          updatedAt: new Date(NOW - LOCATION_UPDATE_MAX_AGE_MS - 1000).toISOString(),
        },
        currentLat: 17.7,
        currentLng: 83.2,
        nowMs: NOW,
      })
    ).toBe(true);
  });
});
