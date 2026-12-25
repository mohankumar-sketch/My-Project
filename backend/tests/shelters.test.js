import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createSheltersRouter } from "../routes/shelters.js";

function startTestServer(router) {
  const app = express();
  app.use("/api/shelters", router);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

describe("GET /api/shelters", () => {
  it("returns loaded shelters as a GeoJSON FeatureCollection with metadata", async () => {
    const fixture = {
      type: "FeatureCollection",
      metadata: { generatedAt: "2026-12-23T17:00:00.000Z" },
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [82.23, 16.57] },
          properties: {
            id: "node/1",
            name: "Cyclone Shelter",
            district: null,
            capacity: null,
            dataSource: "OpenStreetMap contributors (ODbL)",
            verificationStatus: "unverified",
            operationalStatus: "unknown",
          },
        },
      ],
    };

    const srv = await startTestServer(
      createSheltersRouter({
        loadSheltersCollection: async () => fixture,
        getCensusEntry: () => ({ value: { districts: [] }, fetchedAt: null }),
      })
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/shelters`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.type, "FeatureCollection");
      assert.equal(body.metadata.count, 1);
      assert.equal(body.metadata.source, "OpenStreetMap contributors (ODbL)");
      assert.equal(body.metadata.lastUpdated, "2026-12-23T17:00:00.000Z");
      assert.equal(body.features.length, 1);
    } finally {
      await srv.close();
    }
  });

  it("returns 503 unavailable when 0 shelters are loaded", async () => {
    const srv = await startTestServer(
      createSheltersRouter({
        loadSheltersCollection: async () => ({
          type: "FeatureCollection",
          metadata: { generatedAt: null },
          features: [],
        }),
        getCensusEntry: () => ({ value: { districts: [] }, fetchedAt: null }),
      })
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/shelters`);
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.status, "unavailable");
    } finally {
      await srv.close();
    }
  });

  it("serves all 23 loaded shelters from bundled ap_shelters.json", async () => {
    const srv = await startTestServer(
      createSheltersRouter({
        getCensusEntry: () => ({ value: { districts: [] }, fetchedAt: null }),
      })
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/shelters`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.type, "FeatureCollection");
      assert.equal(body.metadata.count, 23);
      assert.match(body.metadata.source, /OpenStreetMap/i);
      assert.ok(body.features.every((f) => f.properties.verificationStatus === "unverified"));
      assert.ok(body.metadata.lastUpdated);
    } finally {
      await srv.close();
    }
  });
});
