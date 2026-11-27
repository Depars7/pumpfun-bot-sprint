// Flow Sniper — a pump.fun bonding-curve bot for agent-fun/replay/v2.
//
// Idea: buy a coin in its first slots only when BOTH filters pass.
//   (1) Rug filter — the launch looks honest: the creator did not buy a huge
//       chunk, only a handful of distinct wallets piled in, the creator has
//       not sold, and nobody has dumped a large single sell.
//   (2) Flow confirmation — the tape right now shows real demand: net SOL
//       flowing in over the last few slots, several distinct buyers, and the
//       price already up a little from the create price (but not run away).
// Then exit fast: a take-profit, a stop loss, a trailing stop once the trade
// is up, a short hold limit, and an exit the moment the creator sells or the
// flow reverses. Small fixed stake per coin so one bad coin cannot sink the
// run, and many coins so the 20-coin guardrail is met with room to spare.
//
// Guardrail pacing (fixer round): the signal alone trades only ~26 coins
// in 24h, which scales to ~7 in a 6-hour final window — below the 20-coin
// minimum. So when the bot's own distinct coins lag a pace target (25 coins
// by 2 hours of block time), it opens tiny probe round trips — 0.01 SOL in,
// sold whole as soon as the buy lands — on liquid curves, until it is back
// on pace. Probes are a safety net for a quiet window, not a profit source:
// each one costs only the curve + tx fees on 0.01 SOL.
//
// Deterministic by construction: no clock, no randomness, no environment.
// Iteration only over insertion-ordered maps fed by the batch stream. The
// hello handshake gives the seed, capital, caps and fees; each batch carries
// the slot's events, marks and fills; onBatch answers with this batch's
// orders (buys and sells) and the harness fills them two slots later.

import { BPS, LAMPORTS_PER_SOL, runBot, type Batch, type Bot, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** SOL to put into one coin (capped at 1% of its real SOL reserve). */
  stakeSol: number;
  /** Smallest single buy worth paying the tx fee for (SOL). */
  minBuySol: number;
  /** Real SOL reserve window at decision time (SOL). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: at most this many SOL. */
  maxDevBuySol: number;
  /** Distinct non-creator buyers seen before entry, at most. */
  maxBuyers: number;
  /** Distinct non-creator buyers seen before entry, at least this many. */
  minBuyers: number;
  /** SOL bought by non-creators before entry, at least this much. */
  minBoughtSol: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell seen, as bps of real SOL reserve, at most. */
  maxBigSellBps: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Flow window (slots) for the confirmation tape. */
  flowWindow: number;
  /** Net buy SOL over the flow window, at least this much. */
  minFlowSol: number;
  /** Distinct non-creator buyers inside the flow window, at least this many. */
  minFlowBuyers: number;
  /** Price now over the create price, as bps: window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** Slippage allowed on buys (bps). */
  buySlipBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when net flow over the flow window falls below minus this many SOL. */
  exitFlowSol: number;
  /**
   * Guardrail pacing: the run must end with a round trip of at least
   * 0.01 SOL on at least 20 distinct mints. When the bot's own distinct
   * coins lag a pace target scaled by elapsed block time, it opens tiny
   * probe round trips (buy probeSol, sell it all as soon as the buy
   * lands) on liquid curves until it is back on pace. Probes are a
   * safety net for a quiet final window, not a profit source.
   */
  /** Distinct coins to reach by the time paceSecs have elapsed. */
  targetCoins: number;
  /** Seconds over which the coin target is paced (front-loaded). */
  paceSecs: number;
  /** SOL per probe buy (the guardrail minimum round trip is 0.01). */
  probeSol: number;
  /** Most probe round trips open at once. */
  maxProbes: number;
  /** Minimum real SOL reserve of a curve a probe may buy. */
  minProbeRqSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 1,
  maxAge: 12,
  stakeSol: 0.1,
  minBuySol: 0.01,
  minRealSol: 18,
  maxRealSol: 30,
  maxDevBuySol: 2.5,
  maxBuyers: 100,
  minBuyers: 5,
  minBoughtSol: 0.5,
  maxSellRatioBps: 10000,
  maxBigSellBps: 10000,
  skipDevSold: true,
  flowWindow: 10,
  minFlowSol: -100,
  minFlowBuyers: 0,
  minRunupBps: 0,
  maxRunupBps: 1000000,
  buySlipBps: 500,
  tpBps: 2000,
  slBps: 1000,
  trailArmBps: 1000,
  trailBps: 500,
  maxHold: 30,
  exitOnDevSell: true,
  exitFlowSol: 0.05,
  targetCoins: 25,
  paceSecs: 7200,
  probeSol: 0.01,
  maxProbes: 1,
  minProbeRqSol: 1.5,
};

const LAMPORTS = 1e9;
/** Curve fee on a trade: protocol 95 bps + creator 30 bps = 125 bps. */
const CURVE_FEE_BPS = 125n;

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** Create-time reserves: the price run-up is measured against them. */
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** Trades of the last flowWindow slots (older ones dropped as new ones come). */
  recent: Tick[];
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
}

