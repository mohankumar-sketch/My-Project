// Official shelter data ingestion pipeline for ALERTX.
// Reads official exports (CSV, XLSX, GeoJSON, KML) from backend/data/raw/
// and outputs normalized GeoJSON FeatureCollection + district coverage report.
// Never fabricates shelter records or fills unknown fields with guessed values.

import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseCsv } from "csv-parse/sync";
import ExcelJS from "exceljs";
import { XMLParser } from "fast-xml-parser";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RAW_DIR = path.resolve(__dirname, "..", "data", "raw");
export const DEFAULT_SHELTERS_OUT = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_shelters.json"
);
export const DEFAULT_REPORT_OUT = path.resolve(
  __dirname,
  "..",
  "data",
  "shelter_coverage_report.json"
);
export const DEFAULT_CENSUS_PATH = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_districts_census.json"
);

export const SUPPORTED_EXTENSIONS = Object.freeze([
  ".csv",
  ".xlsx",
  ".geojson",
  ".json",
  ".kml",
]);

export const AP_BOUNDS = Object.freeze({
  minLat: 12.6,
  maxLat: 19.2,
  minLon: 76.7,
  maxLon: 84.8,
});

export const NEAR_DUPLICATE_METERS = 50;

// Official baseline 13 districts of Andhra Pradesh (post-2014).
// Additional reorganized districts from ap_districts_census.json or raw files are added dynamically.
export const AP_BASE_DISTRICTS = Object.freeze([
  "Srikakulam",
  "Vizianagaram",
  "Visakhapatnam",
  "East Godavari",
  "West Godavari",
  "Krishna",
  "Guntur",
  "Prakasam",
  "Sri Potti Sriramulu Nellore",
  "Chittoor",
  "Kadapa",
  "Anantapur",
  "Kurnool",
]);

const DISTRICT_ALIASES = new Map([
  ["nellore", "Sri Potti Sriramulu Nellore"],
  ["spsr nellore", "Sri Potti Sriramulu Nellore"],
  ["sps nellore", "Sri Potti Sriramulu Nellore"],
  ["sri potti sriramulu nellore", "Sri Potti Sriramulu Nellore"],
  ["ysr", "Kadapa"],
  ["ysr kadapa", "Kadapa"],
  ["cuddapah", "Kadapa"],
  ["ananthapuramu", "Anantapur"],
  ["ananthapur", "Anantapur"],
  ["vizag", "Visakhapatnam"],
  ["eastgodavari", "East Godavari"],
  ["westgodavari", "West Godavari"],
  ["konaseema", "Dr. B.R. Ambedkar Konaseema"],
]);

const FIELD_ALIASES = Object.freeze({
  id: ["id", "shelterid", "sheltercode", "code", "objectid", "fid", "gid", "slno"],
  name: [
    "name",
    "sheltername",
    "facilityname",
    "buildingname",
    "cyclonesheltername",
    "shelter",
    "title",
    "locationname",
  ],
  district: ["district", "districtname", "dist", "distname"],
  mandal: ["mandal", "mandalname", "tehsil", "taluk", "block", "subdistrict"],
  village: [
    "village",
    "villagename",
    "habitation",
    "town",
    "locality",
    "gp",
    "grampanchayat",
  ],
  latitude: ["latitude", "lat", "y", "latdd"],
  longitude: ["longitude", "lon", "lng", "long", "x", "londd"],
  capacity: [
    "capacity",
    "maxcapacity",
    "intake",
    "sheltercapacity",
    "accommodationcapacity",
    "persons",
  ],
  facilities: ["facilities", "amenities", "services", "availablefacilities"],
  operationalStatus: [
    "operationalstatus",
    "status",
    "currentstatus",
    "openstatus",
    "functionalstatus",
  ],
  dataSource: ["datasource", "source", "agency", "department"],
  verificationStatus: [
    "verificationstatus",
    "verified",
    "isverified",
    "verifiedstatus",
    "verification",
  ],
});

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  removeNSPrefix: true,
});

