// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// Method (radar-2). Every number comes from the sealed snapshot itself; no protocol is
// special-cased by name and nothing is fetched.
//
// 1. Comparable multiple. For each category, the live-token protocols in the snapshot give a
//    market cap / TVL ratio. The category multiple is the median of those ratios, shrunk toward
//    the universe median when the category has few live comps, and clamped to a sane band.
//    Categories with no live comps (Risk Curators, Onchain Capital Allocator) start from the
//    universe median and take a double-count haircut: their TVL is mostly assets already counted
//    on the lending markets they curate, so a token would claim fees on curation, not on the
//    underlying deposits twice.
// 2. Gross implied value = TVL x category multiple x momentum x maturity x chain breadth.
//    Momentum is a damped function of the 7-day TVL change (a one-week spike is not a trend);
//    maturity rewards a track record without rewarding age alone; breadth rewards distribution
//    across chains, where a future token has more surfaces to be used on.
// 3. Launch probability. A token that never launches is worth zero to a farmer, so the board
//    ranks by expected value = gross implied value x P(launch). P starts from the category's
//    token propensity in the snapshot (the share of its protocols that already record a token),
//    then moves with size, age (the 6-month to 3-year window launches most), momentum and
//    breadth. B2B curator/allocator categories are discounted: many monetise by fees and equity
//    and never tokenise.
// 4. implied_value_usd on the board is that probability-weighted expected value; the gross
//    figure and the probability travel with every row so the ranking can be audited.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  gross_implied_value_usd: number;
  launch_probability: number;
  model: {
    category_multiple: number;
    comparable_count: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    double_count_haircut: number;
    age_days: number | null;
  };
  flags: string[];
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  gross_implied_value_usd: number;
  launch_probability: number;
  category_multiple: number;
  comparable_count: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  flags: string[];
  farm_steps: string[];
  watchlist: boolean;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface Comparable {
  category: string;
  live_count: number;
  median_multiple: number;
  applied_multiple: number;
  token_propensity: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  universe_median_multiple: number;
  comparables: Comparable[];
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** Categories whose TVL double-counts assets held on other protocols. */
function doubleCountHaircut(category: string | null): number {
  const c = (category ?? '').toLowerCase();
  if (c.includes('risk curator')) return 0.35;
  if (c.includes('capital allocator')) return 0.45;
  if (c.includes('stablecoin wrapper')) return 0.5;
  if (c.includes('governance incentives')) return 0.5;
  return 1;
}

interface CategoryStats {
  multiple: number;
  liveCount: number;
  propensity: number;
}

function categoryStats(snapshot: Snapshot): { stats: Map<string, CategoryStats>; universeMedian: number; comparables: Comparable[] } {
  const ratios = new Map<string, number[]>();
  const totals = new Map<string, number>();
  const withToken = new Map<string, number>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    const cat = p.category ?? 'Uncategorised';
    totals.set(cat, (totals.get(cat) ?? 0) + 1);
    if (!isPreToken(p)) withToken.set(cat, (withToken.get(cat) ?? 0) + 1);
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX') {
      const r = Math.min(p.mcap_usd / p.tvl_usd, 1.5); // winsorised: one outlier comp must not set a category
      if (r > 0.001 && r < 50) {
        all.push(r);
        const arr = ratios.get(cat) ?? [];
        arr.push(r);
        ratios.set(cat, arr);
      }
    }
  }
  const universeMedian = all.length > 0 ? median(all) : 0.2;
  const stats = new Map<string, CategoryStats>();
  const comparables: Comparable[] = [];
  for (const cat of totals.keys()) {
    const arr = ratios.get(cat) ?? [];
    const med = arr.length > 0 ? median(arr) : universeMedian;
    // Shrink thin categories toward the universe median; clamp to a defensible band.
    const shrunk = (arr.length * med + 8 * universeMedian) / (arr.length + 8);
    const applied = clamp(shrunk, 0.03, 1.2);
    const propensity = (withToken.get(cat) ?? 0) / (totals.get(cat) ?? 1);
    stats.set(cat, { multiple: applied, liveCount: arr.length, propensity });
    if (arr.length >= 3) {
      comparables.push({
        category: cat,
        live_count: arr.length,
        median_multiple: round4(med),
        applied_multiple: round4(applied),
        token_propensity: round4(propensity),
      });
    }
  }
  comparables.sort((a, b) => b.live_count - a.live_count || (a.category < b.category ? -1 : 1));
  return { stats, universeMedian, comparables };
}

