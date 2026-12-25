import { describe, it, expect } from "vitest";
import { RISK_FACTOR_BY_ZONE, computeRiskFactor } from "./riskThresholds.js";

describe("riskThresholds & computeRiskFactor (zone-only)", () => {
  it("exports exact zone-to-risk mapping", () => {
    expect(RISK_FACTOR_BY_ZONE).toEqual({
      GREEN: "LOW",
      ORANGE: "MID",
      RED: "HIGH",
    });
  });

  it("maps Green=LOW, Orange=MID, Red=HIGH regardless of population", () => {
    expect(computeRiskFactor({ zone: "GREEN" })).toBe("LOW");
    expect(computeRiskFactor({ zone: "green", population: null })).toBe("LOW");
    expect(computeRiskFactor({ zone: "ORANGE" })).toBe("MID");
    expect(computeRiskFactor({ zone: " orange ", population: 5_000_000 })).toBe("MID");
    expect(computeRiskFactor({ zone: "RED" })).toBe("HIGH");
    expect(computeRiskFactor({ zone: "red", population: 100 })).toBe("HIGH");
  });

  it("returns Unavailable for unknown or missing zones", () => {
    expect(computeRiskFactor({ zone: "UNAVAILABLE" })).toBe("Unavailable");
    expect(computeRiskFactor({ zone: "UNKNOWN" })).toBe("Unavailable");
    expect(computeRiskFactor({ zone: "" })).toBe("Unavailable");
    expect(computeRiskFactor({ zone: null })).toBe("Unavailable");
    expect(computeRiskFactor({})).toBe("Unavailable");
  });
});
