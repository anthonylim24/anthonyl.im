import { test, expect } from "bun:test";
import { capturePosthog, posthogKey, posthogSubject } from "./posthogCapture";

test("is off without a key and under bun test", () => {
  expect(posthogKey({})).toBeNull();
  expect(posthogKey({ VITE_POSTHOG_KEY: "phc_x", NODE_ENV: "test" })).toBeNull();
  expect(posthogKey({ VITE_POSTHOG_KEY: " phc_x ", NODE_ENV: "production" })).toBe("phc_x");
});

test("an event is about the browser's visitor and replay session when it sent them", () => {
  const subject = posthogSubject(new Headers({ "x-posthog-distinct-id": "visitor-1", "x-posthog-session-id": "session-1" }));
  expect(subject).toEqual({ distinctId: "visitor-1", properties: { $session_id: "session-1" } });
});

test("a request without them makes no person in PostHog", () => {
  const subject = posthogSubject(new Headers({ "x-posthog-distinct-id": "x".repeat(500) }));
  expect(subject.distinctId).toMatch(/^[0-9a-f-]{36}$/);
  expect(subject.properties).toEqual({ $process_person_profile: false });
});

test("posts one event to the capture API", async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return new Response("{}");
  }) as unknown as typeof globalThis.fetch;
  capturePosthog("$ai_generation", { distinctId: "v", properties: { $session_id: "s" } }, { $ai_model: "m" }, {
    env: { VITE_POSTHOG_KEY: "phc_x", RAILWAY_ENVIRONMENT_NAME: "production" },
    fetch,
  });
  await Bun.sleep(0);
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("https://us.i.posthog.com/i/v0/e/");
  expect(sent[0].body).toMatchObject({
    api_key: "phc_x",
    event: "$ai_generation",
    distinct_id: "v",
    properties: { $session_id: "s", $ai_model: "m", environment: "production" },
  });
});

test("a failed post is dropped", async () => {
  const fetch = (async () => {
    throw new Error("down");
  }) as unknown as typeof globalThis.fetch;
  capturePosthog("e", { distinctId: "v", properties: {} }, {}, { env: { VITE_POSTHOG_KEY: "phc_x" }, fetch });
  await Bun.sleep(0);
});
