import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TopBar from "./TopBar.jsx";
import AccountPanel from "./AccountPanel.jsx";

describe("TopBar login icon & AccountPanel", () => {
  it("renders the login button to the right of the notification bell", () => {
    const html = renderToStaticMarkup(createElement(TopBar, {}));
    const bellIdx = html.indexOf('aria-label="IMD alerts"');
    const loginIdx = html.indexOf('aria-label="Login"');

    expect(bellIdx).toBeGreaterThan(-1);
    expect(loginIdx).toBeGreaterThan(bellIdx);
  });

  it("shows user initial or photo after login", () => {
    const initialHtml = renderToStaticMarkup(
      createElement(TopBar, {
        user: { id: "u1", displayName: "Hemanth", username: "hemanth_ap" },
      })
    );
    expect(initialHtml).toContain("ds-dock-avatar-initial");
    expect(initialHtml).toContain(">H<");

    const photoHtml = renderToStaticMarkup(
      createElement(TopBar, {
        user: {
          id: "u1",
          displayName: "Hemanth",
          avatarUrl: "https://example.com/photo.jpg",
        },
      })
    );
    expect(photoHtml).toContain("ds-dock-avatar-img");
    expect(photoHtml).toContain("https://example.com/photo.jpg");
  });

  it("renders Login, Register, Forgot, Reset, and Profile modes in AccountPanel", () => {
    const loginHtml = renderToStaticMarkup(
      createElement(AccountPanel, { mode: "login", configured: true })
    );
    expect(loginHtml).toContain("Maps, shelters, alerts and AI chat work without login");
    expect(loginHtml).not.toContain("Optional —");
    expect(loginHtml).toContain("Email or username");
    expect(loginHtml).toContain("Continue with Google");
    expect(loginHtml).toContain("Register now");
    expect(loginHtml).toContain("Forgot password?");
    expect(loginHtml).toContain("Show password");

    const errorHtml = renderToStaticMarkup(
      createElement(AccountPanel, {
        mode: "login",
        configured: true,
        initialError: "Google sign-in failed: Provider is not enabled",
      })
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("Google sign-in failed: Provider is not enabled");

    const regHtml = renderToStaticMarkup(
      createElement(AccountPanel, { mode: "register", configured: true })
    );
    expect(regHtml).toContain("Username");
    expect(regHtml).toContain("Confirm password");

    const forgotHtml = renderToStaticMarkup(
      createElement(AccountPanel, { mode: "forgot", configured: true })
    );
    expect(forgotHtml).toContain("Send reset link");

    const resetHtml = renderToStaticMarkup(
      createElement(AccountPanel, { mode: "reset", configured: true })
    );
    expect(resetHtml).toContain("Set new password");
    expect(resetHtml).toContain("Save new password");

    const profileHtml = renderToStaticMarkup(
      createElement(AccountPanel, {
        mode: "profile",
        configured: true,
        profile: {
          id: "u1",
          email: "user@example.com",
          username: "hemanth_ap",
          displayName: "Hemanth",
          homeLat: null,
          homeLng: null,
        },
      })
    );
    expect(profileHtml).toContain("Home location");
    expect(profileHtml).toContain("Set as home");
    expect(profileHtml).toContain("Logout");
  });
});
