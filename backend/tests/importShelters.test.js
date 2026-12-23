import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";

import {
  AP_BASE_DISTRICTS,
  normalizeShelterRecord,
  validateShelters,
  buildGeoJsonFeatureCollection,
  buildCoverageReport,
  parseGeoJsonContent,
  parseKmlContent,
  applyDerivedDistricts,
  runImport,
} from "../scripts/import-shelters.js";

describe("shelter normalization and verification defaults", () => {
  it("defaults missing fields to null, operationalStatus to unknown, verificationStatus to unverified", () => {
    const { shelter, invalidCapacityRaw } = normalizeShelterRecord(
      { Name: "Test Shelter A", District: "Nellore" },
      "APSDMA_export.csv"
    );

    assert.equal(invalidCapacityRaw, null);
    assert.equal(shelter.id, null);
    assert.equal(shelter.name, "Test Shelter A");
    assert.equal(shelter.district, "Sri Potti Sriramulu Nellore");
    assert.equal(shelter.mandal, null);
    assert.equal(shelter.village, null);
    assert.equal(shelter.latitude, null);
    assert.equal(shelter.longitude, null);
    assert.equal(shelter.capacity, null);
    assert.deepEqual(shelter.facilities, []);
    assert.equal(shelter.operationalStatus, "unknown");
    assert.equal(shelter.dataSource, "APSDMA_export.csv");
    assert.equal(shelter.verificationStatus, "unverified");
  });

  it("marks verificationStatus as verified only when explicitly indicated", () => {
    const v1 = normalizeShelterRecord({ verified: "yes" }, "src.csv").shelter;
    const v2 = normalizeShelterRecord({ verificationStatus: "Verified" }, "src.csv").shelter;
    const v3 = normalizeShelterRecord({ is_verified: true }, "src.csv").shelter;
    const u1 = normalizeShelterRecord({ verificationStatus: "pending" }, "src.csv").shelter;
    const u2 = normalizeShelterRecord({ verified: "no" }, "src.csv").shelter;

    assert.equal(v1.verificationStatus, "verified");
    assert.equal(v2.verificationStatus, "verified");
    assert.equal(v3.verificationStatus, "verified");
    assert.equal(u1.verificationStatus, "unverified");
    assert.equal(u2.verificationStatus, "unverified");
  });

  it("flags invalid capacity values and keeps capacity null", () => {
    const neg = normalizeShelterRecord({ capacity: -10 }, "s.csv");
    const dec = normalizeShelterRecord({ capacity: "12.5" }, "s.csv");
    const txt = normalizeShelterRecord({ capacity: "approx 200" }, "s.csv");
    const ok = normalizeShelterRecord({ capacity: "1,200" }, "s.csv");

    assert.equal(neg.shelter.capacity, null);
    assert.equal(neg.invalidCapacityRaw, -10);
    assert.equal(dec.shelter.capacity, null);
    assert.equal(dec.invalidCapacityRaw, "12.5");
    assert.equal(txt.shelter.capacity, null);
    assert.equal(txt.invalidCapacityRaw, "approx 200");
    assert.equal(ok.shelter.capacity, 1200);
    assert.equal(ok.invalidCapacityRaw, null);
  });
});

describe("shelter validation rules", () => {
  it("rejects out-of-bounds coords and duplicate IDs, flags near-duplicate coordinates", () => {
    const entries = [
      normalizeShelterRecord(
        { id: "SH-1", name: "Valid 1", district: "Guntur", latitude: 16.3, longitude: 80.4, capacity: 300 },
        "src1.csv"
      ),
      normalizeShelterRecord(
        { id: "SH-2", name: "Near Dup", district: "Guntur", latitude: 16.3001, longitude: 80.4001, capacity: 250 },
        "src2.csv"
      ),
      normalizeShelterRecord(
        { id: "sh-1", name: "Dup ID", district: "Guntur", latitude: 16.5, longitude: 80.6, capacity: 100 },
        "src2.csv"
      ),
      normalizeShelterRecord(
        { id: "SH-3", name: "Outside AP", district: "Guntur", latitude: 28.6, longitude: 77.2, capacity: 100 },
        "src1.csv"
      ),
      normalizeShelterRecord(
        { id: "SH-4", name: "Partial Coords", district: "Krishna", latitude: 16.5, capacity: "bad" },
        "src1.csv"
      ),
    ];

    const { accepted, rejected, validationIssues } = validateShelters(entries);
    assert.equal(accepted.length, 3);
    assert.equal(rejected.length, 2);
    assert.equal(validationIssues.duplicateIds.length, 1);
    assert.equal(validationIssues.outOfBounds.length, 1);
    assert.equal(validationIssues.nearDuplicateCoordinates.length, 1);
    assert.equal(validationIssues.invalidCapacities.length, 1);
    assert.equal(validationIssues.missingCoordinates.length, 1);
  });
});

