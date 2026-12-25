# ALERTX

AI-powered, GIS-enabled multi-agent disaster management mobile application for coastal Andhra Pradesh, India (cyclone and flood).

**Objective:** Shift disaster management from reactive response to proactive, data-driven relocation planning.

## Data Integrity Rules

1. **No mock, fake, placeholder, or random data** anywhere in runtime code.
2. Only **three static data files** are maintained in `backend/data/`:
   - `backend/data/ap_shelters.json` (`23` records: `6` real OpenStreetMap + `17` illustrative prototype entries)
   - `backend/data/ap_districts_census.json` (`12` post-2022 coastal district GeoJSON boundaries enriched with 2011 Census PCA metadata)
   - `backend/data/ap_census_2011_pca.json` (full Census of India 2011 Primary Census Abstract for all `13` pre-reorganization districts, `49,386,799` total population)
3. All hazard, weather, and alert telemetry comes strictly from live sources. When a source is down, endpoints and UI report `"unavailable"` / `"data unavailable"` with the last-fetched timestamp.
4. Unknown shelter fields stay `null`; `operationalStatus` defaults to `"unknown"`; `verificationStatus` is `"verified"` **only** when explicitly marked by the source.
5. Never claim a shelter is open or safe without confirmation (`verificationStatus === "verified" && operationalStatus === "open"`).

---

## Architecture & Agent Data Flow

```mermaid
flowchart LR
  subgraph Sources["Live & Static Data Sources"]
    OM["Open-Meteo API<br/>(every 10 min)"]
    CAP["SACHET NDMA CAP XML<br/>(every 15 min)"]
    CEN["ap_districts_census.json<br/>(loaded on boot)"]
    SHL["ap_shelters.json<br/>(official import)"]
  end

  subgraph Backend["Backend (Node.js + Express)"]
    REG["source-registry.js<br/>Cache + Retry/Backoff + Scheduler"]
    WS["weatherService.js<br/>(grid derived from census geometry)"]
    CS["capService.js<br/>(AP-filtered CAP XML parser)"]
    CE["censusService.js<br/>(schema validator)"]

    subgraph Agents["Multi-Agent Orchestrator"]
      HA["HazardAgent<br/>(hazardEngine.js)"]
      VA["VulnerabilityAgent<br/>(vulnerabilityEngine.js)"]
      SCA["ShelterCapacityAgent<br/>(capacityEngine.js)"]
      RA["RelocationAgent<br/>(relocationEngine.js)"]
      AA["AlertAgent<br/>(zone changes + CAP)"]
    end

    FCM["notificationService.js<br/>(FCM + Dedupe + SOS)"]
    API["Express REST API"]
  end

  subgraph Frontend["Frontend (React + Vite + Leaflet + Capacitor Android)"]
    AUTH["AuthPage (JWT)"]
    LOC["LocationPermissionPage<br/>(Capacitor Geolocation / Manual)"]
    MAP["MapPage + shelter_map.js<br/>(Design System + AlertsPanel + SOS)"]
    CACHE["offlineCache.js<br/>(Capacitor Preferences)"]
    ROUTE["route_calculator.js<br/>(ORS / OSRM / Offline Haversine)"]
  end

  CEN --> CE --> WS --> REG
  OM --> WS
  CAP --> CS --> REG

  REG --> HA
  CEN --> VA
  HA --> VA
  HA --> SCA
  SHL --> SCA
  VA --> RA
  SCA --> RA
  RA --> SCA
  HA --> AA
  REG --> AA
  AA --> FCM

  HA --> API
  RA --> API
  AA --> API
  SHL --> MAP
  API --> MAP
  API --> AUTH
  LOC --> MAP
  CACHE --> MAP
  ROUTE --> MAP
```

---

## Setup

### Prerequisites
- Node.js `>= 20` and npm
- For Android APK builds: Android Studio (SDK API 34+, Build Tools) and JDK 17

### Backend
```bash
cd backend
cp .env.example .env
# Set JWT_SECRET in .env before using auth endpoints
npm install
npm run dev
```

