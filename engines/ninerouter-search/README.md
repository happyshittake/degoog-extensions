# 9Router Search

Use a [9Router](https://github.com/decolua/9router) instance as a Degoog engine for web and news searches.

1. In 9Router, create a dedicated API key and restrict it to a search provider (e.g. `exa`) or a web-search combo. Verify that the selected provider or combo is configured in 9Router.
2. In Degoog, install **9Router Search** from the Store and open its settings. Set **9Router URL** (HTTPS) and **9Router API key**. In **Search model or combo**, select **Exa**, **Antigravity**, or **Custom**. Use **Custom** to enter a different provider slug or combo name; the selected target must be allowed by your 9Router API key.
3. The dropdown loads search providers and combos from the server-side `GET /v1/models/web` when the settings open. Click **Refresh models / combos** to fetch again without saving. The list reflects what 9Router advertises for the configured key; **Exa**, **Antigravity**, and **Custom** stay available if discovery is incomplete or down.
4. Leave it out of the default engine list if you want to avoid spending search credits on every query. Use `!9router your query` or select the engine explicitly. Switch to the News tab for news mode if the upstream provider supports it.

The extension calls `POST /v1/search` from the Degoog server, with no browser-side key. Locale and relative time filters are forwarded where the selected provider supports them. Results are first-page only; subsequent pages are not fetched because pagination is provider-specific.
