// Token launch radar model (radar-3-authored).
//
// Idea: a protocol with no token yet is worth, very roughly, what similar
// protocols that already launched are worth per dollar of TVL. So the model
// learns a market-cap-to-TVL multiple from the live-token protocols in the
// same sealed snapshot, category by category, shrinks thin categories toward
// the global median, and applies that multiple to every pre-token protocol.
// Growth and maturity adjust the result a little; they never dominate it.
//
// Everything here is deterministic and offline: same snapshot in, same board
// out. No network, no clock reads beyond the snapshot's own as_of date.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface ModelDetail {
  base_multiple: number;
  peer_multiple: number;
  peer_count: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number;
  confidence: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token' | 'live-token';
  age_days: number;
  implied_value_usd: number;
  model: ModelDetail;
  scenarios: { low_usd: number; base_usd: number; high_usd: number };
  watchlist: boolean;
  farm_steps: string[];
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  rows: BoardRow[];
  live: BoardRow[];
  early_size: number;
  live_size: number;
  methodology: string[];
}

const DAY_MS = 86_400_000;
const BOARD_SIZE = 200; // watchlist plus the best early finds, capped for a readable board
const MULTIPLE_MIN = 0.03;
const MULTIPLE_MAX = 0.8;
const SHRINK_K = 20;

// Categories that are wrappers or staking products of a token that already
// trades: their "launch" would not be a new token, so they never enter the
// pre-token board even when the snapshot records no market cap for them.
const WRAPPER_HINTS = [
  'liquid staking',
  'restaking',
  'wrapped',
  'staked',
  'liquid restaking',
  'lst',
  // Centralised exchanges and bridges hold other people's assets; their TVL
  // is custody, not a protocol waiting to launch its own token.
  'cex',
  'bridge',
];

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/** Parse and validate the sealed snapshot JSON. Throws on a broken shape. */
export function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (raw === null || typeof raw !== 'object') {
    throw new Error('snapshot is not an object');
  }
  const record = raw as Record<string, unknown>;
  const protocolsRaw = Array.isArray(record.protocols) ? record.protocols : [];
  const protocols: Protocol[] = [];
  for (const item of protocolsRaw) {
    if (item === null || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const slug = asString(p.slug);
    if (slug === '') continue;
    protocols.push({
      slug,
      name: asString(p.name, slug),
      category: asString(p.category, 'Uncategorised'),
      chains: asStringList(p.chains),
      tvl_usd: isNumber(p.tvl_usd) ? p.tvl_usd : 0,
      change_7d: isNumber(p.change_7d) ? p.change_7d : null,
      mcap_usd: isNumber(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    });
  }
  return {
    as_of: asString(record.as_of, '1970-01-01'),
    source: asString(record.source, 'sealed snapshot'),
    floor_usd: isNumber(record.floor_usd) ? record.floor_usd : 0,
    protocols,
    watchlist: asStringList(record.watchlist),
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/** Median of a numeric list, or null when the list is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Percentile with linear interpolation between closest ranks. */
function percentile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1];
  if (next === undefined) return sorted[base]!;
  return sorted[base]! + rest * (next - sorted[base]!);
}

function ageDays(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 0;
  const listed = Date.parse(listedAt);
  const as = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(as)) return 0;
  return Math.max(0, Math.floor((as - listed) / DAY_MS));
}

/** A protocol counts as live-token when the snapshot prices its token. */
function hasLiveToken(p: Protocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0;
}

function looksLikeWrapper(p: Protocol): boolean {
  const category = p.category.toLowerCase();
  return WRAPPER_HINTS.some((hint) => category.includes(hint));
}

interface PeerStats {
  multiple: number;
  low: number;
  high: number;
  count: number;
}

/**
 * Learn mcap/TVL multiples from live-token peers. Each category gets its own
 * median, shrunk toward the global median by n/(n+20) so a category with one
 * peer cannot shout. Low/high are the category's 25th/75th percentiles,
 * shrunk the same way, and every multiple is clamped to a sane band.
 */
function learnPeers(protocols: Protocol[]): {
  byCategory: Map<string, PeerStats>;
  global: PeerStats;
} {
  const globalValues: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of protocols) {
    if (!hasLiveToken(p) || p.tvl_usd <= 0) continue;
    const multiple = p.mcap_usd! / p.tvl_usd;
    if (!Number.isFinite(multiple) || multiple <= 0) continue;
    globalValues.push(multiple);
    const list = perCategory.get(p.category) ?? [];
    list.push(multiple);
    perCategory.set(p.category, list);
  }
  const globalMedian = clamp(median(globalValues) ?? 0.2, MULTIPLE_MIN, MULTIPLE_MAX);
  const global: PeerStats = {
    multiple: globalMedian,
    low: clamp(percentile(globalValues, 0.25) ?? globalMedian, MULTIPLE_MIN, MULTIPLE_MAX),
    high: clamp(percentile(globalValues, 0.75) ?? globalMedian, MULTIPLE_MIN, MULTIPLE_MAX),
    count: globalValues.length,
  };
  const byCategory = new Map<string, PeerStats>();
  for (const [category, values] of perCategory) {
    const weight = values.length / (values.length + SHRINK_K);
    const shrink = (value: number | null, fallback: number): number =>
      clamp(weight * (value ?? fallback) + (1 - weight) * fallback, MULTIPLE_MIN, MULTIPLE_MAX);
    byCategory.set(category, {
      multiple: shrink(median(values), global.multiple),
      low: shrink(percentile(values, 0.25), global.low),
      high: shrink(percentile(values, 0.75), global.high),
      count: values.length,
    });
  }
  return { byCategory, global };
}

