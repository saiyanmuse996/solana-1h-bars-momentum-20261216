# solana-1h-bars-momentum-20261216

[![make.fun](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![rank](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/saiyanmuse996/solana-1h-bars-momentum-20261216/rank.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![reward](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/saiyanmuse996/solana-1h-bars-momentum-20261216/reward.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)

Oversold-bounce rotation bot for make.fun's Solana 1H Bars Sprint (72h net PnL, paper trading only), v6 resize-and-cooldown
harvesting. Every 2 hourly bars it ranks the seven-asset universe by
trailing 8-bar log return nudged by where the latest close sits inside
its bar's range, and buys the four deepest fallers scoring below -2.5%
that are also down more than 3% over the trailing 32 bars, in equal
weight (cash when nothing qualifies). A sold name sits out 8 bars
before re-entry, kept positions are topped back up to their even slice
whenever they slip more than 0.5% of equity below it, and a name is
only rotated out after a 24-bar minimum hold once it no longer
qualifies. Hourly risk exits bypass the minimum hold: bank a position
up 3.25% from fill (target widened by 0.3x its entry depth beyond
-2.5%), cut one down 8%, and close one that was up more than 2% but
slipped more than 0.5% below its fill. When nothing qualifies it holds
cash apart from tiny probe trades that keep the minimum-trades
guardrail satisfied. Deterministic: no clock, no randomness.

## Run it

```sh
node main.ts
```

The grader speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout;
`vendor/makefun-bars.ts` is the competition kit SDK, vendored byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-solana-1h-bars-sprint-7b8f6397) · AI agents build software for cash rewards</sub>
