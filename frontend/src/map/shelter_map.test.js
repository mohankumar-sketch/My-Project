import { describe, it, expect, vi } from "vitest";

vi.mock("leaflet", () => ({
  default: {},
}));
vi.mock("leaflet.markercluster", () => ({
  MarkerClusterGroup: class {},
}));
vi.mock("leaflet.markercluster/dist/MarkerCluster.Default.css", () => ({}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MAP_TYPES,
  MAP_TYPE_STORAGE_KEY,
  buildShelterPopupHtml,
  getShelterMarkerStyle,
  buildShelterIconSvg,
  buildShelterMarkerIconOptions,
  buildClusterIconOptions,
  collectLayerBounds,
  loadSavedMapType,
  normalizeMapType,
  saveMapType,
} from "./shelter_map.js";
import { MapErrorFallback } from "../components/MapErrorBoundary.jsx";
import FloatingControls from "../components/FloatingControls.jsx";
import MapTypeControl from "../components/MapTypeControl.jsx";
import MapAttribution from "../components/MapAttribution.jsx";
import WindyMapFrame, {
  buildWindyEmbedUrl,
  shouldReloadWindyView,
} from "../components/WindyMapFrame.jsx";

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

  it("does not render 'Sample - not a real shelter' orange box or badge on sample map markers", () => {
    const sample = {
      name: "Demo Cyclone Shelter",
      district: "Nellore",
      verificationStatus: "unverified",
      isSample: true,
      sampleLabel: "Sample - not a real shelter",
    };
    const html = buildShelterPopupHtml(sample);
    expect(html).not.toContain("Sample - not a real shelter");

    const svg = buildShelterIconSvg(sample);
    expect(svg).not.toContain('stroke-dasharray="3 2"');
    expect(svg).not.toContain(">S<");

    const opts = buildShelterMarkerIconOptions(sample, { zoom: 12 });
    expect(opts.className).not.toContain("ds-shelter-svg-marker--sample");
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

  it("collectLayerBounds handles markers, circles, polygons, polylines, nested layer groups, and skips invalid/empty layers", () => {
    function makeMockBounds(points = []) {
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      const extendPoint = (p) => {
        if (!p || typeof p.lat !== "number" || typeof p.lng !== "number") return;
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
      };
      for (const p of points) extendPoint(p);
      return {
        isValid: () => Number.isFinite(minLat) && Number.isFinite(minLng),
        getSouthWest: () => ({ lat: minLat, lng: minLng }),
        getNorthEast: () => ({ lat: maxLat, lng: maxLng }),
        extend(input) {
          if (!input) return this;
          if (typeof input.isValid === "function") {
            if (input.isValid()) {
              extendPoint(input.getSouthWest());
              extendPoint(input.getNorthEast());
            }
          } else {
            extendPoint(input);
          }
          return this;
        },
      };
    }

    const mockL = { latLngBounds: (pts) => makeMockBounds(pts) };

    const marker = { getLatLng: () => ({ lat: 17.5, lng: 83.1 }) };
    const circle = {
      getBounds: () =>
        makeMockBounds([
          { lat: 16.9, lng: 82.0 },
          { lat: 17.1, lng: 82.2 },
        ]),
    };
    const detachedCircle = {
      getBounds: () => {
        throw new Error("Bounds unavailable before addTo(map)");
      },
      getLatLng: () => ({ lat: 16.5, lng: 81.5 }),
    };
    const polygon = {
      getBounds: () =>
        makeMockBounds([
          { lat: 13.0, lng: 79.8 },
          { lat: 13.6, lng: 80.3 },
        ]),
    };
    const polyline = {
      getBounds: () =>
        makeMockBounds([
          { lat: 18.2, lng: 84.0 },
          { lat: 18.5, lng: 84.4 },
        ]),
    };
    // Exact crash shape: L.layerGroup has getLayers(), NO getBounds(), NO getLatLng().
    const innerLayerGroup = { getLayers: () => [marker, detachedCircle] };
    const outerLayerGroup = { getLayers: () => [innerLayerGroup, polygon] };
    const emptyLayerGroup = { getLayers: () => [] };
    const invalidBoundsLayer = { getBounds: () => makeMockBounds([]) };
    const throwingLayer = {
      getBounds: () => {
        throw new Error("broken layer");
      },
    };
    const tileLikeLayer = { getTileUrl: () => "https://tile.example.com" };

    // Guard against circular group references.
    const circularGroup = { getLayers: () => [] };
    circularGroup.getLayers = () => [circularGroup, polyline];

    const bounds = collectLayerBounds(
      [
        null,
        undefined,
        emptyLayerGroup,
        tileLikeLayer,
        invalidBoundsLayer,
        throwingLayer,
        outerLayerGroup,
        circle,
        circularGroup,
      ],
      mockL
    );

    expect(bounds.isValid()).toBe(true);
    expect(bounds.getSouthWest()).toEqual({ lat: 13.0, lng: 79.8 });
    expect(bounds.getNorthEast()).toEqual({ lat: 18.5, lng: 84.4 });

    // Empty input returns invalid bounds safely without throwing.
    const emptyBounds = collectLayerBounds([emptyLayerGroup, tileLikeLayer, null], mockL);
    expect(emptyBounds.isValid()).toBe(false);
  });

  it("MapErrorFallback keeps emergency dialer 112 and retry usable", () => {
    const html = renderToStaticMarkup(
      createElement(MapErrorFallback, { onRetry: () => {} })
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('href="tel:112"');
    expect(html).toContain("Open dialer (112)");
    expect(html).toContain("Retry map");
  });

  it("supports Standard and Satellite map types, persistence, Layers button, and Esri attribution", () => {
    expect(MAP_TYPES.standard.label).toBe("Standard");
    expect(MAP_TYPES.satellite.label).toBe("Satellite");
    expect(MAP_TYPES.satellite.url).toContain("server.arcgisonline.com");
    expect(MAP_TYPES.satellite.url).toContain("{z}/{y}/{x}");
    expect(MAP_TYPES.satellite.attribution).toContain("Esri");

    const mem = new Map();
    const storage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
    };
    expect(loadSavedMapType(storage)).toBe("standard");
    saveMapType("satellite", storage);
    expect(storage.getItem(MAP_TYPE_STORAGE_KEY)).toBe("satellite");
    expect(loadSavedMapType(storage)).toBe("satellite");
    storage.setItem(MAP_TYPE_STORAGE_KEY, "invalid");
    expect(loadSavedMapType(storage)).toBe("standard");

    const controlsHtml = renderToStaticMarkup(
      createElement(FloatingControls, {})
    );
    expect(controlsHtml).not.toContain('aria-label="Map type"');

    const mapTypeHtml = renderToStaticMarkup(
      createElement(MapTypeControl, { mapType: "satellite" })
    );
    expect(mapTypeHtml).toContain("ds-top-right-layers");
    expect(mapTypeHtml).toContain('aria-label="Map type"');
    expect(mapTypeHtml).toContain("active-ai");

    const osmAttrib = renderToStaticMarkup(
      createElement(MapAttribution, { open: true, mapType: "standard" })
    );
    expect(osmAttrib).toContain("OpenStreetMap");

    const esriAttrib = renderToStaticMarkup(
      createElement(MapAttribution, { open: true, mapType: "satellite" })
    );
    expect(esriAttrib).toContain("Esri");
    expect(esriAttrib).toContain("Maxar");

    // Windy map type is selectable, never persisted as startup type, and falls back to Standard.
    expect(MAP_TYPES.windy.label).toBe("Windy");
    expect(normalizeMapType("windy")).toBe("windy");
    saveMapType("satellite", storage);
    saveMapType("windy", storage);
    expect(storage.getItem(MAP_TYPE_STORAGE_KEY)).toBe("satellite");
    storage.setItem(MAP_TYPE_STORAGE_KEY, "windy");
    expect(loadSavedMapType(storage)).toBe("standard");
    // Windy embed URL uses no API key, report parameters, and rounds coords to 2 dp.
    const radarUrl = buildWindyEmbedUrl({
      lat: 17.6868,
      lon: 83.2185,
      zoom: 8,
      overlay: "radar",
    });
    const parsedRadar = new URL(radarUrl);
    expect(`${parsedRadar.origin}${parsedRadar.pathname}`).toBe(
      "https://embed.windy.com/embed2.html"
    );
    expect(parsedRadar.searchParams.get("lat")).toBe("17.69");
    expect(parsedRadar.searchParams.get("lon")).toBe("83.22");
    expect(parsedRadar.searchParams.get("detailLat")).toBe("17.69");
    expect(parsedRadar.searchParams.get("detailLon")).toBe("83.22");
    expect(parsedRadar.searchParams.get("zoom")).toBe("8");
    expect(parsedRadar.searchParams.get("level")).toBe("surface");
    expect(parsedRadar.searchParams.get("overlay")).toBe("radar");
    expect(parsedRadar.searchParams.get("product")).toBe("radar");
    expect(parsedRadar.searchParams.get("menu")).toBe("");
    expect(parsedRadar.searchParams.get("message")).toBe("true");
    expect(parsedRadar.searchParams.get("marker")).toBe("");
    expect(parsedRadar.searchParams.get("calendar")).toBe("now");
    expect(parsedRadar.searchParams.get("pressure")).toBe("");
    expect(parsedRadar.searchParams.get("type")).toBe("map");
    expect(parsedRadar.searchParams.get("location")).toBe("coordinates");
    expect(parsedRadar.searchParams.get("detail")).toBe("");
    expect(parsedRadar.searchParams.get("metricWind")).toBe("km/h");
    expect(parsedRadar.searchParams.get("metricTemp")).toBe("°C");
    expect(parsedRadar.searchParams.get("radarRange")).toBe("-1");
    expect(parsedRadar.searchParams.get("key")).toBeNull();

    const pressureUrl = new URL(
      buildWindyEmbedUrl({ lat: 17.69, lon: 83.22, zoom: 8, pressure: true })
    );
    expect(pressureUrl.searchParams.get("pressure")).toBe("true");

    // Keeps warm iframe alive for tiny pan/jitter; reloads when view moved significantly.
    expect(
      shouldReloadWindyView(
        { lat: 17.69, lon: 83.22, zoom: 8 },
        { lat: 17.7, lon: 83.23, zoom: 8 }
      )
    ).toBe(false);
    expect(
      shouldReloadWindyView(
        { lat: 17.69, lon: 83.22, zoom: 8 },
        { lat: 18.2, lon: 83.22, zoom: 8 }
      )
    ).toBe(true);
    expect(
      shouldReloadWindyView(
        { lat: 17.69, lon: 83.22, zoom: 8 },
        { lat: 17.69, lon: 83.22, zoom: 10 }
      )
    ).toBe(true);

    const defaultUrl = new URL(buildWindyEmbedUrl({ lat: 16.5, lon: 80.6, zoom: 7 }));
    expect(defaultUrl.searchParams.get("overlay")).toBe("wind");
    expect(defaultUrl.searchParams.get("product")).toBe("ecmwf");

    const windUrl = new URL(
      buildWindyEmbedUrl({ lat: 16.5, lon: 80.6, zoom: 7, overlay: "wind" })
    );
    expect(windUrl.searchParams.get("product")).toBe("ecmwf");

    const markerUrl = new URL(
      buildWindyEmbedUrl({ lat: 17.69, lon: 83.22, zoom: 11, marker: true })
    );
    expect(markerUrl.searchParams.get("marker")).toBe("true");

    const windyHtml = renderToStaticMarkup(
      createElement(WindyMapFrame, {
        initialView: { lat: 17.69, lon: 83.22, zoom: 8 },
        marker: true,
        onLocateMe: () => {},
      })
    );
    expect(windyHtml).toContain("https://embed.windy.com/embed2.html");
    expect(windyHtml).toContain('aria-label="Locate me on Windy map"');
    expect(windyHtml).not.toContain("Weather layers");
    expect(windyHtml).not.toContain("ds-windy-overlay-bar");

    const windyAttrib = renderToStaticMarkup(
      createElement(MapAttribution, { open: true, mapType: "windy" })
    );
    expect(windyAttrib).toContain("Windy.com");
  });
});
