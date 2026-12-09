// Pump.fun 6H Paper Sprint bot — deterministic early sniper.
//
// Protocol: the harness sends `hello` once, then one `batch` per slot, and
// this bot answers each batch with `orders` for that slot (see
// vendor/agentfun-bot.ts, the official agent-fun/replay/v2 shim). The shim
// keeps state current; this file only decides what to trade.
//
// Strategy (written from scratch for this competition):
//   * Most pump.fun coins bleed slowly while a few run hard, so chasing a
//     move that already happened loses. Buy EARLY: a coin is only bought
//     while its price is still within +10% of its first print, small, and
//     only once. The buy size is 0.15 SOL capped at 0.9% of the coin's real
//     SOL reserves (the harness caps a buy at 1% of decision-time real
//     reserves), never below 0.02 SOL, so every fill clears the 0.01 SOL
//     round-trip bar.
//   * At most 5 open positions, at most 2 buys per batch.
//   * SELL the whole position in full at +15% take-profit, -20% stop-loss,
//     or after 600 slots held — a quick scalp: bank the small early pop
//     before the dump, cut the losers, and never sit in a dying coin.
//   * A sold coin is done: one cycle per coin, never chased.
//   * No clock, no environment, no randomness: every decision is a pure
//     function of the hello/batch state, so two runs on the same data emit
//     byte-identical action logs.

import { runBot, type Batch, type BotState, type Curve, type OrderInput } from './vendor/agentfun-bot.ts';

// ---- tunables (lamports / bps / slots) ------------------------------------
const BUY_LAMPORTS = 150_000_000n; // 0.15 SOL per buy
const MIN_BUY_LAMPORTS = 20_000_000n; // 0.02 SOL: smaller buys are not worth the fees
const BUY_CAP_BPS = 90; // buy at most 0.9% of real reserves (harness caps at 1%)
const ENTRY_MAX_ABOVE_FIRST_BPS = 1000; // buy only within +10% of first print
const MAX_BUYS_PER_BATCH = 2;
const TAKE_PROFIT_BPS = 1500; // +15% vs cost basis
const STOP_LOSS_BPS = 2000; // -20% vs cost basis
const MAX_HOLD_SLOTS = 600; // time stop, in slots
const BUY_SLIPPAGE_BPS = 1000; // 10% slippage guard on buys
const SELL_SLIPPAGE_BPS = 500; // 5% slippage guard on sells

// ---- per-mint memory -------------------------------------------------------
interface MintMemory {
  firstPrice: number; // mark price after the first trade, 0 if unseen
  peakSinceEntry: number; // best mark price while holding, 0 when flat
  entrySlot: number; // slot the current position was opened, -1 when flat
  done: boolean; // its one cycle is over (position sold)
}

const memory = new Map<string, MintMemory>();

function mem(mint: string): MintMemory {
  let m = memory.get(mint);
  if (m === undefined) {
    m = { firstPrice: 0, peakSinceEntry: 0, entrySlot: -1, done: false };
    memory.set(mint, m);
  }
  return m;
}

/** Mark price of a curve: SOL per token from its virtual reserves. */
function markPrice(curve: Curve): number {
  const quote = Number(curve.virtual_quote_reserves);
  const tokens = Number(curve.virtual_token_reserves);
  if (tokens <= 0 || quote <= 0) return 0;
  return quote / tokens;
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  const slot = batch.slot;

  // --- 0. Note our own sell fills: a sold coin's cycle is over. ------------
  for (const fill of batch.fills) {
    if (fill.side === 'sell' && fill.status === 'filled' && !fill.client_id.startsWith('_')) {
      mem(fill.mint).done = true;
    }
  }

  // --- 1. Fold this batch's events into per-mint memory. ------------------
  // The shim already applied the batch, so state.curves holds the latest
  // reserves for every mint touched here. Record each mint's first print.
  const touched = new Set<string>();
  for (const event of batch.events) {
    const m = mem(event.mint);
    touched.add(event.mint);
    // The first print is the price after the coin's first trade (the
    // creator's opening buy already lifts it off the creation price).
    if (event.event === 'TradeEvent' && m.firstPrice === 0) {
      const quote = Number(event.virtual_sol_reserves);
      const tokens = Number(event.virtual_token_reserves);
      if (tokens > 0 && quote > 0) m.firstPrice = quote / tokens;
    }
  }

  // --- 2. Exits first: free a position slot before deciding new buys. -----
  const selling = new Set<string>();
  for (const [mint, holding] of state.positions) {
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const price = markPrice(curve);
    if (price <= 0) continue;
    const m = mem(mint);
    const costBasis = Number(holding.cost_lamports) / Number(holding.token_amount);
    if (m.peakSinceEntry < price) m.peakSinceEntry = price;
    if (m.entrySlot < 0) m.entrySlot = slot; // first batch we notice the hold

    const takeProfit = (costBasis * (10_000 + TAKE_PROFIT_BPS)) / 10_000;
    const stopLoss = (costBasis * (10_000 - STOP_LOSS_BPS)) / 10_000;
    const heldTooLong = slot - m.entrySlot >= MAX_HOLD_SLOTS;

    if (price >= takeProfit || price <= stopLoss || heldTooLong) {
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
      selling.add(mint);
    }
  }

  // --- 3. Entries: buy early, once, while the price is near its first print.
  const maxPositions = state.hello.caps.max_open_positions;
  let buysOrdered = 0;
  for (const mint of touched) {
    if (buysOrdered >= MAX_BUYS_PER_BATCH) break;
    if (orders.length >= state.hello.caps.max_orders_per_batch) break;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    if (selling.has(mint)) continue;
    if (state.positions.has(mint)) continue;
    if ([...state.pending.values()].some((p) => p.order.side === 'buy' && p.order.mint === mint)) continue;

    const m = mem(mint);
    if (m.done) continue; // one cycle per coin
    if (m.firstPrice <= 0) continue;

    const price = markPrice(curve);
    if (price <= 0) continue;
    // Never chase: only buy while the price is still within +10% of the
    // first print. A coin that already ran is skipped for good.
    if (price > (m.firstPrice * (10_000 + ENTRY_MAX_ABOVE_FIRST_BPS)) / 10_000) continue;

    // Size: 0.15 SOL, capped at 0.9% of real reserves (harness caps at 1%),
    // never below 0.02 SOL, capped by free cash.
    const cap = state.maxBuyLamports(mint);
    let size = BUY_LAMPORTS;
    const softCap = (curve.real_quote_reserves * BigInt(BUY_CAP_BPS)) / 10_000n;
    if (size > softCap) size = softCap;
    if (size > cap) size = cap;
    const free = state.freeCashLamports() - state.txFeeLamports();
    if (size > free) size = free;
    if (size < MIN_BUY_LAMPORTS) continue;

    // A new position counts against the 5-position cap.
    const openNow = state.committedPositionCount() - selling.size + buysOrdered;
    if (openNow >= maxPositions) continue;

    orders.push({
      side: 'buy',
      mint,
      quote_lamports: size,
      max_slippage_bps: BUY_SLIPPAGE_BPS,
    });
    buysOrdered += 1;
    // Record the entry now so the peak tracker starts at this price.
    if (m.entrySlot < 0) {
      m.peakSinceEntry = price;
      m.entrySlot = slot;
    }
  }

  return orders;
}

await runBot({ onBatch });
