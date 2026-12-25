import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LiveTelemetryPanel, {
  formatElevationMeters,
} from "./LiveTelemetryPanel.jsx";

describe("formatElevationMeters", () => {
  it("formats 0 m as '0 m' (never Unavailable)", () => {
    expect(formatElevationMeters(0)).toBe("0 m");
    expect(formatElevationMeters(0.0)).toBe("0 m");
    expect(formatElevationMeters(-0)).toBe("0 m");
  });

  it("formats integer and fractional metre values cleanly", () => {
    expect(formatElevationMeters(14)).toBe("14 m");
    expect(formatElevationMeters(14.0)).toBe("14 m");
    expect(formatElevationMeters(12.46)).toBe("12.5 m");
    expect(formatElevationMeters(222)).toBe("222 m");
  });

  it("returns Unavailable for missing or non-finite values", () => {
    expect(formatElevationMeters(null)).toBe("Unavailable");
    expect(formatElevationMeters(undefined)).toBe("Unavailable");
    expect(formatElevationMeters(Number.NaN)).toBe("Unavailable");
    expect(formatElevationMeters(Number.POSITIVE_INFINITY)).toBe("Unavailable");
    expect(formatElevationMeters("10")).toBe("Unavailable");
  });
});

describe("LiveTelemetryPanel Elevation card", () => {
  it("renders Elevation card showing '0 m' when elevationM is 0", () => {
    const html = renderToStaticMarkup(
      createElement(LiveTelemetryPanel, {
        tier: "GREEN",
        windSpeedKmh: 12.5,
        pressureHpa: 1012.3,
        districtPopulation: 1959544,
        precipMm: 0,
        precipIntervalSec: 900,
        elevationM: 0,
      })
    );

    expect(html).toContain("Elevation");
    expect(html).toContain(">0 m<");
    expect(html).toContain("0.0 mm (15 min)");
    expect(html).toContain("District population (2011)");
  });

  it("renders Elevation card showing 'Unavailable' when elevationM is null", () => {
    const html = renderToStaticMarkup(
      createElement(LiveTelemetryPanel, {
        tier: "ORANGE",
        windSpeedKmh: 42,
        pressureHpa: 998,
        townPopulation: { name: "Gajuwaka Industrial Belt", population: 258900 },
        precipMm: 10,
        elevationM: null,
      })
    );

    expect(html).toContain("Elevation");
    expect(html).toContain(">Unavailable<");
    expect(html).toContain("Town population (2011)");
    expect(html).toContain("Gajuwaka Industrial Belt");
  });
});
