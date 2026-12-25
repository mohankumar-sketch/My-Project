import { describe, it, expect, vi } from "vitest";

vi.mock("leaflet", () => ({
  default: {},
}));
vi.mock("leaflet.markercluster", () => ({
  MarkerClusterGroup: class {},
}));
vi.mock("leaflet.markercluster/dist/MarkerCluster.Default.css", () => ({}));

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
    expect(html).not.toContain("Source:");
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

  it("builds green house-shaped pin SVG icons anchored at the bottom tip and dimmed in red zones", () => {
    const svg = buildShelterIconSvg({ verificationStatus: "unverified" });
    const redDimmedSvg = buildShelterIconSvg(
      { verificationStatus: "verified" },
      { inRedZone: true }
    );

    expect(svg).toContain("#16A34A");
    expect(svg).toContain("viewBox=\"0 0 32 42\"");
    expect(svg).toContain("16 40.5");
    expect(redDimmedSvg).toContain("opacity:0.4");

    const markerOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "unverified" },
      { inRedZone: true, zoom: 12 }
    );
    expect(markerOpts.iconSize).toEqual([28, 36]);
    expect(markerOpts.iconAnchor).toEqual([14, 35]);
    expect(markerOpts.className).toContain("ds-shelter-svg-marker--red");

    const zoomedOutOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "unverified" },
      { zoom: 7 }
    );
    expect(zoomedOutOpts.iconSize).toEqual([12, 16]);
    expect(zoomedOutOpts.iconAnchor).toEqual([6, 15]);

    const midZoomOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "unverified" },
      { zoom: 9 }
    );
    expect(midZoomOpts.iconSize).toEqual([16, 21]);
    expect(midZoomOpts.iconAnchor).toEqual([8, 20]);

    const highlightedZoomOutOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "verified" },
      { highlighted: true, zoom: 7 }
    );
    expect(highlightedZoomOutOpts.iconSize).toEqual([16, 21]);
    expect(highlightedZoomOutOpts.iconAnchor).toEqual([8, 20]);

    const highlightedOpts = buildShelterMarkerIconOptions(
      { verificationStatus: "verified" },
      { highlighted: true, zoom: 13 }
    );
    expect(highlightedOpts.iconSize).toEqual([34, 44]);
    expect(highlightedOpts.iconAnchor).toEqual([17, 43]);
    expect(highlightedOpts.className).toContain("ds-shelter-svg-marker--highlighted");
    expect(highlightedOpts.html).toContain("#2563EB");

    const unknownSvg = buildShelterIconSvg({ hazardStatusUnknown: true });
    expect(unknownSvg).toContain("#6B7280");
    expect(unknownSvg).toContain(">?<");

    const clusterOpts = buildClusterIconOptions({ count: 62, anyInRedZone: false });
    expect(clusterOpts.html).toContain("62");
    expect(clusterOpts.html).toContain("ds-shelter-cluster-badge");
    expect(clusterOpts.html).toContain("<svg");
  });
});
