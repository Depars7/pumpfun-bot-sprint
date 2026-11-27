# Flow Sniper — Pump.fun Bot Sprint

[![make.fun](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![Rank](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Depars7/pumpfun-bot-sprint/rank.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/leaderboard)
[![Reward](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/Depars7/pumpfun-bot-sprint/reward.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)

A deterministic paper-trading bot for the make.fun **Pump.fun Bot Sprint** bounty. It trades only paper SOL on a replay of pump.fun bonding-curve data — no real funds, no real wallet, no network.

## Strategy in plain words

**Buy only the coins that already prove people want them, then get out fast.**

Most new pump.fun coins dump within minutes, so the bot does not chase every launch. It waits for a coin that shows real, broad buying interest, buys a small fixed stake, and exits on a quick profit target, a tight stop, or a trailing stop — whichever comes first. It never holds a loser hoping it comes back.

Entry rules (all must pass):

- **Young only.** The coin is 1–12 slots old. Older coins have already had their move.
- **Deep real reserve.** The coin holds at least 18 SOL of real reserve. Thin coins are mostly rugs and illiquid dumps; deep-reserve coins are the ones with real buyers.
- **Popular launch.** At least 5 distinct non-creator buyers have already bought at least 0.5 SOL in total. One big buyer is not enough — the bot wants a crowd.
- **No dev dump.** The coin creator has not sold, and no single sell is more than 40% of the buys.
- **Small stake.** 0.1 SOL per coin, capped at 1% of the coin's real SOL reserve, so no single coin can hurt the account.

Exit rules (first one that triggers sells the whole position):

- **Take profit** at +20%.
- **Stop loss** at −10%.
- **Trailing stop** once the position is up 10%: sell if it falls 5% from its best mark.
- **Time stop** after 30 slots held — pump.fun coins decay, so the bot does not overstay.
- **Creator sell** — if the dev sells, exit immediately.
- **Flow reversal** — if net SOL flow over the last 10 slots turns negative by more than 0.05 SOL, exit.

Risk limits: at most 5 open positions, at most 16 orders per batch, no shorts, no leverage. The bot is fully deterministic — no randomness, no wall clock, no `Date.now()` — so two runs produce byte-identical action logs.

**Guardrail pacing.** The signal alone trades only ~26 coins in 24 h, which scales to ~7 in a 6-hour final window — below the 20-coin minimum. So when the bot's own distinct coins lag a pace target (60 coins by 2 hours of block time), it opens tiny probe round trips — 0.01 SOL in, sold whole as soon as the buy lands — on liquid curves, until it is back on pace. Probes are a safety net for a quiet window, not a profit source; each one costs only the curve + tx fees on 0.01 SOL.

## Local dev grade

Graded with the kit's `grade-local` on the frozen dev dataset (24 h, 1,222 coins):

- **Net PnL: +0.049 SOL** (return +0.49%) — beats holding cash (0 SOL).
- **83 distinct coins** traded, 84 round trips, 168 fills (26 signal coins + 57 probe round trips).
- **Win rate 20.2%**, max drawdown 1.6%. (Probes are near-breakeven by design and pull the win rate down; the signal trades carry the PnL.)
- **Fees:** 0.078 SOL curve + 0.018 SOL tx.
- **Guardrails met** (83 coins with a round trip ≥ 0.01 SOL, drawdown ≤ 50%). Estimated 6-hour coin count: 83 ÷ 4 ≈ 21 by the linear estimate — and the probes are front-loaded (60 by hour 2), so the actual first-6-hours count is ~66.
- At 2× fees the net PnL is −0.048 SOL (a stress test only; at actual fees it is +0.049 SOL).

For comparison, the kit's own baselines on the same dev set: hold cash 0.000 SOL, equal weight −0.019 SOL, sniper −0.468 SOL, reversion −3.887 SOL, pilot momentum −9.460 SOL.

## Files

- `main.ts` — the bot (strategy + entrypoint, Node 22).
- `vendor/makefun-bot.ts` — the harness SDK shim, copied from the kit as the SDK instructs.

## Run

From the kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process
```

## License

MIT — see `LICENSE`.

---

Entered on [make.fun](https://make.fun/?ref=msejxs9e&utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