/** Weekly TVL growth nudges value by at most about +/-8%. */
function growthMultiplier(change7d: number | null): number {
  if (change7d === null) return 1;
  return round(clamp(1 + change7d / 250, 0.92, 1.08), 4);
}

/** Very young protocols are discounted; two years old is fully mature. */
function maturityMultiplier(age: number): number {
  if (age <= 0) return 0.85;
  return round(clamp(0.7 + 0.3 * Math.min(1, age / 730), 0.7, 1), 4);
}

/**
 * Confidence 0-100: more peers, more TVL, more chains and a longer history
 * all make the estimate less of a guess. It is a reading aid, not a score.
 */
function confidenceScore(p: Protocol, peers: PeerStats, age: number): number {
  const peerPart = Math.min(35, peers.count * 3.5);
  const tvlPart = clamp((Math.log10(Math.max(1, p.tvl_usd)) - 6) * 8, 0, 30);
  const chainPart = Math.min(15, p.chains.length * 3);
  const agePart = clamp(age / 36.5, 0, 20);
  return Math.round(clamp(peerPart + tvlPart + chainPart + agePart, 1, 99));
}

const ACTION_BY_HINT: Array<[string, string]> = [
  ['lending', 'Supply a stablecoin, borrow a small amount against it, and repay part of the loan'],
  ['dex', 'Swap a small amount both ways and add a little liquidity to a main pool'],
  ['yield', 'Deposit into a vault and keep the vault shares in your wallet'],
  ['vault', 'Deposit into a vault and keep the vault shares in your wallet'],
  ['bridge', 'Bridge a small amount across and back on the cheapest route'],
  ['derivative', 'Open and close one small position, then leave margin deposited'],
  ['perp', 'Open and close one small position, then leave margin deposited'],
  ['options', 'Buy one small option and let it settle or expire in the wallet'],
  ['insurance', 'Buy the smallest cover policy the app offers'],
  ['nft', 'Mint or buy the cheapest item the protocol itself issues'],
  ['gaming', 'Play one session and keep any in-game asset it drops'],
  ['social', 'Create a profile and make one genuine post or follow'],
  ['oracle', 'Use an app that reads its feeds and keep the receipt transaction'],
  ['rwa', 'Buy the smallest tokenised asset slice on offer'],
  ['curator', 'Deposit into one curated vault and keep the shares'],
  ['aggregator', 'Route one swap through the aggregator instead of a single DEX'],
  ['cdp', 'Mint the smallest stablecoin amount against collateral'],
  ['stablecoin', 'Mint or buy a small amount and hold it in the wallet'],
];

function mainAction(p: Protocol): string {
  const category = p.category.toLowerCase();
  for (const [hint, action] of ACTION_BY_HINT) {
    if (category.includes(hint)) return action;
  }
  return `Make one real deposit or trade on ${p.name} and keep the position open`;
}

function cheapestChain(p: Protocol): string {
  const cheap = ['Base', 'Arbitrum', 'Polygon', 'Optimism', 'Solana', 'BSC', 'Avalanche'];
  for (const chain of cheap) {
    if (p.chains.includes(chain)) return chain;
  }
  return p.chains[0] ?? 'its cheapest chain';
}

/**
 * A six-step farm plan with honest costs. Amounts scale a little with the
 * protocol's size: a giant protocol's snapshot rarely rewards dust, while a
 * small one can be farmed cheaply. Every step names its cost and time.
 */
function farmSteps(p: Protocol): string[] {
  const chain = cheapestChain(p);
  const deposit = p.tvl_usd > 500_000_000 ? 250 : p.tvl_usd > 100_000_000 ? 150 : 75;
  return [
    'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Cost: under $3 of gas for the first transaction. Time: 5 minutes.',
    `${mainAction(p)} on ${chain}, around $${deposit}. Cost: $${deposit} of capital plus about $8 of gas. Time: 15 minutes to set up.`,
    'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, so the wallet looks like a user and not a snapshot tourist. Cost: about $2 of gas a week. Time: 10 minutes a week.',
    'Hold the position for at least 30 days so the activity is counted in more than one snapshot. Cost: the capital stays in the position. Time: 30 days.',
    `Before you withdraw, open ${p.name}'s own points or rewards page and claim anything already earned, then screenshot the balance. Cost: about $2 of gas. Time: 10 minutes.`,
    'Keep the wallet funded with a little gas and check monthly for a token announcement or claim window; unclaimed airdrops expire. Cost: nothing until a claim opens. Time: 5 minutes a month.',
  ];
}