### Frontend
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
The Vite dev server proxies `/api` requests to `http://localhost:3000`.

### Scripts
Both `backend/` and `frontend/` support:
- `npm run dev` — start development server / watch mode
- `npm run build` — syntax check (`backend`) or Vite production bundle (`frontend`)
- `npm test` — run unit/integration test suite (`node --test` / `vitest`)
- `npm run lint` — run ESLint checks

Backend also provides:
- `npm run import:shelters` — run the official shelter data-ingestion pipeline

---

## Environment Variables

### Backend (`backend/.env.example`)
| Variable | Purpose | Required |
| --- | --- | --- |
| `PORT` | HTTP port (default `3000`) | No |
| `NODE_ENV` | Runtime environment (`development` / `production`) | No |
| `ALLOWED_ORIGIN` | Allowed CORS origin (empty allows all during local dev) | Recommended in prod |
| `OPEN_METEO_URL` | Optional override for `https://api.open-meteo.com/v1/forecast` | No |
| `CAP_FEED_URL` | Optional override for `https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml` | No |
| `WEATHER_API_BASE_URL` | Reserved optional weather source URL | No |
| `WEATHER_API_KEY` | Reserved optional weather source API key | No |
| `JWT_SECRET` | HS256 signing secret for `/api/auth` (returns `503` if unset) | Yes (for auth) |
| `JWT_EXPIRES_IN` | Token lifetime (default `24h`) | No |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Path to Firebase Admin service account JSON | No (for FCM) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Raw JSON string of Firebase Admin credentials | No (for FCM) |
| `FCM_SOS_TOPIC` | Optional FCM topic notified on `POST /api/alerts/sos` | No |

### Frontend (`frontend/.env.example`)
| Variable | Purpose | Required |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Backend base URL (e.g. `https://alertx-api.example.com`; blank uses relative `/api`) | Yes for Android |
| `VITE_ORS_API_KEY` | Optional OpenRouteService key for polygon-avoiding road routing (falls back to OSRM / offline Haversine) | No |

Never commit `.env`, `google-services.json`, Firebase service account JSONs, or Android keystores.

---

## Data Import Steps

1. **Populate `backend/data/ap_districts_census.json`** using official district population and GeoJSON `Polygon`/`MultiPolygon` boundaries matching:
   ```json
   {
     "metadata": { "source": "Census / Official GIS", "lastUpdated": "YYYY-MM-DD" },
     "districts": [
       {
         "name": "Visakhapatnam",
         "population": null,
         "coastal": true,
         "geometry": { "type": "Polygon", "coordinates": [[[...]]] }
       }
     ]
   }
   ```
   `server.js` validates this schema on boot, and `weatherService.js` derives Open-Meteo query points directly from these polygons.

2. **Place official shelter exports in `backend/data/raw/`** from APSDMA, APSAC, or NDEM in any supported format:
   - `.csv`, `.xlsx`, `.geojson`, `.json`, `.kml` (convert legacy `.xls` to `.xlsx` or `.csv`)

3. **Run the importer:**
   ```bash
   cd backend
   npm run import:shelters
   ```
   The script normalizes every record to:
   `{ id, name, district, mandal, village, latitude, longitude, capacity, facilities[], operationalStatus, dataSource, verificationStatus }`
   - Missing fields stay `null` (`facilities: []`).
   - `operationalStatus` defaults to `"unknown"`.
   - `verificationStatus` is `"verified"` only when explicitly marked by the source, else `"unverified"`.
   - Rejects out-of-bounds coordinates (outside `12.6–19.2 °N`, `76.7–84.8 °E`) and duplicate IDs.
   - Flags near-duplicate coordinates (within `50 m`) and invalid capacities (keeping `capacity: null`).
   - Writes standard GeoJSON `FeatureCollection` to `backend/data/ap_shelters.json` (which Vite also bundles locally into the frontend via `shelter_loader.js`).

4. If `backend/data/raw/` has no supported files, the script stops with exit code `1` and leaves `ap_shelters.json` untouched.

---

## Shelter Coverage Report

