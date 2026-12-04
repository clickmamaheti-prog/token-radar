// Token radar value model (radar-3): a sealed snapshot in, a ranked board out.
//
// The board ranks every protocol in the snapshot that records no token:
// all 40 watchlist slugs plus every other pre-token protocol (342 rows).
// A protocol records no token when its market cap, CoinGecko id and
// symbol are all null.
//
// Implied value is the entry's own claim, computed only from the
// snapshot's figures:
//
//   multiple   = median mcap_usd / tvl_usd over live-token protocols in
//                the same category (mcap > 0, tvl > 0), clamped to
//                [0.05, 1.5]; 0.25 when the category has no live comps
//   growthPct  = clamp(change_7d ?? 0, -60, 120)
//   growthMult = 1 + (growthPct / 100) * 0.5
//   maturity   = 0.6 + min(age_days ?? 365, 1095) / 1095 * 0.4
//   launch     = 0.10 for a non-launch candidate (CEX / bridge / liquid
//                staking / versioned name / exchange prefix / wrapped or
//                staked name, by the house rule), else 1.00
//   implied    = max(1, round(tvl_usd * multiple * growthMult
//                * maturity * launch)), capped at 100_000_000_000_000
//   bear/bull  = implied * 0.5 / implied * 1.5 (capture 0.25 / 0.50 / 0.75
//                as ratios against the 0.50 base)
//
// Radar Score (0-100, one decimal) is a separate quality read on the
// same row and never determines rank. Confidence (integer 0-100) and
// risk flags say how much the row's thin peer set, clamped multiple,
// missing growth or age, and launchability should be trusted. The
// missing_data object only lists fields that are not OBSERVED.
//
// No protocol name is ever special-cased: the same functions score
// every row. All functions here are pure: no I/O, no environment,
// no clock, no randomness.

/** One protocol entry of the sealed snapshot: exactly its ten fields. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  multiple_floor: number;
  multiple_cap: number;
  multiple_fallback: number;
  launchability_discount: number;
  capture_bear: number;
  capture_base: number;
  capture_bull: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  multiple_floor: 0.05,
  multiple_cap: 1.5,
  multiple_fallback: 0.25,
  launchability_discount: 0.1,
  capture_bear: 0.25,
  capture_base: 0.5,
  capture_bull: 0.75,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-3';

/** The hard cap on any implied value, in whole US dollars. */
export const IMPLIED_CAP = 100_000_000_000_000;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A category's peer set: the median mcap / TVL and what it rests on. */
export interface PeerInfo {
  multipleRaw: number | null;
  multipleUsed: number;
  multipleSource: 'category-median' | 'category-median-clamped' | 'fallback-global';
  peerCount: number;
  peerSlugs: string[];
}

/** Whether a protocol is a launch candidate, and why not when it is not. */
export interface LaunchabilityInfo {
  launchability: number;
  exclusionReason: string | null;
}

/** Missing-data status per field; only non-OBSERVED fields are listed. */
export type MissingData = Record<string, string>;

