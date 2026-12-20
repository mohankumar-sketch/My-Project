import { useEffect, useState } from "react";
import { fetchRegions } from "../services/apiClient.js";
import { requestUserLocation } from "../services/locationService.js";

export default function LocationPermissionPage({
  onLocationGranted,
  onManualSelected,
}) {
  const [requesting, setRequesting] = useState(false);
  const [locationError, setLocationError] = useState(null);
  const [showManual, setShowManual] = useState(false);

  const [regions, setRegions] = useState({
    status: "loading",
    districts: [],
    mandalsByDistrict: {},
  });
  const [selectedDistrict, setSelectedDistrict] = useState("");
  const [selectedMandal, setSelectedMandal] = useState("");
  const [manualError, setManualError] = useState(null);

  useEffect(() => {
    let active = true;
    fetchRegions()
      .then((data) => {
        if (!active) return;
        setRegions({
          status: data?.status || "unavailable",
          districts: Array.isArray(data?.districts) ? data.districts : [],
          mandalsByDistrict: data?.mandalsByDistrict || {},
        });
      })
      .catch(() => {
        if (!active) return;
        setRegions({
          status: "unavailable",
          districts: [],
          mandalsByDistrict: {},
        });
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAllowLocation() {
    setRequesting(true);
    setLocationError(null);
    const result = await requestUserLocation();
    setRequesting(false);

    if (result.ok && result.position) {
      onLocationGranted(result.position);
      return;
    }

    setLocationError({
      code: result.errorCode,
      message: result.message,
    });
    if (
      result.errorCode === "PERMISSION_DENIED" ||
      result.errorCode === "UNSUPPORTED"
    ) {
      setShowManual(true);
    }
  }

  function handleManualSubmit(event) {
    event.preventDefault();
    const district = selectedDistrict.trim();
    const mandal = selectedMandal.trim();

    if (!district) {
      setManualError("Please select or enter a district to continue.");
      return;
    }
    setManualError(null);
    onManualSelected({
      district,
      mandal: mandal || null,
    });
  }

  const availableMandals =
    selectedDistrict && Array.isArray(regions.mandalsByDistrict[selectedDistrict])
      ? regions.mandalsByDistrict[selectedDistrict]
      : [];

  return (
    <main className="screen-centered">
      <header className="brand-header">
        <h1 className="brand-title">ALERTX</h1>
        <p className="brand-subtitle">
          Coastal Andhra Pradesh Cyclone &amp; Flood Planning
        </p>
      </header>

      <section className="card" aria-labelledby="loc-heading">
        <h2 id="loc-heading" className="card-title">
          Location access needed
        </h2>
        <p className="card-copy">
          ALERTX uses your device location strictly to support disaster safety
          and relocation planning:
        </p>
        <ul className="reason-list">
          <li>Check whether your position is inside a live Red or Orange zone</li>
          <li>Calculate accurate distance to eligible safe shelters</li>
          <li>Center the map on your area during cyclones or flooding</li>
        </ul>

        {locationError && (
          <div className="alert-box alert-warning" role="alert">
            <strong>
              {locationError.code === "TIMEOUT"
                ? "Location timed out: "
                : locationError.code === "PERMISSION_DENIED"
                  ? "Reduced functionality: "
                  : "Location unavailable: "}
            </strong>
            {locationError.message}
          </div>
        )}

        <div className="btn-stack">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleAllowLocation}
            disabled={requesting}
          >
            {requesting
              ? "Getting your location..."
              : locationError
                ? "Retry Location Access"
                : "Allow Location Access"}
          </button>

          {!showManual && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowManual(true)}
              disabled={requesting}
            >
              Select District Manually
            </button>
          )}
        </div>

        {showManual && (
          <>
            <hr className="divider" />
            <div className="alert-box alert-warning" role="note">
              <strong>Reduced functionality without GPS:</strong> Exact hazard
              zone detection at your street location and live distance ranking
              to nearby shelters will not be available.
            </div>

            {manualError && (
              <div className="alert-box alert-error" role="alert">
                {manualError}
              </div>
            )}

            <form onSubmit={handleManualSubmit} noValidate>
              <div className="field">
                <label htmlFor="manual-district">District</label>
                {regions.districts.length > 0 ? (
                  <select
                    id="manual-district"
                    value={selectedDistrict}
                    onChange={(e) => {
                      setSelectedDistrict(e.target.value);
                      setSelectedMandal("");
                    }}
                    required
                  >
                    <option value="">Choose a district</option>
                    {regions.districts.map((dist) => (
                      <option key={dist} value={dist}>
                        {dist}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="manual-district"
                    type="text"
                    placeholder="Enter district name"
                    value={selectedDistrict}
                    onChange={(e) => setSelectedDistrict(e.target.value)}
                    required
                  />
                )}
              </div>

              {regions.status === "unavailable" && (
                <p className="hint-text">
                  Official district/mandal lists are currently data unavailable
                  on the server; enter your district and mandal manually.
                </p>
              )}

              <div className="field">
                <label htmlFor="manual-mandal">Mandal (optional)</label>
                {availableMandals.length > 0 ? (
                  <select
                    id="manual-mandal"
                    value={selectedMandal}
                    onChange={(e) => setSelectedMandal(e.target.value)}
                  >
                    <option value="">Choose a mandal</option>
                    {availableMandals.map((mandal) => (
                      <option key={mandal} value={mandal}>
                        {mandal}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="manual-mandal"
                    type="text"
                    placeholder="Enter mandal name"
                    value={selectedMandal}
                    onChange={(e) => setSelectedMandal(e.target.value)}
                  />
                )}
              </div>

              <button type="submit" className="btn btn-primary">
                Continue to Map
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