function normalizeKey(key) {
  return String(key ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function toNullableString(value) {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  return str === "" || str.toLowerCase() === "null" || str.toLowerCase() === "n/a"
    ? null
    : str;
}

function pickField(record, aliases) {
  const map = new Map();
  for (const [k, v] of Object.entries(record || {})) {
    map.set(normalizeKey(k), v);
  }
  for (const alias of aliases) {
    if (map.has(alias)) {
      return map.get(alias);
    }
  }
  return undefined;
}

function normalizeDistrict(value) {
  const raw = toNullableString(value);
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  if (DISTRICT_ALIASES.has(lower)) {
    return DISTRICT_ALIASES.get(lower);
  }
  const exactBase = AP_BASE_DISTRICTS.find(
    (d) => d.toLowerCase() === lower
  );
  return exactBase ?? raw;
}

function parseCoordinate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const str = String(value).trim();
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function parseCapacity(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return { capacity: null, invalidRaw: null };
  }
  const raw = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (Number.isInteger(raw) && raw > 0) {
    return { capacity: raw, invalidRaw: null };
  }
  return { capacity: null, invalidRaw: value };
}

function parseFacilities(value) {
  if (Array.isArray(value)) {
    return value
      .map(toNullableString)
      .filter((item) => item !== null);
  }
  const raw = toNullableString(value);
  if (!raw) return [];
  return raw
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function parseVerificationStatus(value) {
  if (value === true) return "verified";
  const raw = toNullableString(value);
  if (!raw) return "unverified";
  const normalized = raw.toLowerCase();
  if (["verified", "true", "yes", "1", "confirmed"].includes(normalized)) {
    return "verified";
  }
  return "unverified";
}

function parseOperationalStatus(value) {
  const raw = toNullableString(value);
  if (!raw) return "unknown";
  return raw.toLowerCase();
}

const NON_SHELTER_NAME_RE =
  /\b(warning\s+cent(?:re|er)|memorial|disaster\s+management\s+authority|authority)\b/i;

export function detectNonShelterReason(rawRecord) {
  if (!rawRecord || typeof rawRecord !== "object") return null;
  if (toNullableString(rawRecord.office) !== null) {
    return `office=${toNullableString(rawRecord.office)}`;
  }
  if (toNullableString(rawRecord.historic) !== null) {
    return `historic=${toNullableString(rawRecord.historic)}`;
  }
  const name = toNullableString(pickField(rawRecord, FIELD_ALIASES.name));
  if (name && NON_SHELTER_NAME_RE.test(name)) {
    return `name_matches_non_shelter:${name}`;
  }
  return null;
}

export function normalizeShelterRecord(
  rawRecord,
  defaultSource,
  { forceUnverified = false } = {}
) {
  const latRaw = pickField(rawRecord, FIELD_ALIASES.latitude);
  const lonRaw = pickField(rawRecord, FIELD_ALIASES.longitude);
  const capacityParsed = parseCapacity(pickField(rawRecord, FIELD_ALIASES.capacity));

  const shelter = {
    id: toNullableString(pickField(rawRecord, FIELD_ALIASES.id)),
    name: toNullableString(pickField(rawRecord, FIELD_ALIASES.name)),
    district: normalizeDistrict(pickField(rawRecord, FIELD_ALIASES.district)),
    districtSource: null,
    mandal: toNullableString(pickField(rawRecord, FIELD_ALIASES.mandal)),
    village: toNullableString(pickField(rawRecord, FIELD_ALIASES.village)),
    latitude: parseCoordinate(latRaw),
    longitude: parseCoordinate(lonRaw),
    capacity: capacityParsed.capacity,
    facilities: parseFacilities(pickField(rawRecord, FIELD_ALIASES.facilities)),
    operationalStatus: parseOperationalStatus(
      pickField(rawRecord, FIELD_ALIASES.operationalStatus)
    ),
    dataSource:
      toNullableString(pickField(rawRecord, FIELD_ALIASES.dataSource)) ??
      defaultSource,
    verificationStatus: forceUnverified
      ? "unverified"
      : parseVerificationStatus(
          pickField(rawRecord, FIELD_ALIASES.verificationStatus)
        ),
  };

  return {
    shelter,
    invalidCapacityRaw: capacityParsed.invalidRaw,
    nonShelterReason: detectNonShelterReason(rawRecord),
  };
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6_371_000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isWithinApBounds(lat, lon) {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= AP_BOUNDS.minLat &&
    lat <= AP_BOUNDS.maxLat &&
    lon >= AP_BOUNDS.minLon &&
    lon <= AP_BOUNDS.maxLon
  );
}

export function validateShelters(
  normalizedEntries,
  { nearDuplicateMeters = NEAR_DUPLICATE_METERS } = {}
) {
  const accepted = [];
  const rejected = [];
  const seenIds = new Map();

  const validationIssues = {
    outOfBounds: [],
    duplicateIds: [],
    nearDuplicateCoordinates: [],
    invalidCapacities: [],
    missingCoordinates: [],
    nonShelters: [],
  };

  for (const entry of normalizedEntries) {
    const { shelter, invalidCapacityRaw, nonShelterReason = null } = entry;

    if (nonShelterReason) {
      const issue = {
        reason: `not_a_shelter (${nonShelterReason})`,
        id: shelter.id,
        name: shelter.name,
        dataSource: shelter.dataSource,
      };
      validationIssues.nonShelters.push(issue);
      rejected.push(issue);
      continue;
    }

    if (invalidCapacityRaw !== null) {
      validationIssues.invalidCapacities.push({
        id: shelter.id,
        name: shelter.name,
        dataSource: shelter.dataSource,
        rawValue: invalidCapacityRaw,
      });
    }

    const hasLat = shelter.latitude !== null;
    const hasLon = shelter.longitude !== null;
    if (hasLat !== hasLon || (!hasLat && !hasLon)) {
      shelter.latitude = null;
      shelter.longitude = null;
      validationIssues.missingCoordinates.push({
        id: shelter.id,
        name: shelter.name,
        district: shelter.district,
        dataSource: shelter.dataSource,
      });
    } else if (!isWithinApBounds(shelter.latitude, shelter.longitude)) {
      const issue = {
        reason: "coordinates_outside_ap_bounds",
        id: shelter.id,
        name: shelter.name,
        district: shelter.district,
        latitude: shelter.latitude,
        longitude: shelter.longitude,
        dataSource: shelter.dataSource,
      };
      validationIssues.outOfBounds.push(issue);
      rejected.push(issue);
      continue;
    }

    if (shelter.id !== null) {
      const idKey = shelter.id.toLowerCase();
      if (seenIds.has(idKey)) {
        const issue = {
          reason: "duplicate_id",
          id: shelter.id,
          name: shelter.name,
          firstSource: seenIds.get(idKey),
          dataSource: shelter.dataSource,
        };
        validationIssues.duplicateIds.push(issue);
        rejected.push(issue);
        continue;
      }
      seenIds.set(idKey, shelter.dataSource);
    }

    accepted.push(shelter);
  }

  // Pairwise near-duplicate coordinate detection across accepted records with valid coords.
  const withCoords = accepted.filter(
    (s) => s.latitude !== null && s.longitude !== null
  );
  for (let i = 0; i < withCoords.length; i += 1) {
    for (let j = i + 1; j < withCoords.length; j += 1) {
      const a = withCoords[i];
      const b = withCoords[j];
      const dist = haversineMeters(
        a.latitude,
        a.longitude,
        b.latitude,
        b.longitude
      );
      if (dist <= nearDuplicateMeters) {
        validationIssues.nearDuplicateCoordinates.push({
          distanceMeters: Number(dist.toFixed(2)),
          first: { id: a.id, name: a.name, district: a.district, dataSource: a.dataSource },
          second: { id: b.id, name: b.name, district: b.district, dataSource: b.dataSource },
        });
      }
    }
  }

  return { accepted, rejected, validationIssues };
}

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonCoords(lon, lat, polygonCoords) {
  if (!Array.isArray(polygonCoords) || polygonCoords.length === 0) return false;
  if (!pointInRing(lon, lat, polygonCoords[0])) return false;
  for (let h = 1; h < polygonCoords.length; h += 1) {
    if (pointInRing(lon, lat, polygonCoords[h])) return false;
  }
  return true;
}

export function pointInDistrictGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    return pointInPolygonCoords(lon, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((coords) =>
      pointInPolygonCoords(lon, lat, coords)
    );
  }
  return false;
}

export function deriveDistrictFromCoordinates(lat, lon, censusDistricts = []) {
  if (
    typeof lat !== "number" ||
    typeof lon !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    !Array.isArray(censusDistricts)
  ) {
    return null;
  }
  for (const dist of censusDistricts) {
    if (!dist?.name || !dist?.geometry) continue;
    if (pointInDistrictGeometry(lon, lat, dist.geometry)) {
      return normalizeDistrict(dist.name);
    }
  }
  return null;
}

export function applyDerivedDistricts(shelters, censusDistricts = []) {
  let derivedCount = 0;
  for (const shelter of shelters) {
    // Never overwrite a district that came from the source file.
    if (shelter.district !== null) continue;
    const matched = deriveDistrictFromCoordinates(
      shelter.latitude,
      shelter.longitude,
      censusDistricts
    );
    if (matched) {
      shelter.district = matched;
      shelter.districtSource = "derived from coordinates";
      derivedCount += 1;
    }
  }
  return derivedCount;
}

export function buildGeoJsonFeatureCollection(
  shelters,
  { sources = [], rejectedCount = 0, generatedAt = new Date().toISOString() } = {}
) {
  const features = shelters.map((shelter) => ({
    type: "Feature",
    geometry:
      shelter.latitude !== null && shelter.longitude !== null
        ? {
            type: "Point",
            coordinates: [shelter.longitude, shelter.latitude],
          }
        : null,
    properties: {
      id: shelter.id,
      name: shelter.name,
      district: shelter.district,
      ...(shelter.districtSource ? { districtSource: shelter.districtSource } : {}),
      mandal: shelter.mandal,
      village: shelter.village,
      latitude: shelter.latitude,
      longitude: shelter.longitude,
      capacity: shelter.capacity,
      facilities: [...shelter.facilities],
      operationalStatus: shelter.operationalStatus,
      dataSource: shelter.dataSource,
      verificationStatus: shelter.verificationStatus,
    },
  }));

  return {
    type: "FeatureCollection",
    metadata: {
      generatedAt,
      sources,
      totalFeatures: features.length,
      rejectedCount,
      verificationPolicy:
        "verificationStatus is 'verified' only when explicitly marked by source; operationalStatus defaults to 'unknown'",
    },
    features,
  };
}

function isShelterComplete(shelter) {
  return (
    shelter.id !== null &&
    shelter.name !== null &&
    shelter.district !== null &&
    shelter.latitude !== null &&
    shelter.longitude !== null &&
    shelter.capacity !== null
  );
}

export function buildCoverageReport({
  shelters,
  rejected,
  validationIssues,
  sources = [],
  extraDistricts = [],
  generatedAt = new Date().toISOString(),
}) {
  const districtSet = new Set(AP_BASE_DISTRICTS);
  for (const name of extraDistricts) {
    if (typeof name === "string" && name.trim() !== "") {
      districtSet.add(normalizeDistrict(name));
    }
  }
  for (const shelter of shelters) {
    if (shelter.district) {
      districtSet.add(shelter.district);
    }
  }

  const byDistrict = new Map();
  for (const name of districtSet) {
    byDistrict.set(name, []);
  }

  let unassignedDistrictCount = 0;
  for (const shelter of shelters) {
    if (!shelter.district) {
      unassignedDistrictCount += 1;
      continue;
    }
    if (!byDistrict.has(shelter.district)) {
      byDistrict.set(shelter.district, []);
    }
    byDistrict.get(shelter.district).push(shelter);
  }

  const districts = [...byDistrict.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([district, records]) => {
      const missingFieldsBreakdown = {
        id: 0,
        name: 0,
        mandal: 0,
        village: 0,
        coordinates: 0,
        capacity: 0,
        facilities: 0,
      };
      let completeRecords = 0;
      let verifiedRecords = 0;

      for (const rec of records) {
        if (isShelterComplete(rec)) completeRecords += 1;
        if (rec.verificationStatus === "verified") verifiedRecords += 1;
        if (rec.id === null) missingFieldsBreakdown.id += 1;
        if (rec.name === null) missingFieldsBreakdown.name += 1;
        if (rec.mandal === null) missingFieldsBreakdown.mandal += 1;
        if (rec.village === null) missingFieldsBreakdown.village += 1;
        if (rec.latitude === null || rec.longitude === null) {
          missingFieldsBreakdown.coordinates += 1;
        }
        if (rec.capacity === null) missingFieldsBreakdown.capacity += 1;
        if (rec.facilities.length === 0) missingFieldsBreakdown.facilities += 1;
      }

      const incompleteRecords = records.length - completeRecords;
      const status =
        records.length === 0
          ? "zero_records"
          : incompleteRecords > 0
            ? "incomplete"
            : "complete";

      return {
        district,
        totalRecords: records.length,
        completeRecords,
        incompleteRecords,
        verifiedRecords,
        unverifiedRecords: records.length - verifiedRecords,
        missingFieldsBreakdown,
        status,
      };
    });

  return {
    generatedAt,
    sources,
    boundsChecked: AP_BOUNDS,
    totals: {
      acceptedShelters: shelters.length,
      rejectedShelters: rejected.length,
      unassignedDistrictCount,
      districtUnknownCount: unassignedDistrictCount,
      districtsTracked: districts.length,
    },
    districtUnknown: {
      label: "district unknown",
      count: unassignedDistrictCount,
    },
    districtsWithZeroData: districts
      .filter((d) => d.status === "zero_records")
      .map((d) => d.district),
    districtsWithIncompleteData: districts
      .filter((d) => d.status === "incomplete")
      .map((d) => d.district),
    validationIssues,
    districts,
  };
}

function toArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export async function readCsvFile(filePath, defaultSource) {
  const text = await readFile(filePath, "utf8");
  const rows = parseCsv(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });
  return rows.map((row) => normalizeShelterRecord(row, defaultSource));
}

