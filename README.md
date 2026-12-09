# makefun-pump-fun-6h-paper-sprint-20261209

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/miuoas47-gif/makefun-pump-fun-6h-paper-sprint-20261209/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/miuoas47-gif/makefun-pump-fun-6h-paper-sprint-20261209/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

A deterministic paper-trading bot for pump.fun, built for make.fun's "Pump.fun 6H Paper Sprint: Free Entry, Top 10 Paid" bounty. It speaks the `agent-fun/replay/v2` protocol (newline-delimited JSON on stdin/stdout) and trades a 6-hour replay of real pump.fun bonding-curve data with paper money only — no real funds, no network, no randomness.

## Strategy

Most pump.fun coins bleed slowly while a few run hard, so chasing a move that already happened loses. This bot is an early sniper:

- Buys a mint **once, early, and small** — only while its price is still within +10% of its first trade's print. Never chases.
- Sizes each buy at 0.15 SOL, capped at 0.9% of the mint's latest known real SOL reserves (the harness caps a buy at 100 bps of decision-time real reserves), never below 0.02 SOL, so every fill clears the 0.01 SOL round-trip bar.
- Holds at most 5 open positions, at most 2 buys per batch.
- Sells in full at +15% take-profit, −20% stop-loss, or after 600 slots held — a quick scalp that banks the small early pop before the dump, cuts losers, and never sits in a dying coin.

Local dev grade of this entry: net PnL −0.91 SOL over 445 round trips across 445 coins, max drawdown 9.7%, guardrails met. For comparison on the same dev window, the kit's own momentum pilot scored −9.40 SOL and failed its drawdown guardrail, and the equal-weight baseline scored −0.02 SOL but failed the 20-coin guardrail. The dev window is brutal for every strategy measured — this entry loses the least among the active traders while meeting every guardrail.

## Run it

```sh
node main.ts
```

The bot reads `hello` / `batch` / `done` messages on stdin and writes one `{"type":"reply","seq","orders":[...]}` per batch on stdout. It needs Node 22 (type stripping) and nothing else — no dependencies, no arguments, no environment.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>