Running `npm run import:shelters` generates `backend/data/shelter_coverage_report.json` containing:
- `boundsChecked`: AP latitude/longitude validation box
- `totals`: `acceptedShelters`, `rejectedShelters`, `unassignedDistrictCount`, `districtsTracked`
- `districtsWithZeroData`: districts with `0` records
- `districtsWithIncompleteData`: districts missing `id`, `name`, `district`, coordinates, or `capacity`
- `validationIssues`: `outOfBounds`, `duplicateIds`, `nearDuplicateCoordinates`, `invalidCapacities`, `missingCoordinates`
- `districts[]`: per-district breakdown for all 13 legacy AP districts plus any additional districts from `ap_districts_census.json` or raw exports (`totalRecords`, `completeRecords`, `incompleteRecords`, `verifiedRecords`, `unverifiedRecords`, `missingFieldsBreakdown`, `status`)

**Current status:** `backend/data/shelter_coverage_report.json` is generated from `backend/data/raw/` and `backend/data/ap_shelters.json` currently contains **23** records (`6` real OpenStreetMap ODbL records with `capacity: null` + `17` illustrative NDMA/World Bank/CAG 2013 prototype records). All 23 records carry `verificationStatus: "unverified"` and `operationalStatus: "unknown"`.

---

## Map UI & Citizen Features

- **Hazard layers & boundaries:** Semi-transparent clipped contours (`GREEN` safe hull, `YELLOW`, `ORANGE`, `RED`) rendered strictly inside the live Andhra Pradesh state border.
- **Map shelter filter (map icons only):** Shows shelter pins in `ORANGE`, `RED`, or `UNKNOWN` hazard areas, **or** within **`20 km`** (straight-line Haversine) of the user's location (with a light dashed `"20 km"` circle). Missing/unavailable hazard data renders as a grey **`?`** pin (`Status unknown`) and is never treated as `GREEN`. The Shelters list, search, and AlertX AI always use all 23 shelters.
- **Clustering & pins (`leaflet.markercluster@2.0.0`):** Green circular cluster badges with a house icon and count; tapping zooms in and spiderfies overlapping pins at max zoom. Zoom-scaled green house pins anchor their bottom tip to the exact coordinates; the selected shelter and user location stay unclustered.
- **Anchored info windows:**
  - **`You are here`** (prefers sitting below the green GPS dot + dashed accuracy circle, avoids top bar/buttons/legend, hides only when the pointer leaves the map, reverse-geocoded cached location name, 1 nearest shelter, `Live telemetry` 6-card panel with 5 s auto-close and `People in zone (2011)` from PCA data).
  - **`Located here`** (blue pointer dropped on searched places/districts with live Open-Meteo weather, hazard status, `"Unconfirmed"` for missing fields, and nearest shelter).
  - **`SelectedShelterCard`** (replaces duplicate tooltips, anchors to the shelter pin with `Locate`, `Route`, and Google Maps driving `Directions`; tapping `Locate` or a map pin never draws a route; clicking `Route` closes all windows and shows the route line + persistent top route bar with `✕`; tapping `My location` clears all routes).
- **Expandable Shelters window:** Slide-down rows revealing `Location`, `Distance`, `Beds`, `Capacity`, `Facilities`, `Status` (using `"Unconfirmed"` for missing values), and `Locate` / `Route` / `Directions`.
- **Transparent severity notifications:** Blue transparent for warnings (offline/telemetry/GPS), red transparent for IMD/danger alerts, and plain transparent for normal popups (with close `✕` buttons).

---

## API Reference

