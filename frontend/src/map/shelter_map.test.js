import { describe, it, expect, vi } from "vitest";

vi.mock("leaflet", () => ({
  default: {},
}));

import {
  buildShelterPopupHtml,
  getShelterMarkerStyle,
  buildShelterIconSvg,
  buildShelterMarkerIconOptions,
  buildClusterIconOptions,
} from "./shelter_map.js";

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

  it("builds dotted home SVG icons colored by verification and dimmed in red zones", () => {
    const verifiedSvg = buildShelterIconSvg({ verificationStatus: "verified" });
    const unverifiedSvg = buildShelterIconSvg({ verificationStatus: "unverified" });
    const redDimmedSvg = buildShelterIconSvg(
      { verificationStatus: "verified" },
      { inRedZone: true }
    );

    expect(verifiedSvg).toContain("stroke-dasharray");
    expect(verifiedSvg).toContain("#16A34A");
    expect(verifiedSvg).not.toContain(">?<");

    expect(unverifiedSvg).toContain("stroke-dasharray");
    expect(unverifiedSvg).toContain("#6B7280");
    expect(unverifiedSvg).toContain(">?<");

    expect(redDimmedSvg).toContain("opacity:0.4");

    const markerOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "unverified" },
      { inRedZone: true }
    );
    expect(markerOpts.iconSize).toEqual([20, 20]);
    expect(markerOpts.className).toContain("ds-shelter-svg-marker--red");

    const highlightedOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "verified" },
      { highlighted: true }
    );
    expect(highlightedOpts.iconSize).toEqual([26, 26]);
    expect(highlightedOpts.className).toContain("ds-shelter-svg-marker--highlighted");
    expect(highlightedOpts.html).toContain("#2563EB");

    const clusterOpts = buildClusterIconOptions({ count: 62, anyInRedZone: false });
    expect(clusterOpts.html).toContain("62");
  });
});
