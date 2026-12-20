import { describe, it, expect, vi, afterEach } from "vitest";

const { mockRequestPermissions, mockGetCurrentPosition } = vi.hoisted(() => ({
  mockRequestPermissions: vi.fn(),
  mockGetCurrentPosition: vi.fn(),
}));

vi.mock("@capacitor/geolocation", () => ({
  Geolocation: {
    requestPermissions: mockRequestPermissions,
    getCurrentPosition: mockGetCurrentPosition,
  },
}));

import { Capacitor } from "@capacitor/core";
import { requestUserLocation } from "./locationService.js";

describe("locationService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockRequestPermissions.mockReset();
    mockGetCurrentPosition.mockReset();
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
    expect(res.message).toMatch(/reduced functionality/i);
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

  it("handles native permission denial without throwing", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    mockRequestPermissions.mockResolvedValue({
      location: "denied",
      coarseLocation: "denied",
    });

    const res = await requestUserLocation();
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("PERMISSION_DENIED");
  });
});
