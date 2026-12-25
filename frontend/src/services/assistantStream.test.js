import { describe, it, expect, vi } from "vitest";
import { streamAssistantMessage } from "./apiClient.js";

function makeNdjsonResponse(chunks, status = 200) {
  const encoder = new TextEncoder();
  let idx = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) =>
        name.toLowerCase() === "content-type"
          ? "application/x-ndjson; charset=utf-8"
          : null,
    },
    body: {
      getReader: () => ({
        read: async () => {
          if (idx >= chunks.length) {
            return { done: true, value: undefined };
          }
          const chunk = encoder.encode(chunks[idx]);
          idx += 1;
          return { done: false, value: chunk };
        },
      }),
    },
  };
}

describe("streamAssistantMessage", () => {
  it("parses chunked NDJSON progress events for success state", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeNdjsonResponse([
        '{"type":"progress","step":{"id":"location","label":"Finding your location...","status":"running","reason":null}}\n',
        '{"type":"progress","step":{"id":"location","label":"Finding your location...","status":"done","reason":null}}\n{"type":"progress","step":{"id":"hazards","label":"Checking hazard zones...","status":"done","reason":null}}\n',
        '{"type":"result","data":{"reply":"Found shelter.","progressSteps":[{"id":"location","label":"Finding your location...","status":"done","reason":null}]}}\n',
      ])
    );

    const seen = [];
    const data = await streamAssistantMessage({
      message: "find shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      onStep: (step) => seen.push(step),
      fetchImpl: fetchMock,
    });

    expect(seen).toHaveLength(3);
    expect(seen[0]).toEqual({
      id: "location",
      label: "Finding your location...",
      status: "running",
      reason: null,
    });
    expect(seen[2].status).toBe("done");
    expect(data.reply).toBe("Found shelter.");
  });

  it("handles warning step and streamed error state cleanly", async () => {
    const warnFetch = vi.fn().mockResolvedValue(
      makeNdjsonResponse([
        '{"type":"progress","step":{"id":"routes","label":"Comparing road routes to shelters...","status":"warning","reason":"All routes cross a RED zone"}}\n',
        '{"type":"result","data":{"reply":"Call 112 now."}}\n',
      ])
    );
    const seen = [];
    const res = await streamAssistantMessage({
      message: "find shelter",
      onStep: (s) => seen.push(s),
      fetchImpl: warnFetch,
    });
    expect(seen[0].status).toBe("warning");
    expect(seen[0].reason).toBe("All routes cross a RED zone");
    expect(res.reply).toContain("112");

    const errFetch = vi.fn().mockResolvedValue(
      makeNdjsonResponse(['{"type":"error","error":"Backend error"}\n'])
    );
    await expect(
      streamAssistantMessage({ message: "find shelter", fetchImpl: errFetch })
    ).rejects.toThrow("Backend error");
  });
});
