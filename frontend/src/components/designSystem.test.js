import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("leaflet", () => ({ default: {} }));
vi.mock("leaflet.markercluster", () => ({
  MarkerClusterGroup: class {},
}));
vi.mock("leaflet.markercluster/dist/MarkerCluster.Default.css", () => ({}));

import {
  COASTAL_OVERLAY_STYLE,
  DISTRICT_BOUNDARY_STYLE,
} from "../map/shelter_map.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(
  path.resolve(__dirname, "../styles/tokens.css"),
  "utf8"
).toLowerCase();

describe("ALERTX design system tokens", () => {
  it("defines all required exact colors, gradients, radii, and shadows", () => {
    const required = [
      "#f2efe9",
      "#aad3df",
      "#add19e",
      "rgba(255, 255, 255, 0.92)",
      "#e5e7eb",
      "#16a34a",
      "#dcfce7",
      "#dc2626",
      "#fee2e2",
      "#f87171",
      "#2563eb",
      "#f59e0b",
      "#111827",
      "#374151",
      "#6b7280",
      "#64748b",
      "#ecfdf5",
      "#22c55e",
      "#eab308",
      "#f97316",
      "#ef4444",
      "0 8px 30px rgba(0, 0, 0, 0.15)",
      "rgba(34, 197, 94, 0.15)",
      "rgba(16, 185, 129, 0.35)",
      "20px",
      "10px",
      "12px",
      "14px",
      "40px",
    ];
    for (const token of required) {
      expect(tokensCss).toContain(token);
    }
  });

  it("exports exact coastal fill and dashed blue boundary styles for Leaflet", () => {
    expect(COASTAL_OVERLAY_STYLE.fillOpacity).toBe(0.35);
    expect(COASTAL_OVERLAY_STYLE.fillColor).toBe("#10B981");
    expect(DISTRICT_BOUNDARY_STYLE.color).toBe("#2563EB");
    expect(DISTRICT_BOUNDARY_STYLE.dashArray).toBeTruthy();
  });
});
