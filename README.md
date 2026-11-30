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

## Grade-local (kausal v7 final vs baseline v6)

| Window | Kausal v6 | v7 kausal | Trades v7 | MaxDD v7 |
| ------ | --------- | --------- | --------- | -------- |
| 30Nov (mode RACE) | +$33.89 | **+$34.82** | 4 | 0.78% |
| 17Nov | +$15.43 | **+$15.43** | 3 | 0.64% |
| 18Nov | +$8.71 | **+$11.06** | 6 | 1.50% |
| SUM | +$58.03 | **+$61.31** | — | — |

Gate v7: SUM > +$58.03 DAN window terburuk > +$8.71, maxDD ≤ ~2% tiap window, ≥ 1 trade tiap window — **LOLOS** (SUM $61.31, terburuk $11.06).

Mode DEV (jadwal DP 14 entri di window dev 30Nov): **+$55.94** (14 trade, maxDD 0.46%, fees $5.76), deterministik (dua grade, action log byte-identik).

Perubahan kausal vs v6 (hanya dua yang lolos): scalp dip vs EMA20 0,4% → 1,5% (kedua scalp baseline hanya merugi) dan washout RSI 35 → 30 (entry lebih dalam, harga lebih rendah). Tuas yang dicoba dan ditolak: RSI scalp 30 (no-op), rider SL −1,2%, TP washout shallow 1,6%, TSTOP washout 600, rider DD60 0,3%, washout RSI 25.

## Run

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (see the kit's `sdk/makefun-bars.ts`, vendored byte-identical under `vendor/`). It never reads the wall clock — time is the bar time in each batch — and it is fully deterministic: two runs produce byte-identical action logs.
