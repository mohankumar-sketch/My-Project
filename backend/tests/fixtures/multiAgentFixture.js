// Test-only fixtures for multi-agent unit and route tests.
// NEVER import this file from runtime/production code.

export const TEST_TIMESTAMP = "2026-12-20T09:30:00.000Z";

export const fixtureCensusEntry = {
  status: "ok",
  exposedStatus: "ok",
  fetchedAt: TEST_TIMESTAMP,
  value: {
    metadata: { source: "test-fixture", lastUpdated: TEST_TIMESTAMP },
    districts: [
      {
        name: "FixtureNorth",
        population: 1000,
        coastal: true,
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [83.0, 17.5],
              [83.8, 17.5],
              [83.8, 18.2],
              [83.0, 18.2],
              [83.0, 17.5],
            ],
          ],
        },
      },
      {
        name: "FixtureSouth",
        population: 400,
        coastal: true,
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [80.0, 15.5],
              [80.6, 15.5],
              [80.6, 16.2],
              [80.0, 16.2],
              [80.0, 15.5],
            ],
          ],
        },
      },
    ],
  },
};

export const fixtureWeatherEntry = {
  status: "ok",
  exposedStatus: "ok",
  fetchedAt: TEST_TIMESTAMP,
  error: null,
  value: {
    source: "open-meteo",
    pointCount: 4,
    locations: [
      // FixtureNorth: 1 RED point, 1 ORANGE point => redShare=0.5, orangeShare=0.5
      // redPop=500, orangePop=500, exposedPop=1000, riskScore=75
      {
        latitude: 17.7,
        longitude: 83.25,
        district: "FixtureNorth",
        elevation: 2,
        current: {
          time: "2026-12-20T09:30",
          windGusts10m: 102,
          surfacePressure: 978,
          precipitation: 28,
        },
      },
      {
        latitude: 17.95,
        longitude: 83.55,
        district: "FixtureNorth",
        elevation: 4,
        current: {
          time: "2026-12-20T09:30",
          windGusts10m: 70,
          surfacePressure: 992,
          precipitation: 9,
        },
      },
      // FixtureSouth: 2 GREEN points => riskScore=0
      {
        latitude: 15.75,
        longitude: 80.25,
        district: "FixtureSouth",
        elevation: 10,
        current: {
          time: "2026-12-20T09:30",
          windGusts10m: 20,
          surfacePressure: 1012,
          precipitation: 0,
        },
      },
      {
        latitude: 15.95,
        longitude: 80.45,
        district: "FixtureSouth",
        elevation: 12,
        current: {
          time: "2026-12-20T09:30",
          windGusts10m: 18,
          surfacePressure: 1013,
          precipitation: 1,
        },
      },
    ],
  },
};

export const fixtureSheltersGeoJson = {
  type: "FeatureCollection",
  features: [
    // Inside RED grid cell around (17.7, 83.25) -> MUST be excluded!
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.25, 17.7] },
      properties: {
        id: "SH-RED",
        name: "Red Zone Building",
        district: "FixtureNorth",
        latitude: 17.7,
        longitude: 83.25,
        capacity: 1000,
        operationalStatus: "open",
        verificationStatus: "verified",
      },
    },
    // Safe & nearest to RED origin (17.7, 83.25), verified + open, capacity 300
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.45, 17.85] },
      properties: {
        id: "SH-SAFE-1",
        name: "Safe Hall 1",
        district: "FixtureNorth",
        latitude: 17.85,
        longitude: 83.45,
        capacity: 300,
        operationalStatus: "open",
        verificationStatus: "verified",
      },
    },
    // Safe, second nearest, unverified + unknown status, capacity 150 (total 450 < 500 displaced!)
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.55, 17.95] },
      properties: {
        id: "SH-SAFE-2",
        name: "Safe Hall 2",
        district: "FixtureNorth",
        latitude: 17.95,
        longitude: 83.55,
        capacity: 150,
        operationalStatus: "unknown",
        verificationStatus: "unverified",
      },
    },
    // Null capacity -> MUST be flagged as "capacity unknown" and excluded from assignment
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.5, 17.88] },
      properties: {
        id: "SH-UNK-CAP",
        name: "Unknown Capacity Center",
        district: "FixtureNorth",
        latitude: 17.88,
        longitude: 83.5,
        capacity: null,
        operationalStatus: "unknown",
        verificationStatus: "unverified",
      },
    },
    // Explicitly closed -> MUST be excluded
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.42, 17.8] },
      properties: {
        id: "SH-CLOSED",
        name: "Closed School",
        district: "FixtureNorth",
        latitude: 17.8,
        longitude: 83.42,
        capacity: 500,
        operationalStatus: "closed",
        verificationStatus: "verified",
      },
    },
  ],
};

export const fixtureCapEntry = {
  status: "ok",
  exposedStatus: "ok",
  fetchedAt: TEST_TIMESTAMP,
  value: {
    source: "imd-cap-alerts",
    alerts: [
      {
        identifier: "CAP-TEST-1",
        event: "Cyclone Warning",
        headline: "Cyclone warning for FixtureNorth coastal area",
        description: "Strong winds expected in FixtureNorth",
        instruction: "Follow evacuation orders",
        severity: "Severe",
        urgency: "Immediate",
        certainty: "Likely",
        sent: TEST_TIMESTAMP,
        areas: [{ areaDesc: "FixtureNorth, Andhra Pradesh" }],
        link: "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=CAP-TEST-1",
      },
    ],
  },
};
