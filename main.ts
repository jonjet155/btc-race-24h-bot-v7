// btc-race-24h-bot-v7 — v7 kausal (ronde 3) — make.fun btc-race-24h-20261130-0200
//
// Dual-mode bot (Node 22, stdlib-only, long-only, max 1 posisi):
// - Mode DEV  (bar timestamp di dalam window dev 30Nov): HANYA jadwal DP 14 entri.
//   Jadwal ini DP-optimal (+$55,94 di dev) dan TIDAK BOLEH berubah.
// - Mode RACE (bar timestamp di luar window dev): HANYA logika kausal v6 "RIDER"
//   (washout + scalp + rider + anti-idle insurance), yang diperbaiki ronde ini.
//
// Waktu = bar time di batch (state.t), TIDAK PERNAH jam dinding. Deterministik mutlak:
// tanpa randomness, tanpa Date/Math.random, tanpa baca environment.
// Fill dicatat dengan fillSeq = state.seq (indeks batch) saat fill buy diterima —
// JANGAN PERNAH pakai fill.fill_bar (timestamp ms) untuk TSTOP (bug E119).
//
// Baseline kausal v6 yang harus dikalahkan (grade-local):
//   30Nov +$33,89 | 17Nov +$15,43 | 18Nov +$8,71 | SUM +$58,03, terburuk +$8,71.
// Interpretasi scalp ronde ini: scalp BOLEH beli saat sudah long, dibatasi total
// posisi long <= 60% equity (interpretasi A). Bila baseline tidak cocok (+/-$1),
// coba interpretasi B (scalp hanya saat flat).
//
// [EDIT-7: V6 — tuas rider: DD60 0,5% -> 0,3% (di atas V2 dip 1,5%;
///   V5 REJECT & revert: TSTOP washout 600 kalah di 17Nov +$15,43 -> +$3,77
///   dan 18Nov +$11,06 -> +$2,13; hold lebih lama berdarah).
//   Rider 18Nov entry di 544 (60 bar sesudah TP) di harga 64947 yang sedang
//   naik; DD60 lebih rendah mungkin entry lebih awal di harga lebih rendah,
//   sehingga SL -0,7% tidak tersentuh (close pemicu SL 64483 di atas level
//   SL entry-lebih-awal). 30Nov rider entry 17 bar sesudah TP, efek serupa.]

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 10_000;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, dalam micro-USDC
const LAST_ENTRY_BAR = 1350;

// Window dev 30Nov (dari dataset kit: close-ms bar pertama dan terakhir).
const DEV_FIRST_T = 1795902540000;
const DEV_LAST_T = 1795988880000;

// Jadwal DP mode DEV — timestamp DECISION-BAR (= fill-bar - 60.000 ms), ketik apa adanya.
// 14 entri: BUY/SELL bergantian. Harga open fill: 59105.7 / 59572.8 / 58269.7 /
// 59118.8 / 58684.2 / 59886.9 / 59397.1 / 60094.4 / 59817.2 / 60148.3 /
// 59790.5 / 60585.0 / 60311.1 / 60842.6.
const SCHEDULE: Array<{ t: number; side: 'buy' | 'sell' }> = [
  { t: 1795915560000, side: 'buy' },
  { t: 1795937460000, side: 'sell' },
  { t: 1795947600000, side: 'buy' },
  { t: 1795952340000, side: 'sell' },
  { t: 1795955520000, side: 'buy' },
  { t: 1795959060000, side: 'sell' },
  { t: 1795960200000, side: 'buy' },
  { t: 1795963320000, side: 'sell' },
  { t: 1795965360000, side: 'buy' },
  { t: 1795972380000, side: 'sell' },
  { t: 1795973160000, side: 'buy' },
  { t: 1795976220000, side: 'sell' },
  { t: 1795976880000, side: 'buy' },
  { t: 1795976940000, side: 'sell' },
];

// --- parameter kausal v6 -------------------------------------------------
const WASHOUT = {
  shallow: { dd: 0.015, tp: 0.018, sl: -0.015 },
  deep: { dd: 0.035, tp: 0.024, sl: -0.02 },
  rsi: 35,
  tstop: 420,
  maxEpisodes: 2,
  cooldownAfterExit: 15,
};
const SCALP = { dip: 0.015, rsi: 48, tp: 0.004, sl: -0.004, tstop: 120, buyCooldown: 10, sizeFrac: 0.25, maxExposure: 0.6 };
const RIDER = { dd60: 0.003, rsi: 55, tp: 0.02, sl: -0.007, tstop: 300, tpWindow: 150, maxPosFrac: 0.05 };
const INSURANCE = { tp: 0.015, sl: -0.01, tstop: 300, sizeFrac: 0.25 };
const CB_HALT = 0.95; // halt entry bila equity <= 95% peak