/** One row of board.json: the ranked board's row. */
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
  fdv_bear_usd: number;
  fdv_bull_usd: number;
  radar_score: number;
  confidence: number;
  risk_flags: string[];
  missing_data: MissingData;
  peer_multiple: number;
  peer_multiple_raw: number | null;
  peer_count: number;
  peer_slugs: string[];
  multiple_source: string;
  launchability: number;
  exclusion_reason: string | null;
  model: {
    base_multiple: number;
    multiple_used: number;
    multiple_raw: number | null;
    peer_count: number;
    launchability: number;
    capture_base: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  fdv_bear_usd: number;
  fdv_bull_usd: number;
  radar_score: number;
  confidence: number;
  risk_flags: string[];
  peer_multiple: number;
  peer_multiple_raw: number | null;
  peer_count: number;
  peer_slugs: string[];
  multiple_source: string;
  launchability: number;
  exclusion_reason: string | null;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Clamp `n` into [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** A finite number, else `fallback`. */
function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Days from the civil date (y, m, d) to the epoch, by pure integer math. */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = m > 2 ? m - 3 : m + 9;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Parse a YYYY-MM-DD date into a day count, or null when it is not one. */
function parseDay(text: string | null): number | null {
  if (text === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return daysFromCivil(y, m, d);
}

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  const a = parseDay(asOf);
  const b = parseDay(listedAt);
  if (a === null || b === null) return null;
  return Math.max(0, a - b);
}

/** The median of a sorted ascending list of numbers. */
function medianOf(sorted: number[]): number {
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Slug ascending: the tie-break every sort in this file uses. */
function slugAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A category's peer set: the live-token protocols in that category
 * (mcap > 0, tvl > 0), their median mcap / TVL, the clamped multiple
 * actually used, and up to 3 peer slugs by market cap. Computed from
 * the snapshot at runtime; no protocol is named here.
 */
export function categoryPeers(
  category: string | null,
  snapshot: Snapshot,
  fallback = 0.25,
): PeerInfo {
  if (category === null) {
    return {
      multipleRaw: null,
      multipleUsed: fallback,
      multipleSource: 'fallback-global',
      peerCount: 0,
      peerSlugs: [],
    };
  }
  const comps: SnapshotProtocol[] = [];
  for (const p of snapshot.protocols) {
    if (p.category !== category) continue;
    if ((p.mcap_usd ?? 0) <= 0 || p.tvl_usd <= 0) continue;
    comps.push(p);
  }
  if (comps.length === 0) {
    return {
      multipleRaw: null,
      multipleUsed: fallback,
      multipleSource: 'fallback-global',
      peerCount: 0,
      peerSlugs: [],
    };
  }
  const ratios = comps.map((p) => p.mcap_usd! / p.tvl_usd);
  ratios.sort((a, b) => a - b);
  const raw = medianOf(ratios);
  const used = clamp(raw, 0.05, 1.5);
  const sortedComps = comps
    .slice()
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || slugAsc(a.slug, b.slug));
  return {
    multipleRaw: raw,
    multipleUsed: used,
    multipleSource:
      raw < 0.05 || raw > 1.5 ? 'category-median-clamped' : 'category-median',
    peerCount: comps.length,
    peerSlugs: sortedComps.slice(0, 3).map((p) => p.slug),
  };
}

/**
 * A category's multiple: the median mcap / TVL over the snapshot's
 * live-token protocols in that category (mcap > 0, tvl > 0), clamped
 * to [0.05, 1.5]. `fallback` (0.25) when the category has no live comps.
 * Computed from the snapshot at runtime; no protocol is named here.
 */
export function categoryMultiple(
  category: string | null,
  snapshot: Snapshot,
  fallback = 0.25,
): number {
  return categoryPeers(category, snapshot, fallback).multipleUsed;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories whose rows are not launch candidates, by the house rule. */
const NON_LAUNCH_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** Exchange names that mark a protocol as an exchange product, not a launch. */
const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

/** A version marker at the end of a name: " V2", " v12", " 2.0". */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking anywhere in a name. */
const WRAPPED_STAKED_NAME = /\b(wrapped|staked|staking)\b/i;

/**
 * Launchability: 0.10 when the house rule says the protocol is not a
 * launch candidate (its token already trades, it is a wrapped or
 * bridged representation, or it is another version of a live pool),
 * else 1.00. The exclusion reason is the first matching signal in
 * the fixed order CEX, BRIDGE, LIQUID_STAKING, VERSIONED_NAME,
 * EXCHANGE_PREFIX, WRAPPED_STAKED_NAME.
 */
export function launchabilityFor(p: SnapshotProtocol): LaunchabilityInfo {
  const category = p.category;
  if (category === 'CEX') {
    return { launchability: 0.1, exclusionReason: 'CEX' };
  }
  if (category === 'Bridge' || category === 'Canonical Bridge') {
    return { launchability: 0.1, exclusionReason: 'BRIDGE' };
  }
  if (
    category === 'Liquid Staking' ||
    category === 'Liquid Restaking' ||
    category === 'Restaked BTC'
  ) {
    return { launchability: 0.1, exclusionReason: 'LIQUID_STAKING' };
  }
  if (VERSIONED_NAME.test(p.name)) {
    return { launchability: 0.1, exclusionReason: 'VERSIONED_NAME' };
  }
  for (const prefix of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(prefix)) {
      return { launchability: 0.1, exclusionReason: 'EXCHANGE_PREFIX' };
    }
  }
  if (WRAPPED_STAKED_NAME.test(p.name)) {
    return { launchability: 0.1, exclusionReason: 'WRAPPED_STAKED_NAME' };
  }
  return { launchability: 1, exclusionReason: null };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  snapshot?: Snapshot,
): {
  implied: number;
  fdvBear: number;
  fdvBull: number;
  baseMultiple: number;
  multipleUsed: number;
  multipleRaw: number | null;
  multipleSource: string;
  peerCount: number;
  peerSlugs: string[];
  launchability: number;
  exclusionReason: string | null;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const peers =
    snapshot === undefined
      ? {
          multipleRaw: null,
          multipleUsed: model.multiple_fallback,
          multipleSource: 'fallback-global' as const,
          peerCount: 0,
          peerSlugs: [] as string[],
        }
      : categoryPeers(protocol.category, snapshot, model.multiple_fallback);
  const launch = launchabilityFor(protocol);
  const growthPct = clamp(
    finiteOr(protocol.change_7d, 0),
    model.growth_floor,
    model.growth_cap,
  );
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) *
      model.maturity_range;
  const baseValue =
    protocol.tvl_usd *
    peers.multipleUsed *
    growthMult *
    maturityMult *
    launch.launchability;
  const implied = Math.min(
    IMPLIED_CAP,
    Math.max(1, Math.round(baseValue)),
  );
  const fdvBear = Math.max(
    1,
    Math.round(implied * (model.capture_bear / model.capture_base)),
  );
  const fdvBull = Math.min(
    IMPLIED_CAP,
    Math.max(1, Math.round(implied * (model.capture_bull / model.capture_base))),
  );
  return {
    implied,
    fdvBear,
    fdvBull,
    baseMultiple: peers.multipleUsed,
    multipleUsed: peers.multipleUsed,
    multipleRaw: peers.multipleRaw,
    multipleSource: peers.multipleSource,
    peerCount: peers.peerCount,
    peerSlugs: peers.peerSlugs,
    launchability: launch.launchability,
    exclusionReason: launch.exclusionReason,
    growthPct,
    growthMult,
    maturityMult,
    age,
  };
}

/**
 * Radar Score (0-100, one decimal): value (log implied, 35), growth
 * (20), maturity (15), peer quality (15), launchability (15). A
 * quality read on the row; it never determines rank.
 */
export function radarScore(
  fdvBase: number,
  minLog10: number,
  maxLog10: number,
  growthPct: number,
  ageForModel: number,
  peerCount: number,
  launchability: number,
): number {
  const value =
    maxLog10 === minLog10
      ? 35 / 2
      : (35 * (Math.log10(fdvBase) - minLog10)) / (maxLog10 - minLog10);
  const growth = (20 * (growthPct + 60)) / 180;
  const maturity = (15 * Math.min(ageForModel, 1095)) / 1095;
  const peer =
    peerCount >= 10 ? 15 : peerCount >= 5 ? 12 : peerCount >= 2 ? 8 : peerCount === 1 ? 4 : 0;
  const launch = launchability === 1 ? 15 : 2;
  return Math.round((value + growth + maturity + peer + launch) * 10) / 10;
}

/** Confidence (integer 0-100): 100 minus the penalties for thin or missing evidence. */
export function confidenceFor(
  protocol: SnapshotProtocol,
  peerCount: number,
  multipleRaw: number | null,
  launchability: number,
  age: number | null,
): number {
  let confidence = 100;
  if (peerCount === 0) confidence -= 25;
  else if (peerCount === 1) confidence -= 20;
  else if (peerCount <= 4) confidence -= 10;
  else if (peerCount <= 9) confidence -= 5;
  if (multipleRaw !== null && (multipleRaw < 0.05 || multipleRaw > 1.5)) {
    confidence -= 10;
  }
  if (protocol.change_7d === null) confidence -= 10;
  if (
    protocol.change_7d !== null &&
    (protocol.change_7d < -60 || protocol.change_7d > 120)
  ) {
    confidence -= 5;
  }
  if (protocol.listed_at === null) confidence -= 10;
  if (age !== null && age < 30) confidence -= 10;
  else if (age !== null && age < 90) confidence -= 5;
  if (launchability === 0.1) confidence -= 25;
  return Math.max(5, Math.min(100, confidence));
}

/**
 * Risk flags, in the fixed order: non-launch candidate, peer set,
 * clamped multiple, growth, TVL move, age. Only the flags whose
 * trigger holds are listed.
 */
export function riskFlagsFor(
  protocol: SnapshotProtocol,
  peerCount: number,
  multipleRaw: number | null,
  launchability: number,
  age: number | null,
): string[] {
  const flags: string[] = [];
  if (launchability === 0.1) flags.push('NON_LAUNCH_CANDIDATE');
  if (peerCount === 0) flags.push('PEER_SET_NONE');
  if (peerCount === 1 || peerCount === 2) flags.push('PEER_SET_THIN');
  if (multipleRaw !== null && (multipleRaw < 0.05 || multipleRaw > 1.5)) {
    flags.push('MULTIPLE_CLAMPED');
  }
  if (protocol.change_7d === null) flags.push('GROWTH_MISSING');
  if (
    protocol.change_7d !== null &&
    (protocol.change_7d < -60 || protocol.change_7d > 120)
  ) {
    flags.push('GROWTH_CLAMPED');
  }
  if (protocol.change_7d !== null && protocol.change_7d >= 50) {
    flags.push('TVL_SPIKE_7D');
  }
  if (protocol.change_7d !== null && protocol.change_7d <= -40) {
    flags.push('TVL_DROP_7D');
  }
  if (protocol.listed_at === null) flags.push('AGE_UNKNOWN');
  if (age !== null && age < 30) flags.push('AGE_UNDER_30D');
  return flags;
}

/**
 * Missing-data status: only fields that are not OBSERVED are listed.
 * mcap_usd / gecko_id / symbol are NOT_APPLICABLE on every board row
 * (pre-token by definition); the six fields the snapshot never
 * carries are FIELD_ABSENT on every row. STALE is never used.
 */
export function missingDataFor(p: SnapshotProtocol): MissingData {
  const missing: MissingData = {
    mcap_usd: 'NOT_APPLICABLE',
    gecko_id: 'NOT_APPLICABLE',
    symbol: 'NOT_APPLICABLE',
    fees_365d: 'FIELD_ABSENT',
    revenue_365d: 'FIELD_ABSENT',
    earnings_365d: 'FIELD_ABSENT',
    token_holder_revenue_365d: 'FIELD_ABSENT',
    active_users: 'FIELD_ABSENT',
    total_users: 'FIELD_ABSENT',
  };
  if (p.change_7d === null) missing.change_7d = 'MISSING';
  if (p.listed_at === null) missing.listed_at = 'MISSING';
  return missing;
}

/** The headline sentence's figures: watchlist size, board size, early rows, live rows. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/**
 * The protocols the board ranks, strongest first, with ranks 1..n:
 * every pre-token protocol in the snapshot (the 40 watchlist slugs
 * plus all 302 other pre-token protocols), scored by implied value.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const scored = snapshot.protocols
    .filter((p) => isPreToken(p))
    .map((p) => {
      const v = impliedValue(p, snapshot.as_of, model, snapshot);
      return { p, ...v };
    });
  // Radar Score needs the board's log10 range first (two passes).
  const logValues = scored.map((s) => Math.log10(s.implied));
  const minLog10 = Math.min(...logValues);
  const maxLog10 = Math.max(...logValues);
  scored.sort((a, b) => b.implied - a.implied || slugAsc(a.p.slug, b.p.slug));
  return scored.map((s, i) => {
    const ageForModel = s.age ?? model.unknown_age_days;
    const score = radarScore(
      s.implied,
      minLog10,
      maxLog10,
      s.growthPct,
      ageForModel,
      s.peerCount,
      s.launchability,
    );
    return {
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
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      fdv_bear_usd: s.fdvBear,
      fdv_bull_usd: s.fdvBull,
      radar_score: score,
      confidence: confidenceFor(s.p, s.peerCount, s.multipleRaw, s.launchability, s.age),
      risk_flags: riskFlagsFor(s.p, s.peerCount, s.multipleRaw, s.launchability, s.age),
      missing_data: missingDataFor(s.p),
      peer_multiple: s.multipleUsed,
      peer_multiple_raw: s.multipleRaw,
      peer_count: s.peerCount,
      peer_slugs: s.peerSlugs,
      multiple_source: s.multipleSource,
      launchability: s.launchability,
      exclusion_reason: s.exclusionReason,
      model: {
        base_multiple: round4(s.multipleUsed),
        multiple_used: round4(s.multipleUsed),
        multiple_raw: s.multipleRaw === null ? null : round4(s.multipleRaw),
        peer_count: s.peerCount,
        launchability: s.launchability,
        capture_base: model.capture_base,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 597)}...`;
  if (s.length < 20) s = `${s} Keep the position open and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. No protocol name is special-cased. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and leave the deposit earning.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('farm') || c.includes('leveraged')) {
    return `Add $${capital} of liquidity to ${name}'s largest pool on ${chain} and leave it staked.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC into ${chain} through ${name}, then put the bridged funds to work in its app.`;
  }
  if (c.includes('stak') || c.includes('restak')) {
    return `Stake $${capital} of the chain's staking asset through ${name} and hold on to the receipt token.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  }
  if (c.includes('prediction')) {
    return `Fund your account with $${capital} on ${name} and take one market position you have researched.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and hold the vault shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or hold $${capital} of the stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the yield-bearing asset on ${name} on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a
 * time. The plan is derived from the protocol's own record (category,
 * chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: 'Set up a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline on paper.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital plus about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: 'Do one qualifying action every week, such as a deposit, a borrow, a swap, or a vote in the protocol.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity shows up in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only through the link it publishes, and never pay anyone to claim for you.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet address, the dates, and every transaction hash in a farm log so you can repeat the position or unwind it cleanly.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => (p.mcap_usd ?? 0) > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || slugAsc(a.slug, b.slug))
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

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    fdv_bear_usd: row.fdv_bear_usd,
    fdv_bull_usd: row.fdv_bull_usd,
    radar_score: row.radar_score,
    confidence: row.confidence,
    risk_flags: row.risk_flags,
    peer_multiple: row.peer_multiple,
    peer_multiple_raw: row.peer_multiple_raw,
    peer_count: row.peer_count,
    peer_slugs: row.peer_slugs,
    multiple_source: row.multiple_source,
    launchability: row.launchability,
    exclusion_reason: row.exclusion_reason,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) {
    throw new SnapshotError('snapshot.json has no protocols array');
  }
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains)
        ? p.chains.filter((c): c is string => typeof c === 'string')
        : [],
      tvl_usd: p.tvl_usd,
      change_7d:
        typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd:
        typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (
    board.length >= 2 &&
    board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd
  ) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.implied_value_usd > IMPLIED_CAP) return `${r.slug} has implied value above the cap`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
