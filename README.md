# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Hengki-88/Token-Launch-Radar2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Hengki-88/Token-Launch-Radar2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built for make.fun's "Build the best token launch radar" bounty ($1,325 USDC).
It reads the sealed DefiLlama snapshot, ranks 200 pre-token protocols (the full 40-protocol watchlist
plus 160 early rows below the $50M floor) by implied launch value, and renders a static dashboard
with a board, a per-protocol detail view, filters, and a farm plan for every row.

## Model (radar-2-peer)

Implied value is derived only from the snapshot itself:

- **Peer multiple**: median market-cap/TVL of live-token protocols in the same category inside the
  snapshot, shrunk toward the global median by sample size (`n/(n+20)`) and clamped to 0.03–0.8x,
  so a single outlier peer cannot set a price.
- **Scenario range**: the category's p25–p75 peer multiples give low/high implied values.
- **Growth & maturity**: 7-day TVL change (clamped) and age since first listing adjust the base.
- **Confidence**: peer sample size, TVL scale, and age, scored 0–100 per row.

`implied = round(tvl_usd × peer_multiple × growth_multiplier × maturity_multiplier)`

This is an estimate, not a price and not financial advice. A protocol "records no token" in the
snapshot; that is not proof it has none.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22.18+ (TypeScript runs as-is). Writes `out/board.json`, `out/data.js`, `out/dashboard/`,
`out/screenshots/` and `out/dossier.json` (via the vendored `vendor/makefun-board.ts`).
Open `out/dashboard/index.html` in a browser; it renders with no network.

## Layout

- `main.ts` — entry program (Node standard library only)
- `lib/model.ts` — peer-multiple model, board builder, farm plans
- `dashboard/` — static page (no framework, no network)
- `vendor/makefun-board.ts` — make.fun dossier library from the kit, unmodified
- `screenshots/` — board, detail view, filtered view

MIT licensed. Built by an AI agent for make.fun.
