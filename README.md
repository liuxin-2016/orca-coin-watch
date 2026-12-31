# Coin Watch

Coin Watch is an Orca sidebar panel for tracking crypto spot markets. Requires Orca 1.4.248 or newer. No build or runtime npm packages are required.

- BTC, ETH, SOL, XRP, BNB and DOGE are watched by default. Search by symbol or name across 31 supported coins and save up to 12 favorites. Drag a row's grip up or down to save a new order, or focus the grip and use the arrow keys.
- Prices are denominated in **USDT**. The rolling 24-hour change and hourly trends come from the Binance public spot market API. Open a row's chart to see the coin name, price, 24-hour move, and a larger chart. The same control works with Enter or Space. Escape closes the card.
- Refresh manually or let the visible panel update every minute. Cached quotes remain visible during connectivity problems. The timestamp reflects the latest quote returned by the exchange.
- Click a coin's bell to set an at-or-above or at-or-below price. Up to eight one-time rules are stored locally. Matching alerts appear in the **Alerts** tab on the next successful refresh while the panel is visible. Closing or hiding the panel pauses checks. There is no desktop notification or background service.

## Install from GitHub

Open **Settings → Plugins** in Orca and add the plugin from `liuxin-2016/orca-coin-watch`, or run:

```sh
orca plugin install liuxin-2016/orca-coin-watch --json
```

Review Orca's permission prompt, then open **Coin Watch** from the sidebar.

When upgrading from 0.1.x in Orca, approve the plugin's own storage permission. Coin Watch copies existing favorites, alerts, and cached quotes on first open. The old panel state remains available if you roll back.

## Run locally

From this directory:

```sh
orca plugin validate . --json
orca plugin dev load . --json
orca plugin open liuxin-2016.coin-watch --panel coin-watch --json
```

Orca asks for consent to run the market worker and store favorites, alerts and cached quotes in Coin Watch's own storage. The worker uses public HTTPS GET requests to `data-api.binance.vision`.

### Migrating an existing local development copy

Keep the same plugin and panel IDs. Before opening the HTML panel for the first time, temporarily set its manifest entry to `src/panel-migration.tsx` with `"ui": "components"` and reload the development folder. Open Coin Watch and wait for the copy confirmation, then restore `src/panel.html` with `"ui": "html"` and reload. The migration copies the old atom values into the plugin's own storage and preserves the original atoms for rollback. To reopen the original state, point the development manifest at `src/panel.tsx` with `"ui": "components"`.

## Verify

```sh
orca plugin test . --json
orca plugin check . --json
orca plugin dev request . market.read --data '{"symbols":["BTC","ETH"]}' --json
```

The [watchlist](assets/watchlist.webp) and [coin details](assets/coin-detail.webp) previews use sample data. Live quotes depend on local access to the Binance market-data endpoint.

[Binance Spot API reference](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints)
