import { describe, it, expect } from "vitest";
import { computeClampedCardPosition } from "./PopupCard.jsx";

describe("PopupCard computeClampedCardPosition (360px viewport)", () => {
  it("keeps the card inside screen edges when attached to user pointer", () => {
    const leftEdge = computeClampedCardPosition(
      { x: 10, y: 380, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196 }
    );
    expect(leftEdge.left).toBeGreaterThanOrEqual(12);
    expect(leftEdge.left + leftEdge.width).toBeLessThanOrEqual(348);
    expect(leftEdge.placement).toBe("above");

    const topEdge = computeClampedCardPosition(
      { x: 180, y: 90, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196 }
    );
    expect(topEdge.placement).toBe("below");
    expect(topEdge.top).toBeGreaterThanOrEqual(76);

    const telemetryOpen = computeClampedCardPosition(
      { x: 180, y: 200, width: 360, height: 640 },
      { cardWidth: 304, cardHeight: 196, topInset: 270 }
    );
    expect(telemetryOpen.top).toBeGreaterThanOrEqual(270);
    expect(telemetryOpen.top + 196).toBeLessThanOrEqual(640 - 102);
  });
});