export async function readXlsxFile(filePath, defaultSource) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return [];

  const headers = [];
  const entries = [];
  worksheet.eachRow((row, rowNumber) => {
    const values = row.values; // 1-indexed array
    if (rowNumber === 1) {
      for (let c = 1; c < values.length; c += 1) {
        headers[c] = values[c] === undefined || values[c] === null ? "" : String(values[c]).trim();
      }
      return;
    }
    const obj = {};
    let hasAnyValue = false;
    for (let c = 1; c < headers.length; c += 1) {
      const header = headers[c];
      if (!header) continue;
      let cellVal = values[c];
      if (cellVal && typeof cellVal === "object" && "text" in cellVal) {
        cellVal = cellVal.text;
      } else if (cellVal && typeof cellVal === "object" && "result" in cellVal) {
        cellVal = cellVal.result;
      }
      if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== "") {
        hasAnyValue = true;
      }
      obj[header] = cellVal ?? null;
    }
    if (hasAnyValue) {
      entries.push(normalizeShelterRecord(obj, defaultSource));
    }
  });
  return entries;
}

function isOsmGeoJson(jsonObj, defaultSource) {
  const generator = String(jsonObj?.generator || "").toLowerCase();
  const copyright = String(jsonObj?.copyright || "").toLowerCase();
  const metaSource = String(jsonObj?.metadata?.source || "").toLowerCase();
  const srcName = String(defaultSource || "").toLowerCase();
  return (
    generator.includes("overpass") ||
    copyright.includes("openstreetmap.org") ||
    metaSource.includes("openstreetmap") ||
    /^osm[_.-]/.test(srcName)
  );
}