describe("format parsers and GeoJSON/report output", () => {
  it("parses GeoJSON and KML exports into normalized shelter entries", () => {
    const geoJson = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [83.2185, 17.6868] },
          properties: { shelter_id: "VIZ-1", shelter_name: "Harbour Hall", district: "Visakhapatnam", capacity: 500 },
        },
      ],
    };
    const gParsed = parseGeoJsonContent(geoJson, "apsac.geojson");
    assert.equal(gParsed.length, 1);
    assert.equal(gParsed[0].shelter.id, "VIZ-1");
    assert.equal(gParsed[0].shelter.latitude, 17.6868);
    assert.equal(gParsed[0].shelter.longitude, 83.2185);

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document>
          <Placemark id="KML-1">
            <name>School Shelter</name>
            <ExtendedData>
              <SchemaData>
                <SimpleData name="district">Srikakulam</SimpleData>
                <SimpleData name="capacity">400</SimpleData>
                <SimpleData name="facilities">Water; Power, First Aid</SimpleData>
                <SimpleData name="verified">verified</SimpleData>
              </SchemaData>
            </ExtendedData>
            <Point><coordinates>83.8967,18.2949,0</coordinates></Point>
          </Placemark>
        </Document>
      </kml>`;
    const kParsed = parseKmlContent(kml, "ndem.kml");
    assert.equal(kParsed.length, 1);
    assert.equal(kParsed[0].shelter.id, "KML-1");
    assert.equal(kParsed[0].shelter.district, "Srikakulam");
    assert.equal(kParsed[0].shelter.capacity, 400);
    assert.deepEqual(kParsed[0].shelter.facilities, ["Water", "Power", "First Aid"]);
    assert.equal(kParsed[0].shelter.verificationStatus, "verified");
  });

  it("builds standard GeoJSON FeatureCollection and 13+ district coverage report", () => {
    const { accepted, rejected, validationIssues } = validateShelters([
      normalizeShelterRecord(
        { id: "1", name: "Complete One", district: "Prakasam", latitude: 15.5, longitude: 80.0, capacity: 200 },
        "src.csv"
      ),
      normalizeShelterRecord(
        { id: "2", name: "Incomplete One", district: "Krishna", latitude: 16.5, longitude: 80.6 },
        "src.csv"
      ),
    ]);

    const fc = buildGeoJsonFeatureCollection(accepted, { rejectedCount: rejected.length });
    assert.equal(fc.type, "FeatureCollection");
    assert.equal(fc.features.length, 2);
    assert.deepEqual(fc.features[0].geometry, { type: "Point", coordinates: [80.0, 15.5] });

    const report = buildCoverageReport({
      shelters: accepted,
      rejected,
      validationIssues,
      extraDistricts: ["Kakinada"],
    });
    assert.equal(report.totals.districtsTracked, AP_BASE_DISTRICTS.length + 1);
    assert.ok(report.districtsWithIncompleteData.includes("Krishna"));
    assert.ok(report.districtsWithZeroData.includes("Kakinada"));
    assert.ok(!report.districtsWithZeroData.includes("Prakasam"));
  });

  it("stops with missing_raw_files when raw directory is empty", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "alertx-empty-raw-"));
    try {
      const res = await runImport({
        rawDir: tmpDir,
        sheltersOut: path.join(tmpDir, "out_shelters.json"),
        reportOut: path.join(tmpDir, "out_report.json"),
        logger: { info() {}, warn() {}, error() {} },
      });
      assert.equal(res.status, "missing_raw_files");
      assert.match(res.message, /APSDMA/);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("ingests CSV and XLSX end-to-end inside a temporary directory", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "alertx-import-"));
    const rawDir = path.join(tmpDir, "raw");
    const outShelters = path.join(tmpDir, "ap_shelters.json");
    const outReport = path.join(tmpDir, "shelter_coverage_report.json");
    await import("node:fs/promises").then((fs) => fs.mkdir(rawDir));

    try {
      await writeFile(
        path.join(rawDir, "apsdma.csv"),
        "id,name,district,mandal,village,latitude,longitude,capacity,facilities,verificationStatus\n" +
          "AP-1,Cyclone Shelter 1,Guntur,Repalle,VillageA,16.01,80.83,500,\"Water,Power\",verified\n",
        "utf8"
      );

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Shelters");
      ws.addRow(["id", "name", "district", "latitude", "longitude", "capacity"]);
      ws.addRow(["AP-2", "Cyclone Shelter 2", "Bapatla", 15.9, 80.47, 350]);
      await wb.xlsx.writeFile(path.join(rawDir, "ndem.xlsx"));

      const res = await runImport({
        rawDir,
        sheltersOut: outShelters,
        reportOut: outReport,
        logger: { info() {}, warn() {}, error() {} },
      });

      assert.equal(res.status, "ok");
      assert.equal(res.acceptedCount, 2);
      const writtenGeo = JSON.parse(await readFile(outShelters, "utf8"));
      assert.equal(writtenGeo.type, "FeatureCollection");
      assert.equal(writtenGeo.features.length, 2);

      const writtenReport = JSON.parse(await readFile(outReport, "utf8"));
      assert.ok(writtenReport.districts.some((d) => d.district === "Bapatla"));
      assert.ok(writtenReport.totals.districtsTracked >= 14);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("excludes office, historic, and warning/memorial/authority records and sets OSM defaults", () => {
    const osmGeo = {
      type: "FeatureCollection",
      generator: "overpass-turbo",
      copyright: "The data included in this document is from www.openstreetmap.org.",
      features: [
        {
          type: "Feature",
          id: "way/1",
          geometry: { type: "Point", coordinates: [83.3, 17.7] },
          properties: { name: "Cyclone Warning Centre", office: "government" },
        },
        {
          type: "Feature",
          id: "node/2",
          geometry: { type: "Point", coordinates: [81.1, 16.1] },
          properties: { name: "1864 Cyclone Memorial", historic: "memorial" },
        },
        {
          type: "Feature",
          id: "node/3",
          geometry: { type: "Point", coordinates: [80.6, 16.4] },
          properties: { name: "Disaster Management Authority" },
        },
        {
          type: "Feature",
          id: "node/4",
          geometry: { type: "Point", coordinates: [82.2, 16.5] },
          properties: { name: "Real Cyclone Shelter", verified: "yes" },
        },
      ],
    };

    const parsed = parseGeoJsonContent(osmGeo, "osm_shelters.geojson");
    const { accepted, rejected, validationIssues } = validateShelters(parsed);

    assert.equal(accepted.length, 1);
    assert.equal(rejected.length, 3);
    assert.equal(validationIssues.nonShelters.length, 3);
    assert.equal(accepted[0].id, "node/4");
    assert.equal(accepted[0].dataSource, "OpenStreetMap contributors (ODbL)");
    assert.equal(accepted[0].verificationStatus, "unverified");
    assert.equal(accepted[0].operationalStatus, "unknown");
    assert.equal(accepted[0].district, null);
    assert.equal(accepted[0].capacity, null);
  });

  it("derives null districts from census point-in-polygon without overwriting source districts", () => {
    const censusDistricts = [
      {
        name: "Krishna",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [80.5, 16.0],
              [81.5, 16.0],
              [81.5, 16.8],
              [80.5, 16.8],
              [80.5, 16.0],
            ],
          ],
        },
      },
    ];

    const shelters = [
      { id: "inside", district: null, districtSource: null, latitude: 16.4, longitude: 81.0 },
      { id: "outside", district: null, districtSource: null, latitude: 17.7, longitude: 83.3 },
      { id: "preset", district: "Guntur", districtSource: null, latitude: 16.4, longitude: 81.0 },
    ];

    const derivedCount = applyDerivedDistricts(shelters, censusDistricts);
    assert.equal(derivedCount, 1);

    assert.equal(shelters[0].district, "Krishna");
    assert.equal(shelters[0].districtSource, "derived from coordinates");

    assert.equal(shelters[1].district, null);
    assert.equal(shelters[1].districtSource, null);

    // Must never overwrite district provided by source file.
    assert.equal(shelters[2].district, "Guntur");
    assert.equal(shelters[2].districtSource, null);
  });
});
