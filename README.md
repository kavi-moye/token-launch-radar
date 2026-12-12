# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kavi-moye/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kavi-moye/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which pre-token protocols are worth farming? This entry reads the sealed DefiLlama snapshot and ranks every
protocol with no token recorded by **expected value**: what a token would be worth at its category's live
comparable multiple, weighted by the probability it ever launches.

## Method (radar-2)

- **Category multiple** — median market-cap/TVL of the category's live-token protocols in the same snapshot
  (ratios winsorised at 1.5×, thin categories shrunk toward the universe median). Risk Curators and Onchain
  Capital Allocators take a double-count haircut (0.35× / 0.45×): their TVL is assets already counted on the
  markets they curate.
- **Gross implied value** = TVL × category multiple × momentum × maturity × chain breadth. Momentum is
  `1 + 0.3·tanh(7d change / 25)`, so a one-week spike moves value by at most ±30%.
- **Launch probability** starts from the category's token propensity in the snapshot, then adjusts for size,
  age window (6 months–3 years launches most), momentum, breadth, and a B2B discount for curator/allocator
  models that often never tokenise.
- **Expected value** = gross × P(launch) is the ranking key (`implied_value_usd` in `board.json`); gross value,
  probability, score breakdown, risk flags and a 7-step farm plan travel with every row.

No protocol is special-cased by name and nothing is fetched: every figure derives from the sealed snapshot.
The dashboard is static and offline, with filters, a method/comparables view, live-token comps, and a detail
drawer per protocol.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html
```

Node 22.18+ (TypeScript runs as-is). In the grader, `node /bot/main.ts` reads `/input/snapshot.json` and
writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to `/output`, deterministically.

Not financial advice: farming puts capital at smart-contract and market risk, and most pre-token protocols
will never airdrop.

---

<sub>Entered on [make.fun](https://make.fun/?ref=m27w0q9m&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