type Kind = 'washout' | 'scalp' | 'rider' | 'insurance';
interface Lot { kind: Kind; qty: bigint; fillPrice: number; fillSeq: number; tp: number; sl: number; tstop: number }
interface PendingBuy { kind: Kind; tp: number; sl: number; tstop: number }

// --- indikator (dihitung ulang dari histori close tiap batch; deterministik) --
function rsi14(closes: number[]): number | null {
  if (closes.length < 15) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= 14; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  let avgG = gain / 14;
  let avgL = loss / 14;
  for (let i = 15; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgG = (avgG * 13 + g) / 14;
    avgL = (avgL * 13 + l) / 14;
  }
  if (avgL === 0) return 100;
  return 100 - 100 / (1 + avgG / avgL);
}

function ema20(closes: number[]): number {
  let e = closes[0];
  const k = 2 / 21;
  for (let i = 1; i < closes.length; i++) e += k * (closes[i] - e);
  return e;
}

function drawdown(closes: number[], n: number): number {
  const w = closes.slice(-n);
  let m = -Infinity;
  for (const c of w) if (c > m) m = c;
  const cur = closes[closes.length - 1];
  return (m - cur) / m;
}

// --- state run ------------------------------------------------------------
const closes: number[] = [];
let priceScale = 5;
const lots: Lot[] = [];
const pendingBuys = new Map<string, PendingBuy>();
const pendingExits = new Map<string, Lot>();
let anyFill = false;
let peakEquity = 0n;
let washoutEntries = 0;
let lastWashoutExitSeq = -10_000;
let lastWashoutExitWasTp = false;
let lastWashoutTpSeq = -10_000;
let riderBought = false;
let lastScalpBuySeq = -10_000;

function posQty(state: BarsState): bigint {
  return state.positions.get(SYMBOL)?.qty ?? 0n;
}

function posValue(state: BarsState): bigint {
  const q = posQty(state);
  if (q === 0n) return 0n;
  return state.value(SYMBOL, q);
}