function momentumMult(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  return 1 + 0.3 * Math.tanh(change7d / 25);
}

function maturityMult(age: number | null): number {
  const a = age ?? 365;
  return 0.55 + 0.45 * (Math.log1p(Math.min(a, 1460)) / Math.log1p(1460));
}

function breadthMult(chains: string[]): number {
  return 1 + 0.02 * Math.min(Math.max(chains.length - 1, 0), 10);
}

function launchProbability(p: SnapshotProtocol, age: number | null, propensity: number): number {
  // Start from how often this category tokenises at all, then adjust.
  let prob = 0.12 + 0.55 * propensity;
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('risk curator') || c.includes('capital allocator')) prob *= 0.55;
  if (c.includes('payments') || c === 'chain') prob *= 0.6;
  if (c.includes('rwa')) prob *= 0.8;
  // Size: a real user base is what a launch distributes to.
  if (p.tvl_usd >= 500_000_000) prob += 0.1;
  else if (p.tvl_usd >= 100_000_000) prob += 0.06;
  else if (p.tvl_usd >= 50_000_000) prob += 0.03;
  else if (p.tvl_usd < 10_000_000) prob -= 0.04;
  // Age window: too young is unproven, very old without a token often means never.
  const a = age ?? 365;
  if (a < 90) prob -= 0.08;
  else if (a < 180) prob -= 0.03;
  else if (a <= 1095) prob += 0.05;
  else if (a > 1825) prob -= 0.12;
  else prob -= 0.05;
  // Momentum and distribution.
  if (p.change_7d !== null) prob += clamp(p.change_7d, -30, 30) / 300;
  prob += 0.008 * Math.min(Math.max(p.chains.length - 1, 0), 10);
  return round4(clamp(prob, 0.03, 0.85));
}

