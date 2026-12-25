import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PopupCard, { computeClampedCardPosition, isAnchorPointVisible } from "./PopupCard.jsx";

describe("PopupCard computeClampedCardPosition (360px viewport)", () => {
  it("keeps the card inside screen edges and avoids top bar, side buttons, and legend", () => {
    const leftEdge = computeClampedCardPosition(
      { x: 10, y: 380, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196 }
    );
    expect(leftEdge.left).toBeGreaterThanOrEqual(12);
    expect(leftEdge.left + leftEdge.width).toBeLessThanOrEqual(348);
    expect(leftEdge.score).toBe(0);

    const topEdge = computeClampedCardPosition(
      { x: 180, y: 90, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196 }
    );
    expect(topEdge.placement).toBe("below");
    expect(topEdge.top).toBeGreaterThanOrEqual(76);
    expect(topEdge.score).toBe(0);

    // Near bottom-left My location / Chat / Shelters column -> must never overlap controls.
    const nearButtons = computeClampedCardPosition(
      { x: 34, y: 500, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196 }
    );
    expect(nearButtons.score).toBe(0);

    const telemetryOpen = computeClampedCardPosition(
      { x: 180, y: 200, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196, topInset: 270 }
    );
    expect(telemetryOpen.top).toBeGreaterThanOrEqual(270);
    expect(telemetryOpen.top + 196).toBeLessThanOrEqual(640 - 56);

    const belowPreferred = computeClampedCardPosition(
      { x: 180, y: 300, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196, gap: 18, preferPlacement: "below" }
    );
    expect(belowPreferred.placement).toBe("below");
    expect(belowPreferred.top).toBe(318);
    expect(belowPreferred.score).toBe(0);
  });

  it("hides only when pointer leaves the visible map and restores when it returns", () => {
    expect(isAnchorPointVisible({ x: 100, y: 200, width: 360, height: 640 })).toBe(true);
    expect(isAnchorPointVisible({ x: -1, y: 200, width: 360, height: 640 })).toBe(false);
    expect(isAnchorPointVisible({ x: 361, y: 200, width: 360, height: 640 })).toBe(false);
    expect(isAnchorPointVisible({ x: 100, y: -5, width: 360, height: 640 })).toBe(false);
    expect(isAnchorPointVisible({ x: 100, y: 641, width: 360, height: 640 })).toBe(false);
  });

  it("keeps Located here and SelectedShelterCard free of overlaps at 360px width", () => {
    const samplePoints = [
      { x: 40, y: 120, width: 360, height: 640 },
      { x: 180, y: 320, width: 360, height: 640 },
      { x: 320, y: 520, width: 360, height: 640 },
    ];
    for (const pt of samplePoints) {
      const located = computeClampedCardPosition(pt, {
        cardWidth: 304,
        cardHeight: 248,
        topInset: 76,
        bottomInset: 56,
      });
      const shelter = computeClampedCardPosition(pt, {
        cardWidth: 296,
        cardHeight: 212,
        topInset: 74,
        bottomInset: 56,
        gap: 24,
      });
      for (const box of [located, shelter]) {
        expect(box.left).toBeGreaterThanOrEqual(12);
        expect(box.left + box.width).toBeLessThanOrEqual(348);
        expect(box.top).toBeGreaterThanOrEqual(74);
        expect(box.top + (box === located ? 248 : 212)).toBeLessThanOrEqual(640 - 56);
        expect(box.score).toBe(0);
      }
    }
  });

  it("renders Elevation in Located here window with '0 m' and 'Unconfirmed' when missing", () => {
    const withZero = renderToStaticMarkup(
      createElement(PopupCard, {
        title: "Located here",
        mode: "located",
        areaLabel: "Machilipatnam",
        zoneStatus: "GREEN",
        weatherSummary: {
          loading: false,
          windSpeedKmh: 10,
          pressureHpa: 1012,
          precipMm: 0,
          elevationM: 0,
        },
      })
    );
    expect(withZero).toContain("Elevation");
    expect(withZero).toContain(">0 m<");

    const missing = renderToStaticMarkup(
      createElement(PopupCard, {
        title: "Located here",
        mode: "located",
        areaLabel: "Machilipatnam",
        zoneStatus: "UNAVAILABLE",
        weatherSummary: {
          loading: false,
          windSpeedKmh: null,
          pressureHpa: null,
          precipMm: null,
          elevationM: null,
        },
      })
    );
    expect(missing).toContain("Elevation");
    expect(missing).toContain(">Unconfirmed<");
  });
});