| Method & Path | Auth | Description | Key Status Codes |
| --- | --- | --- | --- |
| `GET /api/telemetry/status` | No | Health, `status` (`ok`/`unavailable`), `cacheStatus` (`ok`/`stale`/`failed`), `lastFetchedAt`, and error details for Open-Meteo, IMD CAP Alerts, and AP Census | `200` |
| `GET /api/hazard/zones` | No | Live cyclone & flood evaluations (`RED`/`ORANGE`/`GREEN`/`UNAVAILABLE`) per point plus district & grid-cell GeoJSON `FeatureCollection`s | `200`, `503` (no weather data) |
| `GET /api/relocation/plan?district=&includeOrange=` | No | Full auditable 5-agent output (`hazard`, `vulnerability`, `shelterCapacity`, `relocation`, `alert`) with `reasoningInputs`, greedy nearest-shelter assignments, and unassigned population | `200`, `503` (no weather data) |
| `GET /api/alerts?district=` | No | Deduplicated live `IMD` CAP alerts and `computed` zone-change alerts with `source`, `timestamp`, `severity`, `recommendedAction`, and FCM `pushStatus` | `200`, `503` (both feeds down) |
| `POST /api/alerts/devices` | Bearer JWT | Register Android FCM token (`{ token, district?, latitude?, longitude? }`) | `201`, `400`, `401`, `503` |
| `POST /api/alerts/sos` | No | Record emergency SOS with real finite `{ latitude, longitude, accuracy?, district?, note? }`; optionally pushes to `FCM_SOS_TOPIC` | `201`, `400` |
| `GET /api/shelters` | No | Loaded shelters as a GeoJSON `FeatureCollection` with metadata (`count`, `source`, `lastUpdated`) | `200`, `503` (0 shelters) |
| `GET /api/shelters/regions` | No | Districts and mandals derived strictly from loaded `ap_districts_census.json` and `ap_shelters.json` | `200` |
| `POST /api/assistant/chat` | No (rate-limited) | Rule-based AlertX AI (no LLM / no API key); supports NDJSON progress streaming (`stream: true`) | `200`, `400`, `429` |
| `POST /api/auth/register` | No (rate-limited) | Register user (`{ name, email, password }`), hashes password with `bcrypt`, returns JWT + public user | `201`, `400`, `409`, `429`, `503` |
| `POST /api/auth/login` | No (rate-limited) | Authenticate user (`{ email, password }`), returns JWT + public user | `200`, `400`, `401`, `429`, `503` |
| `GET /api/auth/me` | Bearer JWT | Verify token and return current user profile | `200`, `401`, `503` |

### Hazard Classification Rules
- **Cyclone** (`effectiveGust` km/h, `effectivePressure` hPa): `RED` if `gust >= 95` or `pressure <= 980`; `ORANGE` if `gust >= 65` or `pressure <= 995`; else `GREEN`.
- **Flood** (`effectivePrecip` mm, `elevationM` m): `RED` if `precip >= 25` or (`elev <= 3` and `precip >= 15`); `ORANGE` if `precip >= 12` or (`elev <= 5` and `precip >= 8`); else `GREEN`.
- **Final zone** = worst of the two hazards (`UNAVAILABLE` when required live inputs are missing — never masked as `GREEN`).
- **Vulnerability risk score**: `round(100 * (1.0 * (redPoints / totalPoints) + 0.5 * (orangePoints / totalPoints)), 2)` (range `0–100`, deterministic).

---

## Android Build (Capacitor 7)

See full instructions in [`frontend/ANDROID_BUILD.md`](frontend/ANDROID_BUILD.md). Summary:

```bash
cd frontend
# Configure VITE_API_BASE_URL (and optional VITE_ORS_API_KEY) in .env
npm run build
npx cap sync android

# Debug APK (from frontend/android/)
.\gradlew.bat assembleDebug
# Output: frontend/android/app/build/outputs/apk/debug/app-debug.apk

# Signed release keystore (keep offline, never commit)
keytool -genkey -v -keystore alertx-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias alertx
npx cap open android  # Build -> Generate Signed App Bundle / APK
```

