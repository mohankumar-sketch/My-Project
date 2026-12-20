import { describe, it, expect, vi, beforeEach } from "vitest";

const store = new Map();
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    set: vi.fn(async ({ key, value }) => {
      store.set(key, value);
    }),
    get: vi.fn(async ({ key }) => ({
      value: store.get(key) ?? null,
    })),
  },
}));

import {
  cacheSheltersSnapshot,
  loadCachedShelters,
  cacheHazardSnapshot,
  loadCachedHazard,
  cacheAlertsSnapshot,
  loadCachedAlerts,
} from "./offlineCache.js";

describe("offlineCache", () => {
  beforeEach(() => store.clear());

  it("caches and retrieves shelters snapshot with fetch timestamp", async () => {
    const bundle = {
      metadata: { generatedAt: "2026-12-20T09:00:00.000Z" },
      shelters: [{ id: "S-1", name: "Hall 1" }],
    };
    await cacheSheltersSnapshot(bundle);
    const cached = await loadCachedShelters();
    expect(cached.fetchedAt).toBe("2026-12-20T09:00:00.000Z");
    expect(cached.data.shelters.length).toBe(1);
  });

  it("caches and retrieves last-known hazard and alerts data with timestamps", async () => {
    await cacheHazardSnapshot(
      { status: "ok", pointCount: 2, points: [] },
      "2026-12-20T09:10:00.000Z"
    );
    const haz = await loadCachedHazard();
    expect(haz.fetchedAt).toBe("2026-12-20T09:10:00.000Z");
    expect(haz.data.pointCount).toBe(2);

    await cacheAlertsSnapshot({
      status: "ok",
      lastFetchedAt: { weather: "2026-12-20T09:10:00.000Z", capAlerts: null },
      alerts: [],
    });
    const alerts = await loadCachedAlerts();
    expect(alerts.fetchedAt.weather).toBe("2026-12-20T09:10:00.000Z");
  });

  it("returns null when no cached entry exists", async () => {
    expect(await loadCachedHazard()).toBeNull();
    expect(await loadCachedShelters()).toBeNull();
    expect(await loadCachedAlerts()).toBeNull();
  });
});
