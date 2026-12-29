import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AlertxAiPanel, {
  AI_MENU_COMMANDS,
  AI_WELCOME_NOTE,
} from "./AlertxAiPanel.jsx";

describe("AlertxAiPanel menu & welcome note", () => {
  it("renders the exact welcome note with no top quick buttons", () => {
    const html = renderToStaticMarkup(createElement(AlertxAiPanel, {}));

    expect(html).toContain(
      "Hi, I&#x27;m AlertX AI. I can help you find a shelter and a road route. Tap Menu or type your town name. In any emergency, call 112."
    );
    expect(AI_WELCOME_NOTE).toBe(
      "Hi, I'm AlertX AI. I can help you find a shelter and a road route. Tap Menu or type your town name. In any emergency, call 112."
    );
    expect(html).not.toContain("ds-ai-quick-row");
    expect(html).not.toContain("ds-ai-quick-btn");
  });

  it("places the Menu button to the left of the text box", () => {
    const html = renderToStaticMarkup(createElement(AlertxAiPanel, {}));
    const menuIdx = html.indexOf("ds-ai-menu-btn");
    const inputIdx = html.indexOf("ds-ai-input");

    expect(menuIdx).toBeGreaterThan(-1);
    expect(inputIdx).toBeGreaterThan(menuIdx);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(">Menu<");
  });

  it("defines all 6 required one-tap commands with fixed command IDs and icons", () => {
    expect(AI_MENU_COMMANDS.map((c) => c.id)).toEqual([
      "find_shelter",
      "another_shelter",
      "show_route",
      "check_hazard",
      "emergency",
      "help",
    ]);
    expect(AI_MENU_COMMANDS.map((c) => c.label)).toEqual([
      "Find nearest shelter",
      "Another shelter",
      "Show route",
      "Check hazard here",
      "Emergency help",
      "What can you do?",
    ]);
    for (const cmd of AI_MENU_COMMANDS) {
      expect(cmd.Icon).toBeTruthy();
    }
    expect(
      AI_MENU_COMMANDS.find((c) => c.label === "Emergency help")?.isEmergency
    ).toBe(true);
  });

  it("hides History for guests and shows History + guest save prompt when authenticated", () => {
    const guestHtml = renderToStaticMarkup(
      createElement(AlertxAiPanel, {
        isAuthenticated: false,
        draft: "long draft text kept intact",
      })
    );

    expect(guestHtml).toContain("<textarea");
    expect(guestHtml).not.toContain("maxlength");
    expect(guestHtml).not.toContain("maxLength");
    expect(guestHtml).toContain("long draft text kept intact");
    expect(guestHtml).not.toContain("Chat history");
    expect(guestHtml).toContain("New chat");
    expect(guestHtml).toContain("Call emergency");
    expect(guestHtml).toContain("Share my location");

    const authHtml = renderToStaticMarkup(
      createElement(AlertxAiPanel, {
        isAuthenticated: true,
        guestSavePrompt: true,
        storageError: "Could not sync chat to your account.",
      })
    );

    expect(authHtml).toContain("Chat history");
    expect(authHtml).toContain("Save your guest chat to your account?");
    expect(authHtml).toContain("Could not sync chat to your account.");
  });

  it("renders tel:112 dialer link when a message includes a dial action", () => {
    const html = renderToStaticMarkup(
      createElement(AlertxAiPanel, {
        messages: [
          {
            id: "a1",
            role: "assistant",
            text: "If there is danger to life, call 112 first.",
            actions: [
              {
                type: "dial",
                number: "112",
                href: "tel:112",
                label: "Open dialer (112)",
              },
            ],
          },
        ],
      })
    );

    expect(html).toContain('href="tel:112"');
    expect(html).toContain("Open dialer (112)");
  });
});
