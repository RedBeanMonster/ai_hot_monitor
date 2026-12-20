import assert from "node:assert/strict";
import test from "node:test";
import { fetchFromTwitter } from "../src/lib/fetchers.ts";

function mockSearch(t, origin, token, response) {
  for (const [name, value] of Object.entries({
    TWITTERAPI_IO_TOKEN: "legacy",
    X_SEARCH_ORIGIN: origin,
    X_SEARCH_TOKEN: token,
  })) {
    const saved = process.env[name];
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
    process.env[name] = value;
  }
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  return t.mock.method(globalThis, "fetch", async () => response);
}

test("uses only the selected key and reads one page per keyword", async (t) => {
  const id = "1999999999999999999";
  const request = mockSearch(t, "https://read.example/", "new", Response.json({
    tweets: [{ id, text: "hello", likeCount: 3, retweetCount: 4 }],
    has_next_page: true,
    next_cursor: "second",
  }));
  const items = await fetchFromTwitter("AI & 开源");
  assert.equal(request.mock.callCount(), 1);
  const [input, init] = request.mock.calls[0].arguments;
  const url = new URL(input);
  assert.equal(url.origin + url.pathname, "https://read.example/twitter/tweet/advanced_search");
  assert.equal(url.searchParams.get("query"), "AI & 开源");
  assert.equal(url.searchParams.get("queryType"), "Latest");
  assert.equal(new Headers(init.headers).get("X-API-Key"), "new");
  assert.equal(init.redirect, "error");
  assert.equal(init.next.revalidate, 300);
  assert.equal(items[0].sourceUrl, "https://twitter.com/x/status/" + id);
  assert.equal(items[0].heat, 7);
});

test("skips rows without a URL or ID instead of saving status/undefined", async (t) => {
  mockSearch(t, "https://read.example", "new", Response.json({
    tweets: [{ text: "missing" }, { url: "https://x.com/alice/status/42" }],
  }));
  const items = await fetchFromTwitter("AI");
  assert.deepEqual(items.map((item) => item.sourceUrl), ["https://x.com/alice/status/42"]);
});

test("never borrows the old key for incomplete or insecure settings", async (t) => {
  const request = mockSearch(t, "", "", Response.json({ tweets: [] }));
  for (const [origin, key] of [
    ["https://read.example", ""], ["", "new"], ["http://read.example", "new"],
    ["https://u@read.example", "new"], ["https://read.example/path", "new"],
  ]) {
    process.env.X_SEARCH_ORIGIN = origin;
    process.env.X_SEARCH_TOKEN = key;
    assert.deepEqual(await fetchFromTwitter("AI"), []);
  }
  assert.equal(request.mock.callCount(), 0);
});

test("retired origin fails locally without retrying or switching providers", async (t) => {
  const request = mockSearch(t, "", "", new Response(null, { status: 410 }));
  assert.deepEqual(await fetchFromTwitter("AI"), []);
  assert.equal(request.mock.callCount(), 1);
  const [input, init] = request.mock.calls[0].arguments;
  assert.equal(new URL(input).origin, "https://api.twitterapi.io");
  assert.equal(new Headers(init.headers).get("X-API-Key"), "legacy");
});