export function parseGeoJsonContent(jsonObj, defaultSource) {
  const features =
    jsonObj?.type === "FeatureCollection" && Array.isArray(jsonObj.features)
      ? jsonObj.features
      : jsonObj?.type === "Feature"
        ? [jsonObj]
        : Array.isArray(jsonObj)
          ? jsonObj
          : null;

  if (!features) {
    throw new Error(`Unsupported GeoJSON/JSON structure in source "${defaultSource}"`);
  }

  const osmExport = isOsmGeoJson(jsonObj, defaultSource);
  const resolvedDefaultSource = osmExport
    ? "OpenStreetMap contributors (ODbL)"
    : defaultSource;

  return features.map((feature) => {
    const props = feature?.properties ? { ...feature.properties } : { ...feature };
    if (pickField(props, FIELD_ALIASES.id) === undefined && feature?.id) {
      props.id = feature.id;
    }
    if (
      feature?.geometry?.type === "Point" &&
      Array.isArray(feature.geometry.coordinates) &&
      feature.geometry.coordinates.length >= 2
    ) {
      const [lon, lat] = feature.geometry.coordinates;
      if (pickField(props, FIELD_ALIASES.longitude) === undefined) {
        props.longitude = lon;
      }
      if (pickField(props, FIELD_ALIASES.latitude) === undefined) {
        props.latitude = lat;
      }
    }
    return normalizeShelterRecord(props, resolvedDefaultSource, {
      forceUnverified: osmExport,
    });
  });
}

