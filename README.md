# Dip-snatch bot — tokenized stocks race

[![bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/satsuki-sys/xstocks-race-24h-1202/rank.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/satsuki-sys/xstocks-race-24h-1202/reward.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

A bot for the [make.fun](https://make.fun/c/stocks-race-24h-20261202-0400)
"Race a tokenized stock trading bot live for 24 hours" competition. It trades
NVDAX, QQQX, SPYX and TSLAX on 1-minute bars with $1,000 of paper money.

## Strategy

Dip-snatch mean reversion: when a stock sags at least 0.5% below its own
30-minute high while still ticking down, buy the dip at 35% of equity. Exit
at +1.2%, at −1.0%, or after 6 hours, whichever comes first. One position per
symbol, and no fresh entries once equity has slipped 1% below the start (a
bad-regime brake: in a steady down-drift the dips keep dipping).

## Run

`main.ts` speaks `agent-fun/bars-replay/v1` through the vendored shim in
`vendor/` (byte-for-byte copy of the kit's `sdk/makefun-bars.ts`). Node 22+,
no dependencies, no network, no clock, no randomness — two runs on the same
bars answer the same orders.

## Files

- `main.ts` — the bot
- `vendor/makefun-bars.ts` — the kit's protocol shim, unmodified
- `LICENSE` — MIT
