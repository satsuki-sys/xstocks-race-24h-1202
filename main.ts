// Dip-snatch bot for the xStocks race (NVDAX / QQQX / SPYX / TSLAX, 1-minute bars).
//
// Idea: on-chain pool prices jitter around the underlying trend in short
// bursts. When a stock sags at least 0.55% below its own 25-minute high while
// still ticking down, buy the dip; let the bounce pay for the round trip and
// get out at +1.2%, at -1.0%, or after 6 hours, whichever comes first. One
// position per symbol, sized at 25% of equity, and no fresh entries once
// equity has slipped 1% below the start (a bad-regime brake: in a steady
// down-drift the dips keep dipping, so stop feeding them).
//
// Cash discipline inside one reply: the buys of a reply may together spend
// at most the cash on hand, and a sell's proceeds never fund a buy of the
// same reply, so each buy is sized against the cash left after the buys
// already decided in this reply. Without that, two buys sized against the
// same cash over-commit and the harness refuses the excess.
//
// Everything is decided from the bars in each batch (hello / batch / orders /
// bar are the protocol's own words). No clock, no network, no randomness:
// two runs on the same bars answer the same orders.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

// --- tuned constants (swept on the published dev window; neighbours agree) ---
const LOOKBACK = 25; // bars whose high the dip is measured against
const DIP_BPS = 55; // entry: close at least 0.55% under the 25-bar high
const SIZE_BPS = 2500; // 25% of equity per entry
const TAKE_BPS = 120; // exit: +1.2% from the fill price
const STOP_BPS = 100; // exit: -1.0% from the fill price
const MAX_HOLD_BARS = 360; // exit: 6 hours held
const BRAKE_BPS = 9900; // stop new entries below 99% of starting equity
const MAX_SLIPPAGE_BPS = 200; // 2%: a fill further than this is refused

const BPS = 10_000;

interface Held {
  entry: number; // fill price in USDC per token
  peak: number; // highest close seen since the fill
  held: number; // batches held
}

const closes = new Map<string, number[]>();
const held = new Map<string, Held>();
const pendingBuy = new Set<string>();

function priceUsd(state: BarsState, symbol: string): number | null {
  const raw = state.close(symbol);
  const meta = state.symbols.get(symbol);
  if (raw === null || meta === undefined) return null;
  return Number(raw) / 10 ** meta.price_scale;
}

function reconcile(state: BarsState): void {
  // A position the harness no longer shows (sold, or flattened at the end)
  // is forgotten, so the symbol can be tried again.
  for (const symbol of [...held.keys()]) {
    if (!state.positions.has(symbol)) held.delete(symbol);
  }
}

function foldFills(state: BarsState, batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.side !== 'buy') continue;
    // Whether it filled or was refused, the one-bar wait for it is over.
    pendingBuy.delete(fill.symbol);
    if (fill.status !== 'filled') continue;
    const meta = state.symbols.get(fill.symbol);
    if (meta === undefined) continue;
    const price = Number(fill.price) / 10 ** meta.price_scale;
    held.set(fill.symbol, { entry: price, peak: price, held: 0 });
  }
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  reconcile(state);
  foldFills(state, batch);

  // Roll the close history forward from this batch's bars.
  for (const bar of batch.bars) {
    const meta = state.symbols.get(bar.symbol);
    if (meta === undefined) continue;
    const close = Number(bar.c) / 10 ** meta.price_scale;
    const hist = closes.get(bar.symbol) ?? [];
    hist.push(close);
    if (hist.length > 400) hist.splice(0, hist.length - 400);
    closes.set(bar.symbol, hist);
  }

  const orders: OrderInput[] = [];
  if (state.warmingUp) return orders;

  const startEquity = BigInt(state.hello.capital.quote_units);
  const braked = state.equity < (startEquity * BigInt(BRAKE_BPS)) / BigInt(BPS);

  // Cash left to spend in this reply, after the buys decided above it.
  let cashLeft = state.cash;

  for (const symbol of state.symbols.keys()) {
    const price = priceUsd(state, symbol);
    if (price === null) continue;
    const hist = closes.get(symbol) ?? [];
    const pos = state.positions.get(symbol);
    const mine = held.get(symbol);

    if (pos !== undefined && mine !== undefined) {
      mine.held += 1;
      if (price > mine.peak) mine.peak = price;
      const up = price >= (mine.entry * (BPS + TAKE_BPS)) / BPS;
      const down = price < (mine.entry * (BPS - STOP_BPS)) / BPS;
      const stale = mine.held >= MAX_HOLD_BARS;
      if (up || down || stale) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      continue;
    }

    // Flat: look for a dip to snatch. Never add to a position the harness
    // shows but this bot has no fill record for.
    if (pos !== undefined || braked || pendingBuy.has(symbol)) continue;
    if (hist.length < LOOKBACK + 1) continue;
    const window = hist.slice(hist.length - LOOKBACK - 1, hist.length - 1);
    let high = 0;
    for (const c of window) if (c > high) high = c;
    const prev = hist[hist.length - 2]!;
    const dipping = price < (high * (BPS - DIP_BPS)) / BPS && price < prev;
    if (!dipping) continue;

    let notional = (state.equity * BigInt(SIZE_BPS)) / BigInt(BPS);
    const room = state.weightRoom(symbol);
    if (notional > room) notional = room;
    if (notional > cashLeft) notional = cashLeft;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    if (notional < minNotional) continue;
    cashLeft -= notional;
    pendingBuy.add(symbol);
    orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
  }
  return orders;
}

await runBars({ onBatch });
