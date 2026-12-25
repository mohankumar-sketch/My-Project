import { describe, it, expect, vi } from "vitest";
import {
  SAMPLE_SHELTER_LABEL,
  loadShelters,
  loadSheltersFromPayload,
} from "./shelter_loader.js";

describe("shelter_loader", () => {
  it("loads all 23 bundled shelters with 17 labelled as sample and 6 real OSM records", () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const result = loadShelters({ logger });
    expect(Array.isArray(result.shelters)).toBe(true);
    expect(result.counts.loaded).toBe(23);
    expect(result.counts.valid).toBe(23);
    expect(result.counts.dropped).toBe(0);
    expect(result.counts.unverified).toBe(23);
    expect(result.counts.capacityUnknown).toBe(6);
    const sampleShelters = result.shelters.filter((s) => s.isSample);
    const realOsmShelters = result.shelters.filter((s) => !s.isSample);
    expect(sampleShelters).toHaveLength(17);
    expect(realOsmShelters).toHaveLength(6);
    expect(sampleShelters.every((s) => s.sampleLabel === SAMPLE_SHELTER_LABEL)).toBe(true);
    expect(realOsmShelters.every((s) => s.sampleLabel === null)).toBe(true);
    expect(result.shelters.every((s) => s.safetyConfirmed === false)).toBe(true);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0][0]).toContain("valid=23");
  });

  it("validates schema, drops invalid/out-of-bounds/duplicate records, and logs counts", () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const payload = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [83.2185, 17.6868] },
          properties: {
            id: "S-1",
            name: "Verified Hall",
            district: "Visakhapatnam",
            mandal: "Bheemunipatnam",
            village: null,
            latitude: 17.6868,
            longitude: 83.2185,
            capacity: 400,
            facilities: ["Water", "Power"],
            operationalStatus: "open",
            dataSource: "APSDMA",
            verificationStatus: "verified",
          },
        },
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [80.4, 16.3] },
          properties: {
            id: "S-2",
            name: "Unverified School",
            district: "Guntur",
            capacity: null,
          },
        },
        // Duplicate ID -> dropped
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [80.5, 16.4] },
          properties: { id: "s-1", name: "Dup" },
        },
        // Outside AP bounds -> dropped
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [77.2, 28.6] },
          properties: { id: "S-3", name: "Delhi" },
        },
        // Invalid capacity -> dropped
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [80.5, 16.5] },
          properties: { id: "S-4", name: "Bad Cap", capacity: -10 },
        },
        // Missing coordinates -> dropped
        {
          type: "Feature",
          geometry: null,
          properties: { id: "S-5", name: "No Coords" },
        },
      ],
    };

    const res = loadSheltersFromPayload(payload, { logger });
    expect(res.counts.loaded).toBe(6);
    expect(res.counts.valid).toBe(2);
    expect(res.counts.dropped).toBe(4);
    expect(res.counts.verified).toBe(1);
    expect(res.counts.unverified).toBe(1);
    expect(res.counts.capacityUnknown).toBe(1);
    expect(res.shelters[1].operationalStatus).toBe("unknown");
    expect(res.shelters[1].verificationStatus).toBe("unverified");
    expect(res.shelters[1].safetyConfirmed).toBe(false);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });
});
