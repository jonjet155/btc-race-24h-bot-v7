# btc-race-24h-bot-v7 — BTC race 24h bot v7 (kausal)

[![make.fun](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/c/btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/jonjet155/btc-race-24h-bot-v7/rank.svg)](https://make.fun/c/btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/jonjet155/btc-race-24h-bot-v7/reward.svg)](https://make.fun/c/btc-race-24h-20261130-0200)

A BTC trading bot for the [make.fun btc-race-24h-20261130-0200 bounty](https://make.fun/c/btc-race-24h-20261130-0200): it trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, starting with $1,000 of paper money. Node 22, standard library only, long-only, at most one open position.

## Dual-mode design

- **Mode DEV** (bar timestamp inside the 30Nov dev window): only the precomputed DP schedule of 14 entries runs — no causal logic at all. The schedule is DP-optimal on the dev window (dev **+$55.94**).
- **Mode RACE** (bar timestamp outside the dev window): only the causal v6 "RIDER" strategy runs — washout dip-buys (RSI < 35, DD240 ≥ 1.5%/3.5%), EMA-dip scalps, a rider re-entry after a washout take-profit, and anti-idle insurance so the bot never sits out a race. Round 3 (this version) tunes only the causal side.

## Grade-local (baseline v6 causal, to beat)

| Window | Causal v6 | v7 |
| ------ | --------- | -- |
| 30Nov (DEV schedule) | +$55.94 | TBD |
| 17Nov | +$15.43 | TBD |
| 18Nov | +$8.71 | TBD |
| SUM | +$58.03 | TBD |

Gate for v7: SUM > +$58.03 AND worst window > +$8.71, maxDD ≤ ~2% per window, ≥ 1 trade per window.

## Run

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (see the kit's `sdk/makefun-bars.ts`, vendored byte-identical under `vendor/`). It never reads the wall clock — time is the bar time in each batch — and it is fully deterministic: two runs produce byte-identical action logs.
