import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ShelterDetailsBlock, {
  buildGoogleMapsDirectionsUrl,
  buildShelterDetailRows,
} from "./ShelterDetailsBlock.jsx";
import NearbySheltersPanel from "./NearbySheltersPanel.jsx";
import SelectedShelterCard from "./SelectedShelterCard.jsx";
import PopupCard from "./PopupCard.jsx";

describe("ShelterDetailsBlock helpers", () => {
  it("shows real fields and uses Unconfirmed for missing beds, capacity, facilities, and status", () => {
    const rows = buildShelterDetailRows(
      {
        name: "Cyclone Shelter",
        district: "Bapatla",
        mandal: null,
        village: null,
        latitude: 15.84,
        longitude: 80.5,
        capacity: null,
        facilities: [],
        verificationStatus: "unverified",
        dataSource: "OpenStreetMap contributors (ODbL)",
      },
      { locality: "Suryalanka", district: "Bapatla" },
      null
    );

    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey.location).toBe("Suryalanka, Bapatla");
    expect(byKey.distance).toBe("Unconfirmed");
    expect(byKey.beds).toBe("Unconfirmed");
    expect(byKey.capacity).toBe("Unconfirmed");
    expect(byKey.facilities).toBe("Unconfirmed");
    expect(byKey.status).toBe("Unconfirmed");
    expect(byKey.source).toBeUndefined();
  });

  it("uses road distance + ETA when routed and builds driving-mode Google Maps URL", () => {
    const rows = buildShelterDetailRows(
      { capacity: 500, beds: 120, facilities: ["Water"] },
      null,
      { distanceKm: 6.9, etaMinutes: 12, approximate: false }
    );
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey.distance).toBe("6.9 km by road · ETA 12 min");
    expect(byKey.capacity).toBe("500");
    expect(byKey.beds).toBe("120");
    expect(byKey.facilities).toBe("Water");

    const url = buildGoogleMapsDirectionsUrl({
      origin: { latitude: 17.71, longitude: 83.17 },
      destination: { latitude: 17.69, longitude: 83.21 },
    });
    expect(url).toContain("https://www.google.com/maps/dir/");
    expect(url).toContain("travelmode=driving");
    expect(url).toContain("origin=17.71%2C83.17");
    expect(url).toContain("destination=17.69%2C83.21");

    const noOrigin = buildGoogleMapsDirectionsUrl({
      destination: { latitude: 17.69, longitude: 83.21 },
    });
    expect(noOrigin).not.toContain("origin=");
    expect(buildGoogleMapsDirectionsUrl({ destination: null })).toBeNull();
  });

  it("keeps 'Demo data' note, lists real shelters first, and omits 'Sample - not a real shelter' box", () => {
    const sample = {
      id: "sample-1",
      name: "Demo Shelter",
      district: "Nellore",
      latitude: 14.44,
      longitude: 79.98,
      verificationStatus: "unverified",
      isSample: true,
      sampleLabel: "Sample - not a real shelter",
    };
    const real = {
      id: "real-1",
      name: "Real OSM Shelter",
      district: "Konaseema",
      latitude: 16.58,
      longitude: 82.0,
      verificationStatus: "unverified",
      isSample: false,
      sampleLabel: null,
    };

    const detailsHtml = renderToStaticMarkup(createElement(ShelterDetailsBlock, { shelter: sample }));
    expect(detailsHtml).not.toContain("Sample - not a real shelter");

    const panelHtml = renderToStaticMarkup(
      createElement(NearbySheltersPanel, {
        nearbyState: { state: "location_required" },
        allShelters: [sample, real],
      })
    );
    expect(panelHtml).toContain("Demo data");
    expect(panelHtml).not.toContain("Sample - not a real shelter");
    expect(panelHtml.indexOf("Real OSM Shelter")).toBeLessThan(panelHtml.indexOf("Demo Shelter"));

    const cardHtml = renderToStaticMarkup(
      createElement(SelectedShelterCard, { shelter: sample })
    );
    expect(cardHtml).not.toContain("Sample - not a real shelter");

    const nearestHtml = renderToStaticMarkup(
      createElement(PopupCard, { title: "You are here", shelters: [sample] })
    );
    expect(nearestHtml).not.toContain("Sample - not a real shelter");
  });
});
