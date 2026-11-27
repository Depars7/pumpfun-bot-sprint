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

## Local dev grade

Graded with the kit's `grade-local` on the frozen dev dataset (24 h, 1,222 coins):

- **Net PnL: +0.076 SOL** (return +0.76%) — beats holding cash (0 SOL).
- **26 distinct coins** traded, 26 round trips, 52 fills.
- **Win rate 46.2%**, max drawdown 1.5%.
- **Fees:** 0.066 SOL curve + 0.006 SOL tx.
- **Guardrails met** (≥20 coins with a round trip ≥ 0.01 SOL, drawdown ≤ 50%).
- At 2× fees the net PnL is still +0.005 SOL.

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
