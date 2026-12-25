// Single configuration file for Live telemetry Risk factor mapping.
// Uses zone colour only (whole-district population totals are NOT used as zone exposure):
// - GREEN zone: LOW
// - ORANGE zone: MID
// - RED zone: HIGH
// - Unknown / missing zone: "Unavailable"

export const RISK_FACTOR_BY_ZONE = Object.freeze({
  GREEN: "LOW",
  ORANGE: "MID",
  RED: "HIGH",
});

export function computeRiskFactor({ zone } = {}) {
  const normalizedZone = typeof zone === "string" ? zone.trim().toUpperCase() : "";
  return RISK_FACTOR_BY_ZONE[normalizedZone] ?? "Unavailable";
}