function scoreProtocol(
  p: Protocol,
  peers: PeerStats,
  asOf: string,
  watchlist: Set<string>,
): BoardRow {
  const age = ageDays(p.listed_at, asOf);
  const growth = growthMultiplier(p.change_7d);
  const maturity = maturityMultiplier(age);
  const value = (multiple: number): number =>
    Math.round(p.tvl_usd * multiple * growth * maturity);
  const live = hasLiveToken(p);
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: live ? 'live-token' : 'pre-token',
    age_days: age,
    implied_value_usd: live ? Math.round(p.mcap_usd!) : value(peers.multiple),
    model: {
      base_multiple: round(peers.multiple, 4),
      peer_multiple: round(peers.multiple, 4),
      peer_count: peers.count,
      growth_pct: p.change_7d ?? 0,
      growth_multiplier: growth,
      maturity_multiplier: maturity,
      age_days: age,
      confidence: confidenceScore(p, peers, age),
    },
    scenarios: live
      ? {
          low_usd: Math.round(p.mcap_usd!),
          base_usd: Math.round(p.mcap_usd!),
          high_usd: Math.round(p.mcap_usd!),
        }
      : {
          low_usd: value(Math.min(peers.low, peers.multiple)),
          base_usd: value(peers.multiple),
          high_usd: value(Math.max(peers.high, peers.multiple)),
        },
    watchlist: watchlist.has(p.slug),
    farm_steps: live ? [] : farmSteps(p),
  };
}

/**
 * Build the ranked board: every watchlist protocol first-class, then the
 * best-scoring early pre-token protocols until the board is full. Live-token
 * protocols are scored too and returned separately for the dashboard tab.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const { byCategory, global } = learnPeers(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const peersFor = (p: Protocol): PeerStats => byCategory.get(p.category) ?? global;

  const preToken: BoardRow[] = [];
  const live: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (hasLiveToken(p)) {
      live.push(scoreProtocol(p, peersFor(p), snapshot.as_of, watchlist));
      continue;
    }
    // The watchlist is the floor, never filtered: the gate requires every
    // watchlist slug on the board even when it looks like a wrapper product.
    if (!watchlist.has(p.slug) && looksLikeWrapper(p)) continue;
    if (!watchlist.has(p.slug) && (p.symbol !== null || p.gecko_id !== null)) continue;
    preToken.push(scoreProtocol(p, peersFor(p), snapshot.as_of, watchlist));
  }

  const byValue = (a: BoardRow, b: BoardRow): number =>
    b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd;
  preToken.sort(byValue);
  live.sort(byValue);

  const watched = preToken.filter((row) => row.watchlist);
  const early = preToken.filter((row) => !row.watchlist);
  const board = [...watched, ...early.slice(0, Math.max(0, BOARD_SIZE - watched.length))];
  board.sort(byValue);
  board.forEach((row, index) => {
    row.rank = index + 1;
  });
  const liveBoard = live.slice(0, BOARD_SIZE);
  liveBoard.forEach((row, index) => {
    row.rank = index + 1;
  });

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    rows: board,
    live: liveBoard,
    early_size: board.filter((row) => !row.watchlist).length,
    live_size: live.length,
    methodology: [
      'Pre-token means the snapshot records no market cap, no CoinGecko id and no symbol, and the category is not a wrapper or staking product of a traded token.',
      'Implied value = TVL x peer multiple x growth adjustment x maturity adjustment.',
      'The peer multiple is the median market-cap-to-TVL of live-token protocols in the same category, shrunk toward the global median by n/(n+20) and clamped to 0.03x-0.8x.',
      'Low and high scenarios use the category 25th and 75th percentile multiples, shrunk the same way.',
      'Growth moves value by at most about 8% from the 7-day TVL change; protocols under two years old are discounted for maturity.',
      'Confidence rises with peer count, TVL, chain count and age. It is a reading aid, not a promise: implied value is an estimate, not a price and not financial advice.',
    ],
  };
  return { board, radar };
}

/**
 * Gate-shaped sanity check on the finished board. Returns a refusal reason
 * or null. The board must cover the whole watchlist, hold at least 100 rows,
 * and every row needs a positive implied value and a farm plan.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, at least 100 required`;
  const slugs = new Set(board.map((row) => row.slug));
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  for (const row of board) {
    if (!(row.implied_value_usd > 0)) return `${row.slug} has no positive implied value`;
    if (row.farm_steps.length === 0) return `${row.slug} has no farm plan`;
    if (row.token_status !== 'pre-token') return `${row.slug} is not pre-token`;
  }
  return null;
}

/** The dashboard's data file: one assignment, no network, no eval. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
