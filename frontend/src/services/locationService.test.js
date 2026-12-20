import { describe, it, expect, vi, afterEach } from "vitest";

const {
  mockRequestPermissions,
  mockGetCurrentPosition,
  mockWatchPosition,
  mockClearWatch,
} = vi.hoisted(() => ({
  mockRequestPermissions: vi.fn(),
  mockGetCurrentPosition: vi.fn(),
  mockWatchPosition: vi.fn(),
  mockClearWatch: vi.fn(async () => {}),
}));

vi.mock("@capacitor/geolocation", () => ({
  Geolocation: {
    requestPermissions: mockRequestPermissions,
    getCurrentPosition: mockGetCurrentPosition,
    watchPosition: mockWatchPosition,
    clearWatch: mockClearWatch,
  },
}));

import { Capacitor } from "@capacitor/core";
import {
  requestUserLocation,
  watchUserLocation,
  formatCardinalCoords,
} from "./locationService.js";

describe("locationService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockRequestPermissions.mockReset();
    mockGetCurrentPosition.mockReset();
    mockWatchPosition.mockReset();
    mockClearWatch.mockReset();
  });

  it("formats cardinal coordinates accurately", () => {
    expect(formatCardinalCoords(17.71335, 83.16923)).toBe("17.71335°N, 83.16923°E");
    expect(formatCardinalCoords(null, 83.1)).toBe("Coordinates unavailable");
  });

  it("returns coordinates on web geolocation grant", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const getCurrentPosition = vi.fn((success) =>
      success({ coords: { latitude: 17.6868, longitude: 83.2185, accuracy: 20 }, timestamp: 123 })
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

    const res = await requestUserLocation();
    expect(res.ok).toBe(true);
    expect(res.position.latitude).toBe(17.6868);
    expect(res.position.longitude).toBe(83.2185);
    expect(res.position.accuracy).toBe(20);
  });

  it("classifies permission denial cleanly", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const getCurrentPosition = vi.fn((_s, error) =>
      error({ code: 1, message: "User denied Geolocation" })
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

    const res = await requestUserLocation();
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("PERMISSION_DENIED");
  });

  it("classifies timeouts cleanly", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const getCurrentPosition = vi.fn((_s, error) =>
      error({ code: 3, message: "Timeout expired" })
    );
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

    const res = await requestUserLocation();
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("TIMEOUT");
  });

  it("watches continuous live GPS updates on web and clears watch on cleanup", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    let capturedSuccess = null;
    const watchPosition = vi.fn((success) => {
      capturedSuccess = success;
      return 42;
    });
    const clearWatch = vi.fn();
    vi.stubGlobal("navigator", { geolocation: { watchPosition, clearWatch } });

    const updates = [];
    const stop = watchUserLocation({
      onUpdate: (coords) => updates.push(coords),
    });

    capturedSuccess({ coords: { latitude: 17.7, longitude: 83.1, accuracy: 10 }, timestamp: 1 });
    capturedSuccess({ coords: { latitude: 17.71, longitude: 83.12, accuracy: 8 }, timestamp: 2 });

    expect(updates.length).toBe(2);
    expect(updates[1].latitude).toBe(17.71);
    stop();
    expect(clearWatch).toHaveBeenCalledWith(42);
  });

  it("uses Capacitor Geolocation on native Android platform", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    mockRequestPermissions.mockResolvedValue({
      location: "granted",
      coarseLocation: "granted",
    });
    mockGetCurrentPosition.mockResolvedValue({
      coords: { latitude: 16.5, longitude: 80.6, accuracy: 15 },
      timestamp: 456,
    });

    const res = await requestUserLocation();
    expect(res.ok).toBe(true);
    expect(res.position.latitude).toBe(16.5);
    expect(res.position.longitude).toBe(80.6);
  });

  it("watches continuous updates via Capacitor Geolocation on Android", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    let nativeCb = null;
    mockWatchPosition.mockImplementation(async (_opts, cb) => {
      nativeCb = cb;
      return "watch-abc";
    });

    const updates = [];
    const stop = watchUserLocation({
      onUpdate: (coords) => updates.push(coords),
    });
    await Promise.resolve();
    nativeCb({ coords: { latitude: 17.71335, longitude: 83.16923, accuracy: 12 }, timestamp: 99 }, null);
    expect(updates.length).toBe(1);
    expect(updates[0].latitude).toBe(17.71335);

    stop();
    expect(mockClearWatch).toHaveBeenCalledWith({ id: "watch-abc" });
  });
});