export function parseKmlContent(xmlText, defaultSource) {
  const parsed = xmlParser.parse(xmlText);
  const placemarks = [];

  const collectPlacemarks = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.Placemark) {
      placemarks.push(...toArray(node.Placemark));
    }
    if (node.Folder) {
      for (const folder of toArray(node.Folder)) {
        collectPlacemarks(folder);
      }
    }
    if (node.Document) {
      for (const doc of toArray(node.Document)) {
        collectPlacemarks(doc);
      }
    }
    if (node.kml) {
      collectPlacemarks(node.kml);
    }
  };
  collectPlacemarks(parsed);

  return placemarks.map((pm) => {
    const props = {};
    if (pm?.name) props.name = pm.name;
    if (pm?.["@_id"]) props.id = pm["@_id"];

    const simpleData = toArray(pm?.ExtendedData?.SchemaData?.SimpleData);
    for (const entry of simpleData) {
      const key = entry?.["@_name"];
      if (key) props[key] = entry?.["#text"] ?? null;
    }
    const dataEntries = toArray(pm?.ExtendedData?.Data);
    for (const entry of dataEntries) {
      const key = entry?.["@_name"];
      if (key) props[key] = entry?.value ?? null;
    }

    const coordStr = toNullableString(pm?.Point?.coordinates);
    if (coordStr) {
      const [lonStr, latStr] = coordStr.split(",").map((s) => s.trim());
      if (pickField(props, FIELD_ALIASES.longitude) === undefined) {
        props.longitude = lonStr;
      }
      if (pickField(props, FIELD_ALIASES.latitude) === undefined) {
        props.latitude = latStr;
      }
    }

    return normalizeShelterRecord(props, defaultSource);
  });
}

