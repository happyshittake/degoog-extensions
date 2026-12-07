export const type = ["web", "news"];
export const description = "Search through a 9Router /v1/search endpoint.";
export const site = "https://github.com/decolua/9router";

const TIME_RANGES = new Set(["hour", "day", "week", "month", "year"]);
const DEFAULT_MAX_RESULTS = 10;
const PROVIDER_PRESETS = ["exa", "antigravity"];
const text = (value) => typeof value === "string" ? value.trim() : "";

function searchEndpoint(baseUrl) {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/v1/search") ? path : `${path.endsWith("/v1") ? path : `${path}/v1`}/search`;
    return url;
  } catch {
    return null;
  }
}

export default class NinerouterSearch {
  name = "9Router Search";
  bangShortcut = "9router";
  isClientExposed = false;
  settingsSchema = [
    { key: "baseUrl", label: "9Router URL", type: "text", required: true, placeholder: "https://router.example.com" },
    { key: "apiKey", label: "9Router API key", type: "password", secret: true, required: true, description: "Use a 9Router key restricted to the selected search model or combo." },
    {
      key: "providerPreset",
      label: "Search model or combo",
      type: "select",
      options: [...PROVIDER_PRESETS, "custom"],
      optionLabels: ["Exa", "Antigravity", "Custom"],
      default: "custom",
      optionsFrom: {
        // Saved keys are omitted from browser form values and merged server-side.
        dependsOn: ["baseUrl"],
        auto: true,
        refreshLabel: "Refresh models / combos",
      },
    },
    {
      key: "model",
      label: "Custom provider slug or combo name",
      type: "text",
      default: "exa",
      visibleWhen: { key: "providerPreset", equals: "custom" },
      description: "Enter a search provider slug or combo name that your 9Router API key is allowed to use.",
    },
    { key: "maxResults", label: "Max results", type: "number", default: String(DEFAULT_MAX_RESULTS), description: "First page only. The selected provider may enforce a lower limit." },
  ];

  configure(settings) {
    const preset = text(settings.providerPreset);
    const maxResults = text(settings.maxResults);
    const count = maxResults ? Number(maxResults) : DEFAULT_MAX_RESULTS;
    this.config = {
      endpoint: searchEndpoint(text(settings.baseUrl)),
      apiKey: text(settings.apiKey),
      model: preset && preset !== "custom" ? preset : text(settings.model) || "exa",
      maxResults: Number.isFinite(count) ? Math.min(50, Math.max(1, Math.trunc(count))) : DEFAULT_MAX_RESULTS,
    };
  }

  async getFieldOptions(key, settings, signal) {
    if (key !== "providerPreset") return { options: [] };
    // 9Router can omit chat-backed search providers (e.g. Antigravity).
    const entries = new Map([["exa", "Exa"], ["antigravity", "Antigravity"]]);
    const selected = text(settings.providerPreset);
    if (selected && selected !== "custom" && !entries.has(selected)) entries.set(selected, selected);
    const choices = (notice) => ({
      options: [...entries, ["custom", "Custom"]].map(([value, label]) => ({ value, label })),
      ...(notice ? { notice } : {}),
    });

    const endpoint = searchEndpoint(text(settings.baseUrl));
    const apiKey = text(settings.apiKey);
    if (!endpoint || !apiKey || apiKey === "__SET__") return choices("Enter a valid HTTPS 9Router URL and API key to load live options.");
    // Degoog merges the saved secret into the form values, even for an unsaved URL.
    if (this.config?.apiKey === apiKey && this.config.endpoint?.origin !== endpoint.origin) {
      return choices("Enter a new API key before loading options from a different 9Router host.");
    }
    endpoint.pathname = endpoint.pathname.replace(/\/search$/, "/models/web");
    try {
      const timeout = AbortSignal.timeout(8000);
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) return choices(`9Router returned HTTP ${response.status}; showing fallback options.`);
      const { data } = await response.json();
      if (!Array.isArray(data)) return choices("Invalid 9Router model list; showing fallback options.");
      let found = false;
      for (const item of data) {
        if (item?.kind !== "webSearch") continue;
        const id = text(item.id);
        const combo = item.owned_by === "combo";
        const value = combo ? id : id.replace(/\/search$/, "");
        if (!value || value === "custom") continue;
        found = true;
        if (!entries.has(value)) entries.set(value, combo ? `${value} (combo)` : value);
        if (entries.size >= 96) break;
      }
      return choices(found ? undefined : "No search targets listed for this API key; showing fallback options.");
    } catch {
      return choices("Could not load the 9Router model list; showing fallback options.");
    }
  }

  async executeSearch(query, page = 1, timeFilter, context) {
    const searchType = context?.searchType || "web";
    const { endpoint, apiKey, model, maxResults } = this.config ?? {};
    if (!endpoint || !apiKey || !type.includes(searchType)) return [];
    context?.pagination?.({ total: 1 });
    if (page !== 1) return [];
    const body = { model, query, max_results: maxResults, search_type: searchType };
    if (context?.lang) body.language = context.lang;
    if (context?.region && /^[a-z]{2}$/i.test(context.region)) body.country = context.region.toUpperCase();
    if (TIME_RANGES.has(timeFilter)) body.time_range = timeFilter;

    // Use native HTTPS so the bearer token stays off Degoog's engine proxies and redirects.
    const timeout = AbortSignal.timeout(12_000);
    const signal = context?.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        redirect: "error",
        signal,
      });
    } catch {
      if (signal.aborted) throw signal.reason;
      throw new Error("Could not reach the 9Router search endpoint");
    }
    if (!response.ok) {
      const message = `9Router search returned HTTP ${response.status}`;
      if (context?.engineError) throw context.engineError("error", message, { httpStatus: response.status });
      throw new Error(message);
    }
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.results)) throw new Error("Invalid 9Router search response");

    const results = [];
    const seen = new Set();
    for (const hit of data.results) {
      if (typeof hit?.url !== "string") continue;
      let url;
      try { url = new URL(hit.url); } catch { continue; }
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || seen.has(url.href)) continue;
      seen.add(url.href);
      const publishedAt = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(text(hit.published_at))?.[1];
      results.push({
        title: text(hit.title) || url.hostname,
        url: url.href,
        snippet: typeof hit.snippet === "string" ? hit.snippet : "",
        source: this.name,
        ...(publishedAt && { publishedAt }),
        ...(typeof hit.content === "string" && { content: hit.content }),
      });
      if (results.length >= maxResults) break;
    }
    return results;
  }
}