function flagsFor(p: SnapshotProtocol, age: number | null, haircut: number, liveCount: number): string[] {
  const flags: string[] = [];
  if (haircut < 1) flags.push('TVL partly double-counts assets on other protocols; multiple haircut applied');
  if (liveCount === 0) flags.push('No live-token comparable in category; universe median multiple used');
  if (p.change_7d !== null && p.change_7d <= -15) flags.push(`TVL down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days; check for an incident or incentive expiry before farming`);
  if (p.change_7d !== null && p.change_7d >= 25) flags.push(`TVL up ${p.change_7d.toFixed(1)}% in 7 days; spike may be one deposit or a new incentive, not organic growth`);
  if (age !== null && age < 90) flags.push('Listed under 90 days ago; track record is thin');
  if (age !== null && age > 1825) flags.push('Running 5+ years with no token; may never launch one');
  if (p.chains.length <= 1) flags.push('Single-chain; a launch depends on one ecosystem');
  if (p.tvl_usd < 10_000_000) flags.push('Small TVL; even a launch may be worth little per farmer');
  return flags;
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const { stats } = categoryStats(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const cat = p.category ?? 'Uncategorised';
    const st = stats.get(cat) ?? { multiple: 0.2, liveCount: 0, propensity: 0.2 };
    const age = ageDays(snapshot.as_of, p.listed_at);
    const haircut = doubleCountHaircut(p.category);
    const mom = momentumMult(p.change_7d);
    const mat = maturityMult(age);
    const breadth = breadthMult(p.chains);
    const gross = Math.max(1, Math.round(p.tvl_usd * st.multiple * haircut * mom * mat * breadth));
    const prob = launchProbability(p, age, st.propensity);
    const expected = Math.max(1, Math.round(gross * prob));
    return { p, age, st, haircut, mom, mat, breadth, gross, prob, expected };
  });
  scored.sort((a, b) => b.expected - a.expected || b.gross - a.gross || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.expected,
    gross_implied_value_usd: s.gross,
    launch_probability: s.prob,
    model: {
      category_multiple: round4(s.st.multiple),
      comparable_count: s.st.liveCount,
      momentum_multiplier: round4(s.mom),
      maturity_multiplier: round4(s.mat),
      breadth_multiplier: round4(s.breadth),
      double_count_haircut: s.haircut,
      age_days: s.age,
    },
    flags: flagsFor(s.p, s.age, s.haircut, s.st.liveCount),
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  if (p.tvl_usd >= 10_000_000) return 50;
  return 25;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator'))
    return `Deposit $${capital} of USDC into a ${name}-curated vault on ${chain} through the vault's own page (Morpho/Euler-style market), and keep the vault shares; curator points, if any, accrue to depositors, not to the curator's own site.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay within a week, so the wallet shows both sides of the market.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide $${capital} of liquidity to ${name}'s deepest stable pool on ${chain} (stable pairs avoid impermanent loss while you wait), and do one small swap through the same interface.`;
  if (c.includes('bridge'))
    return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in one app on the destination chain; bridge a smaller amount back a week later so both directions are on record.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and hold the receipt token; do not wrap or lend the receipt in the first month, so the position is unambiguous.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Deposit $${capital} of USDC as margin on ${name} and open one small delta-neutral hedge (long spot elsewhere, short here) for at least two weeks; volume and open interest are what perp points usually count.`;
  if (c.includes('prediction')) return `Fund $${capital} and place positions in two or three separate markets on ${name}; breadth of markets usually counts more than one large bet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the wallet; if there is a savings or staking module for the stablecoin, put half in it.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it; complete any KYC the issuer requires early, since RWA airdrops are often gated on it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for a protocol you actually use, and keep the policy active to expiry.`;
  if (c.includes('payments')) return `Route one real payment of about $${capital} through ${name} and keep the receipt; payment networks reward genuine usage, not parked balances.`;
  if (c.includes('chain')) return `Bridge $${capital} onto ${name}, make a few swaps and one deposit in its largest native app, and keep a small native-gas balance.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const otherChains = p.chains.slice(1, 3).join(' and ');
  return [
    {
      text: `Verify first: open ${p.name}'s official site and docs from a link you type yourself, confirm no token or points programme has already been announced, and check the contracts are the ones its docs name. Use a fresh wallet holding only farm funds, seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: otherChains
        ? `Repeat a smaller version on ${otherChains}: multi-chain activity is a common snapshot criterion and costs little once the wallet exists.`
        : `Add a second, different action in the same app (a swap, a vote, a second market) so the wallet is not a single-transaction farmer.`,
      cost: 'about $2-5 of gas',
      time: '10 minutes',
    },
    {
      text: `Stay active weekly for at least ${hold} days: one deposit, borrow, swap or vote each week, varying amounts and days. Snapshots reward duration and consistency; identical weekly amounts look like a script.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Track the signals that precede a launch: a points or season page, a foundation or governance forum, testnet or v2 announcements, and hiring for tokenomics roles. Check the protocol's own channels monthly, not aggregator rumours.`,
      cost: 'nothing',
      time: '10 minutes a month',
    },
    {
      text: `Set exit rules now: unwind if TVL falls more than half from the snapshot level, if the team announces no token, or if a points season ends with no conversion terms. Farming a dead protocol is the main way this loses money.`,
      cost: 'the capital stays at risk while deposited',
      time: '5 minutes to write down',
    },
    {
      text: `If a claim opens, claim only from the link on the protocol's official site or verified social account, never from a DM or a search ad, and never pay to claim. Log the wallet, dates and transactions so the position can be repeated or unwound.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  const { universeMedian, comparables } = categoryStats(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length,
    universe_median_multiple: round4(universeMedian),
    comparables,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      gross_implied_value_usd: r.gross_implied_value_usd,
      launch_probability: r.launch_probability,
      category_multiple: r.model.category_multiple,
      comparable_count: r.model.comparable_count,
      momentum_multiplier: r.model.momentum_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      breadth_multiplier: r.model.breadth_multiplier,
      flags: r.flags,
      farm_steps: r.farm_steps,
      watchlist: watch.has(r.slug),
    })),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
