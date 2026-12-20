import { describe, it, expect, vi } from "vitest";

vi.mock("leaflet", () => ({
  default: {},
}));

import { buildShelterPopupHtml, getShelterMarkerStyle } from "./shelter_map.js";

describe("shelter_map helpers", () => {
  it("shows verification badge, Unknown capacity, and status unconfirmed note for unverified shelters", () => {
    const html = buildShelterPopupHtml({
      name: "Village School <Main>",
      district: "Guntur",
      mandal: "Repalle",
      village: null,
      capacity: null,
      facilities: ["Water", "Toilets"],
      dataSource: "APSDMA",
      operationalStatus: "unknown",
      verificationStatus: "unverified",
    });

    expect(html).toContain("Village School &lt;Main&gt;");
    expect(html).toContain("Guntur / Repalle");
    expect(html).toContain("Unknown");
    expect(html).toContain("Water, Toilets");
    expect(html).toContain("APSDMA");
    expect(html).toContain("Unverified");
    expect(html).toContain("status unconfirmed");
  });

  it("omits status unconfirmed note only when verified and open", () => {
    const html = buildShelterPopupHtml({
      name: "Confirmed Cyclone Shelter",
      district: "Visakhapatnam",
      capacity: 600,
      facilities: ["Power"],
      dataSource: "APSDMA",
      operationalStatus: "open",
      verificationStatus: "verified",
    });

    expect(html).toContain("Verified");
    expect(html).toContain("600");
    expect(html).not.toContain("status unconfirmed");
  });

  it("distinguishes verified vs unverified marker styles", () => {
    const verifiedOpen = getShelterMarkerStyle({
      verificationStatus: "verified",
      operationalStatus: "open",
    });
    const unverified = getShelterMarkerStyle({
      verificationStatus: "unverified",
      operationalStatus: "unknown",
    });

    expect(verifiedOpen.fillColor).not.toBe(unverified.fillColor);
    expect(unverified.dashArray).toBeDefined();
    expect(verifiedOpen.dashArray).toBeUndefined();
  });
});
