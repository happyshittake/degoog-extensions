import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import NinerouterSearch from "../engines/ninerouter-search/index.js";

const endpoint = "https://router.example.test/v1/search";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function configured(overrides = {}) {
  const engine = new NinerouterSearch();
  engine.configure({ baseUrl: "https://router.example.test/v1/", apiKey: "test-key", model: "exa", ...overrides });
  return engine;
}

function stub(handler) {
  globalThis.fetch = handler;
}

const hit = { title: "Jakarta", url: "https://example.org/jakarta", snippet: "A city", published_at: "2026-12-06T12:00:00Z", content: "Article" };

test("posts an authenticated web search and maps 9Router results", async () => {
  const engine = configured({ maxResults: "2" });
  stub(async (url, init) => {
    assert.equal(String(url), endpoint);
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-key");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), { model: "exa", query: "Jakarta", max_results: 2, search_type: "web" });
    return Response.json({ results: [hit, null, { url: "javascript:alert(1)" }, { ...hit }, { url: "https://example.net/" }, { url: "https://example.com/" }] });
  });
  const pages = [];
  assert.deepEqual(await engine.executeSearch("Jakarta", 1, "any", { pagination: (p) => pages.push(p) }), [
    { title: "Jakarta", url: hit.url, snippet: "A city", source: "9Router Search", publishedAt: "2026-12-06", content: "Article" },
    { title: "example.net", url: "https://example.net/", snippet: "", source: "9Router Search" },
  ]);
  assert.deepEqual(pages, [{ total: 1 }]);
});

test("invalid settings clear previous credentials instead of leaving a partially updated engine", async () => {
  const engine = configured();
  engine.configure({ baseUrl: "https://other-router.example.test", apiKey: ["malformed"], model: [], maxResults: [] });
  stub(() => assert.fail("a stale credential must not be sent"));
  assert.deepEqual(await engine.executeSearch("Jakarta"), []);
});

test("offers provider presets in a dropdown and shows the manual field only for Custom", () => {
  const schema = new NinerouterSearch().settingsSchema;
  const dropdown = schema.find((field) => field.key === "providerPreset");
  assert.equal(dropdown?.type, "select");
  assert.deepEqual(dropdown.options, ["exa", "antigravity", "custom"]);
  assert.equal(dropdown.default, "custom");
  assert.equal(dropdown.optionsFrom?.auto, true);
  assert.deepEqual(dropdown.optionsFrom.dependsOn, ["baseUrl"], "the browser does not include the stored key in auto-load form values");
  assert.equal(dropdown.optionsFrom.refreshLabel, "Refresh models / combos");
  assert.deepEqual(schema.find((field) => field.key === "model").visibleWhen, { key: "providerPreset", equals: "custom" });
});

test("selecting a preset routes to it without overwriting the custom model", async () => {
  for (const [providerPreset, expected] of [["antigravity", "antigravity"], ["exa", "exa"], ["custom", "my-search-combo"], [undefined, "my-search-combo"]]) {
    let actual;
    stub(async (_url, init) => {
      actual = JSON.parse(init.body).model;
      return Response.json({ results: [] });
    });
    await configured({ providerPreset, model: "my-search-combo" }).executeSearch("Jakarta");
    assert.equal(actual, expected);
  }
});

test("loads live search targets, keeping combo IDs intact and ignoring non-search entries", async () => {
  const engine = configured();
  stub(async (url, init) => {
    assert.equal(String(url), "https://router.example.test/v1/models/web");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-key");
    assert.equal(init.redirect, "error");
    return Response.json({ data: [
      { kind: "webSearch", owned_by: "brave", id: "brave/search" },
      { kind: "webSearch", owned_by: "combo", id: "my-combo/search" },
      { kind: "webFetch", id: "crawler/fetch" },
    ] });
  });
  const result = await engine.getFieldOptions("providerPreset", { baseUrl: "https://router.example.test/v1", apiKey: "test-key", providerPreset: "old-combo" });
  assert.deepEqual(result.options.map((o) => o.value), ["exa", "antigravity", "old-combo", "brave", "my-combo/search", "custom"]);
  assert.equal(result.value, undefined);
  let sent;
  stub(async (_url, init) => { sent = JSON.parse(init.body).model; return Response.json({ results: [] }); });
  await configured({ providerPreset: "my-combo/search" }).executeSearch("Jakarta");
  assert.equal(sent, "my-combo/search");
});

test("refresh does not send a saved bearer key to a changed origin", async () => {
  const engine = configured();
  let called = false;
  stub(async () => { called = true; return Response.json({ data: [] }); });
  const result = await engine.getFieldOptions("providerPreset", { baseUrl: "https://other.example.test", apiKey: "test-key" });
  assert.equal(called, false, "saved key must not be sent to a different origin");
  assert.match(result.notice, /different 9Router host/);
  assert.deepEqual(result.options.map((o) => o.value), ["exa", "antigravity", "custom"]);
});

test("keeps the dropdown usable when discovery fails without leaking details", async () => {
  stub(async () => new Response("secret upstream detail", { status: 403 }));
  const result = await configured().getFieldOptions("providerPreset", { baseUrl: "https://router.example.test", apiKey: "test-key" });
  assert.match(result.notice, /403/);
  assert.doesNotMatch(result.notice, /secret/);
  assert.deepEqual(result.options.map((o) => o.value), ["exa", "antigravity", "custom"]);
});

test("forwards news mode, locale and supported relative time range", async () => {
  const signal = new AbortController().signal;
  const engine = configured({ baseUrl: "https://router.example.test", maxResults: "500" });
  stub(async (url, init) => {
    assert.equal(String(url), endpoint);
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(init.body), { model: "exa", query: "Jakarta", max_results: 50, search_type: "news", language: "id", country: "ID", time_range: "week" });
    return Response.json({ results: [] });
  });
  assert.deepEqual(await engine.executeSearch("Jakarta", 1, "week", { searchType: "news", lang: "id", region: "id", signal }), []);
});

test("does not call upstream for unconfigured, unsupported or subsequent-page searches", async () => {
  stub(() => assert.fail("unexpected upstream request"));
  assert.deepEqual(await new NinerouterSearch().executeSearch("Jakarta"), []);
  assert.deepEqual(await configured({ baseUrl: "http://router.example.test" }).executeSearch("Jakarta"), []);
  assert.deepEqual(await configured().executeSearch("Jakarta", 2), []);
  assert.deepEqual(await configured().executeSearch("Jakarta", 1, "any", { searchType: "images" }), []);
});

test("reports HTTP errors without disclosing the response or credential", async () => {
  const engine = configured();
  stub(async () => new Response("upstream diagnostics test-key", { status: 429 }));
  await assert.rejects(engine.executeSearch("Jakarta"), /^Error: 9Router search returned HTTP 429$/);
});

test("rejects malformed responses rather than returning a false success", async () => {
  stub(async () => Response.json({ error: "internal diagnostics test-key" }));
  await assert.rejects(configured().executeSearch("Jakarta"), /^Error: Invalid 9Router search response$/);
});