Configured Android permissions (`AndroidManifest.xml`): `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `POST_NOTIFICATIONS`.

---

## Docker & Render Deployment (Backend)

### Dockerfile Example (`backend/Dockerfile`)
```dockerfile
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/telemetry/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
```

### Render Notes
- **Service type:** Web Service (Node or Docker)
- **Root directory:** `backend`
- **Build command:** `npm ci --omit=dev` (or Docker build)
- **Start command:** `node server.js`
- **Health check path:** `/api/telemetry/status`
- **Required env vars on Render:** `NODE_ENV=production`, `JWT_SECRET` (strong random value), `ALLOWED_ORIGIN` (frontend origin / Capacitor origin)
- **Optional env vars:** `FIREBASE_SERVICE_ACCOUNT_JSON`, `FCM_SOS_TOPIC`, `OPEN_METEO_URL`, `CAP_FEED_URL`
- **Operational caveat:** user accounts, FCM device tokens, alert deduplication ledger, and SOS events are currently stored **in memory** and reset on container restart/redeploy. Attach a persistent database (e.g., PostgreSQL / Redis) before multi-instance or production emergency deployments.

---

## AlertX AI

AlertX includes a rule-based decision-support assistant (`POST /api/assistant/chat`) that requires **no LLM and no API key**. It matches the Shelters window size and position (scrolling messages, input fixed at bottom), clears chat history each time it opens, parses user messages (`emergency`, `unsupported_disaster`, `another_shelter`, `find_shelter`, `greeting`, `unrelated`), checks live hazard zones from Open-Meteo, uses all **23** loaded shelters in `ap_shelters.json` (while restricting **emergency** replies strictly to the **6 real OpenStreetMap** shelters), excludes shelters inside `RED` zones, prefers clear shelters over `ORANGE` zones, compares live OSRM road routes (`8 s` timeout), streams live progress steps (`"Finding your location..."`, `"Checking hazard zones..."`, `"Screening shelters against hazard zones..."`, `"Comparing road routes to shelters..."`), formats replies with bold section headings (**Shelter**, **Distance and ETA**, **Warning**, **Next step** — omitting empty sections, keeping **`Call 112 now.`** first in emergencies), and draws the chosen route directly on the map.

## Known Data Gaps

Because ALERTX forbids invented or silently guessed data, the following real-world gaps remain and are surfaced explicitly in the app:

1. **Post-2022 District Population Splits (`backend/data/ap_districts_census.json`):** All `12` coastal district GeoJSON polygons are loaded, and the full `13`-district **2011 Census PCA** dataset (`49,386,799` total) is stored in `backend/data/ap_census_2011_pca.json`. Four districts match directly (`Srikakulam`, `Vizianagaram`, `Prakasam`, `Sri Potti Sriramulu Nellore`). The remaining `8` reorganized post-2022 coastal districts keep `population: null` (with undivided 2011 totals saved in `census2011UndividedPopulation`) so totals are never double-counted; **`People in zone (2011)`** shows `Unavailable` for those districts until official mandal-level splits are imported.
2. **Shelter Inventory (`backend/data/ap_shelters.json`):** Contains **`23`** records total:
   - **`6`** real community-mapped OpenStreetMap (ODbL) shelters (`capacity: null`, `verificationStatus: "unverified"`, `operationalStatus: "unknown"`).
   - **`17`** illustrative prototype records based on published district-level program figures (NDMA/World Bank/CAG 2013) — **not live APSDMA GIS data**. Emergency AlertX AI replies exclude these 17 records and use only the 6 OpenStreetMap shelters.
   - `beds`, `mandal`, `village`, and `facilities` are currently missing across all 23 records and display as **`"Unconfirmed"`**; `capacity` is `null` for the 6 OSM shelters.
3. **Optional External Credentials:**
   - `JWT_SECRET` must be set locally for `/api/auth` and `POST /api/alerts/devices`.
   - Firebase Admin credentials (`FIREBASE_SERVICE_ACCOUNT_PATH` / `FIREBASE_SERVICE_ACCOUNT_JSON`) and `frontend/android/app/google-services.json` are not included; FCM push status reports `"unavailable"` until configured.
   - `VITE_ORS_API_KEY` is optional; without it, online routing uses public OSRM and offline routing uses Haversine straight-line fallback (`"not a road route"`).
4. **Persistence & On-Device Checks:** User/device/SOS stores are in-memory, and native Android APK compilation + physical-device testing require a local Android Studio / SDK environment.