async function readCensusDistricts(censusPath) {
  try {
    const raw = await readFile(censusPath, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.districts)) {
      return parsed.districts.filter(
        (d) => typeof d?.name === "string" && d.name.trim() !== ""
      );
    }
  } catch {
    // Census file may be absent or unpopulated during standalone script usage.
  }
  return [];
}

export async function runImport({
  rawDir = DEFAULT_RAW_DIR,
  sheltersOut = DEFAULT_SHELTERS_OUT,
  reportOut = DEFAULT_REPORT_OUT,
  censusPath = DEFAULT_CENSUS_PATH,
  logger = console,
} = {}) {
  let dirEntries;
  try {
    dirEntries = await readdir(rawDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") {
      return {
        status: "missing_raw_files",
        rawDir,
        message:
          `Raw data directory not found: ${rawDir}. Place official shelter exports from APSDMA, APSAC, or NDEM (.csv, .xlsx, .geojson, .json, .kml) there and re-run.`,
      };
    }
    throw err;
  }

  const candidateFiles = dirEntries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  const legacyXls = candidateFiles.filter(
    (name) => path.extname(name).toLowerCase() === ".xls"
  );
  if (legacyXls.length > 0) {
    return {
      status: "unsupported_format",
      files: legacyXls,
      message: `Legacy .xls file(s) detected (${legacyXls.join(", ")}). Please convert to .xlsx or .csv and re-run.`,
    };
  }

  const supportedFiles = candidateFiles.filter((name) =>
    SUPPORTED_EXTENSIONS.includes(path.extname(name).toLowerCase())
  );

  if (supportedFiles.length === 0) {
    return {
      status: "missing_raw_files",
      rawDir,
      message:
        `No official raw shelter export files found in ${rawDir}. ` +
        `Please add official exports from APSDMA, APSAC, or NDEM in one of these formats: ${SUPPORTED_EXTENSIONS.join(", ")}. ` +
        `No shelters were generated and ap_shelters.json was left unchanged.`,
    };
  }

  const allEntries = [];
  const sources = [];

  for (const fileName of supportedFiles.sort()) {
    const filePath = path.join(rawDir, fileName);
    const ext = path.extname(fileName).toLowerCase();
    const defaultSource = fileName;
    let parsedEntries = [];

    if (ext === ".csv") {
      parsedEntries = await readCsvFile(filePath, defaultSource);
    } else if (ext === ".xlsx") {
      parsedEntries = await readXlsxFile(filePath, defaultSource);
    } else if (ext === ".geojson" || ext === ".json") {
      const content = JSON.parse(await readFile(filePath, "utf8"));
      parsedEntries = parseGeoJsonContent(content, defaultSource);
    } else if (ext === ".kml") {
      const content = await readFile(filePath, "utf8");
      parsedEntries = parseKmlContent(content, defaultSource);
    }

    sources.push({ fileName, format: ext.slice(1), rawRecords: parsedEntries.length });
    allEntries.push(...parsedEntries);
    logger.info?.(`[import-shelters] read ${parsedEntries.length} record(s) from ${fileName}`);
  }

  const { accepted, rejected, validationIssues } = validateShelters(allEntries);
  const censusDistricts = await readCensusDistricts(censusPath);
  const derivedDistrictCount = applyDerivedDistricts(accepted, censusDistricts);
  const extraDistricts = censusDistricts.map((d) => d.name);
  const generatedAt = new Date().toISOString();

  if (derivedDistrictCount > 0) {
    logger.info?.(
      `[import-shelters] derived district from coordinates for ${derivedDistrictCount} shelter(s)`
    );
  }

  const geoJson = buildGeoJsonFeatureCollection(accepted, {
    sources,
    rejectedCount: rejected.length,
    generatedAt,
  });
  const coverageReport = buildCoverageReport({
    shelters: accepted,
    rejected,
    validationIssues,
    sources,
    extraDistricts,
    generatedAt,
  });

  await mkdir(path.dirname(sheltersOut), { recursive: true });
  await mkdir(path.dirname(reportOut), { recursive: true });
  await writeFile(sheltersOut, `${JSON.stringify(geoJson, null, 2)}\n`, "utf8");
  await writeFile(reportOut, `${JSON.stringify(coverageReport, null, 2)}\n`, "utf8");

  return {
    status: "ok",
    rawDir,
    sheltersOut,
    reportOut,
    acceptedCount: accepted.length,
    rejectedCount: rejected.length,
    rejected,
    coverageReport,
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  runImport()
    .then((result) => {
      if (result.status !== "ok") {
        console.error(`[import-shelters] ${result.message}`);
        process.exitCode = 1;
        return;
      }
      console.info(
        `[import-shelters] wrote ${result.acceptedCount} shelter feature(s) to ${result.sheltersOut} (${result.rejectedCount} rejected)`
      );
      for (const item of result.rejected) {
        console.info(
          `[import-shelters] rejected ${item.id ?? "(no id)"} "${item.name ?? ""}" — ${item.reason}`
        );
      }
      console.info(
        `[import-shelters] wrote coverage report to ${result.reportOut} (${result.coverageReport.districtsWithZeroData.length} district(s) with zero data, ${result.coverageReport.districtsWithIncompleteData.length} with incomplete data, ${result.coverageReport.districtUnknown.count} district unknown)`
      );
    })
    .catch((err) => {
      console.error("[import-shelters] fatal error:", err);
      process.exitCode = 1;
    });
}
