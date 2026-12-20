import { useEffect, useRef } from "react";
import "../styles/welcome.css";

function createRainParticle(width, height, initial = false) {
  const depth = Math.random(); // 0 = distant mist drop, 1 = close streak
  const speed = 460 + depth * 640;
  const length = 10 + depth * 22;
  return {
    x: Math.random() * (width + 140) - 70,
    y: initial ? Math.random() * height : -length - Math.random() * height * 0.25,
    speed,
    length,
    drift: -0.16 - depth * 0.1,
    alpha: 0.06 + depth * 0.18,
    width: 0.5 + depth * 0.65,
  };
}

export default function WelcomePage({
  onGetStarted,
  loading = false,
  backgroundImageUrl = "/flood-bg.jpg",
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return undefined;

    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let width = 0;
    let height = 0;
    let drops = [];
    let rafId = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(180, Math.max(70, Math.round((width * height) / 2600)));
      drops = Array.from({ length: targetCount }, () =>
        createRainParticle(width, height, true)
      );
    };

    resize();

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);

    const frame = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = "round";

      for (let i = 0; i < drops.length; i += 1) {
        const drop = drops[i];
        drop.x += drop.drift * drop.speed * dt;
        drop.y += drop.speed * dt;

        if (drop.y > height + drop.length || drop.x < -80) {
          drops[i] = createRainParticle(width, height, false);
          continue;
        }

        const dx = drop.drift * drop.length;
        ctx.strokeStyle = `rgba(228, 221, 204, ${drop.alpha})`;
        ctx.lineWidth = drop.width;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x + dx, drop.y + drop.length);
        ctx.stroke();
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, []);

  return (
    <main className="welcome-screen" aria-labelledby="welcome-title">
      <div
        className="welcome-bg-media"
        style={{ backgroundImage: `url("${backgroundImageUrl}")` }}
        aria-hidden="true"
      />
      <div className="welcome-overlay" aria-hidden="true" />
      <div className="welcome-atmosphere" aria-hidden="true" />
      <div className="welcome-cloud-glow" aria-hidden="true" />
      <canvas ref={canvasRef} className="welcome-rain-canvas" aria-hidden="true" />

      <div className="welcome-content">
        <h1 id="welcome-title" className="welcome-title">
          ALERTX
        </h1>
        <p className="welcome-subtitle">
          AI-Powered Disaster Management &amp; Emergency Response System
        </p>
        <div className="welcome-rule" aria-hidden="true" />
        <p className="welcome-tagline">
          &ldquo;Detect  Respond  Save  &rdquo;
        </p>
        <p className="welcome-description">
          An intelligent emergency response platform designed to monitor
          disasters, identify risks and coordinate faster rescue operations.
        </p>

        <div className="welcome-cta-shell">
          <button
            type="button"
            className="welcome-cta-btn"
            onClick={onGetStarted}
            disabled={loading}
          >
            {loading ? "GETTING LOCATION..." : "GET STARTED"}
          </button>
        </div>
      </div>
    </main>
  );
}