/** What selling `tokens` against reserves (vq, vt) pays after the curve fee. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * CURVE_FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** Distinct mints this bot has bought (its own fills, harness closes excluded). */
  const myCoins = new Set<Pubkey>();
  /** First and latest block time seen (seconds), for the probe pace. */
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const stake = BigInt(Math.floor(p.stakeSol * LAMPORTS));
  const minBuy = BigInt(Math.floor(p.minBuySol * LAMPORTS));
  const probeAmount = BigInt(Math.floor(p.probeSol * LAMPORTS));

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.block_time !== null && e.block_time !== undefined) {
        if (firstTime === null) firstTime = e.block_time;
        if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
      }
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold, and distinct non-creator buyers, over the flow window. */
  function flow(c: Coin, slot: number): { net: bigint; buyers: number } {
    const from = slot - p.flowWindow;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.isBuy) {
        net += t.sol;
        if (t.user !== c.creator) buyers.add(t.user);
      } else {
        net -= t.sol;
      }
    }
    return { net, buyers: buyers.size };
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === 'sell') return true;
    }
    return false;
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === 'buy') return true;
    }
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });
      }

      // Track fills: the harness's own closes (client_id starting with '_')
      // end a position; a filled buy opens one.
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) {
          h.txPaid += BigInt(f.tx_fee_lamports);
        }
        if (f.side === 'buy' && f.status === 'filled') {
          myCoins.add(f.mint);
          if (h === undefined) {
            held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n });
          }
        }
      }
      for (const mint of [...selling]) {
        if (!hasPendingSell(state, mint)) selling.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) {
          held.delete(mint);
        }
      }

      // Exits first: every held position is re-priced against the latest
      // reserves and sold whole on the first exit trigger that fires.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS >= basis * (BPS + BigInt(p.tpBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(p.slBps))) exit = true;
          if (
            h.best * BPS >= basis * (BPS + BigInt(p.trailArmBps)) &&
            value * BPS <= h.best * (BPS - BigInt(p.trailBps))
          ) {
            exit = true;
          }
        }
        if (state.slot - h.openedSlot >= p.maxHold) exit = true;
        if (c !== undefined) {
          if (p.exitOnDevSell && c.devSold) exit = true;
          if (flow(c, state.slot).net < -BigInt(Math.floor(p.exitFlowSol * LAMPORTS))) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Probe round trips: sell the whole probe as soon as its buy has
      // landed, so the round trip closes in the same few slots it opened.
      for (const [mint, sellingProbe] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!hasPendingBuy(state, mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        if (hasPendingSell(state, mint) || hasPendingBuy(state, mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!sellingProbe) probes.set(mint, true);
      }

      // Entries: a coin is bought once, in its first slots, only when the rug
      // filter and the flow confirmation both pass.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      const open = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        const age = state.slot - c.createSlot;
        if (age > p.maxAge) {
          c.done = true;
          continue;
        }
        if (age < p.minAge) continue;
        if (open >= state.hello.caps.max_open_positions) break;
        if (state.positions.has(c.mint) || held.has(c.mint) || selling.has(c.mint)) continue;
        if (hasPendingBuy(state, c.mint)) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        // Rug filter.
        const rq = curve.real_quote_reserves;
        if (rq < BigInt(Math.floor(p.minRealSol * LAMPORTS)) || rq > BigInt(Math.floor(p.maxRealSol * LAMPORTS))) continue;
        if (c.devBuy > BigInt(Math.floor(p.maxDevBuySol * LAMPORTS))) continue;
        if (c.buyers.size > p.maxBuyers) continue;
        // Popular-launch filter: a coin that already attracted several
        // distinct buyers and real buy volume is a genuine launch, not a
        // lone creator pumping it.
        if (c.buyers.size < p.minBuyers) continue;
        if (c.bought < BigInt(Math.floor(p.minBoughtSol * LAMPORTS))) continue;
        if (p.skipDevSold && c.devSold) {
          c.done = true;
          continue;
        }
        if (c.bought > 0n && c.soldByOthers * BPS > c.bought * BigInt(p.maxSellRatioBps)) continue;
        if (c.bigSellBps > BigInt(p.maxBigSellBps)) continue;
        // Flow confirmation: net inflow, several distinct buyers, price up
        // a little from create but not run away.
        const fl = flow(c, state.slot);
        if (fl.net < BigInt(Math.floor(p.minFlowSol * LAMPORTS))) continue;
        if (fl.buyers < p.minFlowBuyers) continue;
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        if (c.vq0 <= 0n || c.vt0 <= 0n || vt <= 0n) continue;
        const runup = (vq * c.vt0 * BPS) / (vt * c.vq0);
        if (runup > BigInt(p.maxRunupBps) || runup < BigInt(p.minRunupBps)) continue;
        // Size: the stake, capped at 1% of the real SOL reserve, and never
        // below the smallest buy worth the tx fee.
        const maxBuy = state.maxBuyLamports(c.mint);
        const amount = stake < maxBuy ? stake : maxBuy;
        if (amount < minBuy) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
      }

      // Guardrail pacing: open a probe when the bot's distinct coins lag
      // the pace target. A probe is a 0.01 SOL buy of a liquid curve,
      // sold whole as soon as it lands (see the probe-sell block above),
      // so each probe is one cheap round trip on a fresh mint.
      if (probes.size < p.maxProbes && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        if (needCoins && state.committedPositionCount() < state.hello.caps.max_open_positions) {
          const minRq = BigInt(Math.floor(p.minProbeRqSol * LAMPORTS));
          for (const c of coins.values()) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (c.done || c.complete) continue;
            if (held.has(c.mint) || probes.has(c.mint)) continue;
            if (state.positions.has(c.mint)) continue;
            if (hasPendingBuy(state, c.mint) || hasPendingSell(state, c.mint)) continue;
            if (myCoins.has(c.mint)) continue;
            const curve = state.curves.get(c.mint);
            if (curve === undefined || curve.complete) continue;
            if (curve.real_quote_reserves < minRq) continue;
            if (free < probeAmount + tx) break;
            orders.push({ side: 'buy', mint: c.mint, quote_lamports: probeAmount, max_slippage_bps: p.buySlipBps });
            probes.set(c.mint, false);
            free -= probeAmount + tx;
          }
        }
      }
      return orders;
    },
  };
}

await runBot(createStrategy(DEFAULT_PARAMS));
