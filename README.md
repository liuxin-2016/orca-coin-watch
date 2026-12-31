# Coin Watch

Coin Watch is an Orca sidebar panel for tracking crypto spot markets. Requires Orca 1.4.248 or newer. No build or runtime npm packages are required.

- BTC, ETH, SOL, XRP, BNB and DOGE are watched by default. Search by symbol or name across 31 supported coins and save up to 12 favorites.
- Prices are denominated in **USDT**. The rolling 24-hour change and hourly trends come from the Binance public spot market API.
- Refresh manually or let the visible panel update every minute. Cached quotes remain visible during connectivity problems. The timestamp reflects the latest quote returned by the exchange.
- Click a coin's bell to set an at-or-above or at-or-below price. Up to eight one-time rules are stored locally. Matching alerts appear in the **Alerts** tab on the next successful refresh while the panel is visible. Closing or hiding the panel pauses checks. There is no desktop notification or background service.

## Install from GitHub

Open **Settings → Plugins** in Orca and add the plugin from `liuxin-2016/orca-coin-watch`, or run:

```sh
orca plugin install liuxin-2016/orca-coin-watch --json
```

Review Orca's permission prompt, then open **Coin Watch** from the sidebar.

## Run locally

From this directory:

```sh
orca plugin validate . --json
orca plugin dev load . --json
orca plugin open local.coin-watch --panel coin-watch --json
```

Orca asks for consent because the sandboxed UI needs a Node worker to reach the market endpoint. The worker only uses public HTTPS GET requests to `data-api.binance.vision`. There are no Orca capability grants, API keys, analytics, or tracking. Orca stores favorites, alerts and last-seen quotes locally as plugin state.

## Verify

```sh
orca plugin test . --json
orca plugin check . --json
orca plugin dev request . market.read --data '{"symbols":["BTC","ETH"]}' --json
```

The [preview](preview/coin-watch.png) is a local screenshot of the running Orca panel. Quotes shown in it are a snapshot, and data availability depends on local access to the Binance market-data endpoint.

[Binance Spot API reference](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints)