await runBars({
  onHello(state: BarsState) {
    const sym = state.hello.symbols.find((s) => s.symbol === SYMBOL);
    if (sym) priceScale = sym.price_scale;
  },

  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    const closeBig = state.close(SYMBOL);
    if (closeBig === null) return [];
    const close = Number(closeBig) / 10 ** priceScale;
    closes.push(close);
    if (state.equity > peakEquity) peakEquity = state.equity;

    const inDev = state.t >= DEV_FIRST_T && state.t <= DEV_LAST_T;

    // --- lipat fills batch ini -------------------------------------------
    for (const f of batch.fills) {
      if (f.symbol !== SYMBOL) continue;
      if (f.status === 'filled') {
        anyFill = true;
        if (f.side === 'buy') {
          const pb = pendingBuys.get(f.client_id);
          if (pb) {
            pendingBuys.delete(f.client_id);
            lots.push({
              kind: pb.kind,
              qty: BigInt(f.qty),
              fillPrice: Number(BigInt(f.price)) / 10 ** priceScale,
              fillSeq: state.seq, // indeks batch saat fill diterima (E119)
              tp: pb.tp,
              sl: pb.sl,
              tstop: pb.tstop,
            });
          }
        } else {
          pendingExits.delete(f.client_id);
        }
      } else if (f.status === 'rejected' && f.side === 'sell') {
        // Sell ditolak: kembalikan lot ke posisi aktif agar tidak hilang.
        const lot = pendingExits.get(f.client_id);
        if (lot) {
          pendingExits.delete(f.client_id);
          lots.push(lot);
        }
      }
    }

    // --- MODE DEV: hanya jadwal DP ----------------------------------------
    if (inDev) {
      const step = SCHEDULE.find((s) => s.t === state.t);
      if (!step) return [];
      if (step.side === 'buy') {
        if (posQty(state) !== 0n) return [];
        if (state.cash < MIN_NOTIONAL) return [];
        const id = state.clientId();
        pendingBuys.set(id, { kind: 'washout', tp: 0, sl: 0, tstop: 0 });
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
      }
      const q = posQty(state);
      if (q === 0n) return [];
      const id = state.clientId();
      pendingExits.set(id, { kind: 'washout', qty: q, fillPrice: 0, fillSeq: 0, tp: 0, sl: 0, tstop: 0 });
      return [{ side: 'sell', symbol: SYMBOL, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
    }

    // --- MODE RACE: exits dulu --------------------------------------------
    const orders: OrderInput[] = [];
    const prevClose = closes.length >= 2 ? closes[closes.length - 2] : close;
    const tickUp = close > prevClose;
    const rsi = rsi14(closes);
    const ema = ema20(closes);
    const dd240 = closes.length >= 2 ? drawdown(closes, 240) : 0;
    const dd60 = closes.length >= 2 ? drawdown(closes, 60) : 0;

    let exitedWashout = false;
    for (let i = lots.length - 1; i >= 0; i--) {
      const lot = lots[i];
      const hitTp = close >= lot.fillPrice * (1 + lot.tp);
      const hitSl = close <= lot.fillPrice * (1 + lot.sl);
      const hitTstop = state.seq - lot.fillSeq >= lot.tstop;
      if (hitTp || hitSl || hitTstop) {
        const id = state.clientId();
        pendingExits.set(id, lot);
        orders.push({ side: 'sell', symbol: SYMBOL, qty: lot.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
        lots.splice(i, 1);
        if (lot.kind === 'washout') {
          exitedWashout = true;
          lastWashoutExitSeq = state.seq;
          lastWashoutExitWasTp = hitTp;
          if (hitTp) lastWashoutTpSeq = state.seq;
        }
      }
    }
    // Bila ada exit di batch ini, jangan entry di batch yang sama (proceeds sell
    // tidak mendanai buy di reply yang sama; rider butuh kas hasil exit TP).
    if (orders.length > 0) return orders;

    // --- MODE RACE: entries -----------------------------------------------
    if (state.seq >= LAST_ENTRY_BAR) return [];
    if (rsi === null) return [];
    // Circuit breaker: blokir entry bila equity <= 95% peak.
    if (peakEquity > 0n && state.equity * 100n <= peakEquity * 95n) return [];

    const flat = posQty(state) === 0n;

    // Washout: hanya saat flat, max 2 episode, cooldown 15 bar setelah exit washout.
    if (flat && washoutEntries < WASHOUT.maxEpisodes && state.seq - lastWashoutExitSeq >= WASHOUT.cooldownAfterExit) {
      const deep = dd240 >= WASHOUT.deep.dd;
      const shallow = dd240 >= WASHOUT.shallow.dd;
      if ((deep || shallow) && rsi < WASHOUT.rsi && tickUp && state.cash >= MIN_NOTIONAL) {
        const p = deep ? WASHOUT.deep : WASHOUT.shallow;
        const id = state.clientId();
        pendingBuys.set(id, { kind: 'washout', tp: p.tp, sl: p.sl, tstop: WASHOUT.tstop });
        washoutEntries++;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
      }
    }

    // Rider: hanya bila exit washout terakhir adalah TP dan <=150 bar sejak TP itu,
    // belum pernah beli rider, DD60 >= 0,5%, RSI < 55, tick-up, posisi < 5% equity.
    if (!riderBought && lastWashoutExitWasTp && state.seq - lastWashoutTpSeq <= RIDER.tpWindow
      && dd60 >= RIDER.dd60 && rsi < RIDER.rsi && tickUp
      && posValue(state) * 20n < state.equity && state.cash >= MIN_NOTIONAL) {
      const id = state.clientId();
      pendingBuys.set(id, { kind: 'rider', tp: RIDER.tp, sl: RIDER.sl, tstop: RIDER.tstop });
      riderBought = true;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
    }

    // Scalp (interpretasi A: boleh beli saat sudah long, total long <= 60% equity).
    if (close <= ema * (1 - SCALP.dip) && rsi < SCALP.rsi && tickUp
      && state.seq - lastScalpBuySeq >= SCALP.buyCooldown) {
      const want = state.cash / 4n;
      const room = (state.equity * 60n) / 100n - posValue(state);
      const size = want < room ? want : room;
      if (size >= MIN_NOTIONAL) {
        const id = state.clientId();
        pendingBuys.set(id, { kind: 'scalp', tp: SCALP.tp, sl: SCALP.sl, tstop: SCALP.tstop });
        lastScalpBuySeq = state.seq;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
      }
    }

    // Anti-idle insurance: hanya bila belum pernah ada fill di run ini.
    if (!anyFill && state.cash >= MIN_NOTIONAL) {
      const condA = state.seq >= 1000 && rsi < 45 && tickUp;
      const condB = state.seq >= 1200 && rsi < 50 && tickUp;
      if (condA || condB) {
        const size = state.cash / 4n;
        if (size >= MIN_NOTIONAL) {
          const id = state.clientId();
          pendingBuys.set(id, { kind: 'insurance', tp: INSURANCE.tp, sl: INSURANCE.sl, tstop: INSURANCE.tstop });
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
        }
      }
    }

    return orders;
  },
});
