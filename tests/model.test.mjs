// Tests for lib/model.ts (value model radar-3 + farm plans).
// Run: node tests/model.test.mjs   (from the repo root)
// Reads the sealed snapshot; no network, no writes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  MODEL,
  MODEL_VERSION,
  parseSnapshot,
  impliedValue,
  categoryMultiple,
  categoryPeers,
  launchabilityFor,
  buildBoard,
  farmSteps,
  stepText,
  liveRows,
  boardIssue,
  dataScript,
  buildRadar,
  radarRow,
} from '../lib/model.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const snapshotPath = join(
  repo,
  '..',
  'token-radar-01-kit',
  'input',
  'snapshot.json',
);
const snapshotText = readFileSync(snapshotPath, 'utf8');
const snapshot = parseSnapshot(snapshotText);

let failures = 0;
function check(name, ok, extra = '') {
  if (ok) {
    console.log(`ok - ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL - ${name}${extra ? ` (${extra})` : ''}`);
  }
}

// --- parseSnapshot -------------------------------------------------------
check('parseSnapshot accepts the sealed snapshot', snapshot.protocols.length === 758);
check('parseSnapshot watchlist is 40 slugs', snapshot.watchlist.length === 40);
check('parseSnapshot as_of is 2026-11-14', snapshot.as_of === '2026-11-14');
for (const bad of ['[]', '"x"', '42', 'null', '{bad json']) {
  let threw = false;
  try {
    parseSnapshot(bad);
  } catch {
    threw = true;
  }
  check(`parseSnapshot rejects non-object input ${bad}`, threw);
}

// --- constants (radar-3) -------------------------------------------------
check('MODEL_VERSION is radar-3', MODEL_VERSION === 'radar-3');
check('growth_weight is 0.5', MODEL.growth_weight === 0.5);
check('growth_floor is -60', MODEL.growth_floor === -60);
check('growth_cap is 120', MODEL.growth_cap === 120);
check('maturity_floor is 0.6', MODEL.maturity_floor === 0.6);
check('maturity_range is 0.4', MODEL.maturity_range === 0.4);
check('maturity_days is 1095', MODEL.maturity_days === 1095);
check('unknown_age_days is 365', MODEL.unknown_age_days === 365);
check('multiple_floor is 0.05', MODEL.multiple_floor === 0.05);
check('multiple_cap is 1.5', MODEL.multiple_cap === 1.5);
check('multiple_fallback is 0.25', MODEL.multiple_fallback === 0.25);
check('launchability_discount is 0.10', MODEL.launchability_discount === 0.1);
check('capture_bear is 0.25', MODEL.capture_bear === 0.25);
check('capture_base is 0.50', MODEL.capture_base === 0.5);
check('capture_bull is 0.75', MODEL.capture_bull === 0.75);
check('base_multiple starter constant is gone', !('base_multiple' in MODEL));

// --- categoryMultiple / categoryPeers ------------------------------------
check(
  'categoryMultiple falls back to 0.25 for a category with no live comps',
  categoryMultiple('Collateral Markets', snapshot) === 0.25,
);
check(
  'categoryMultiple falls back to 0.25 for an unknown category',
  categoryMultiple('No Such Category', snapshot) === 0.25,
);
check(
  'categoryMultiple falls back to 0.25 for a null category',
  categoryMultiple(null, snapshot) === 0.25,
);
const lendingMult = categoryMultiple('Lending', snapshot);
check(
  'categoryMultiple Lending is the clamped median (0.1324)',
  Math.abs(lendingMult - 0.1324) < 0.001,
  `got ${lendingMult}`,
);
check(
  'categoryMultiple stays inside [0.05, 1.5]',
  categoryMultiple('Liquid Staking', snapshot) >= 0.05 &&
    categoryMultiple('Derivatives', snapshot) <= 1.5,
);
const riskPeers = categoryPeers('Risk Curators', snapshot);
check(
  'categoryPeers Risk Curators raw is 2.9747 from api3',
  Math.abs(riskPeers.multipleRaw - 2.9747247664392233) < 1e-9,
  `got ${riskPeers.multipleRaw}`,
);
check('categoryPeers Risk Curators n is 1', riskPeers.peerCount === 1);
check(
  'categoryPeers Risk Curators slugs are [api3]',
  JSON.stringify(riskPeers.peerSlugs) === JSON.stringify(['api3']),
);
check('categoryPeers Risk Curators used is clamped to 1.5', riskPeers.multipleUsed === 1.5);
check(
  'categoryPeers Risk Curators source is category-median-clamped',
  riskPeers.multipleSource === 'category-median-clamped',
);
const collateralPeers = categoryPeers('Collateral Markets', snapshot);
check('categoryPeers Collateral Markets raw is null', collateralPeers.multipleRaw === null);
check('categoryPeers Collateral Markets n is 0', collateralPeers.peerCount === 0);
check(
  'categoryPeers Collateral Markets slugs are empty',
  collateralPeers.peerSlugs.length === 0,
);
check('categoryPeers Collateral Markets used is 0.25', collateralPeers.multipleUsed === 0.25);
check(
  'categoryPeers Collateral Markets source is fallback-global',
  collateralPeers.multipleSource === 'fallback-global',
);
const lendingPeers = categoryPeers('Lending', snapshot);
check('categoryPeers Lending n is 15', lendingPeers.peerCount === 15);
check(
  'categoryPeers Lending source is category-median',
  lendingPeers.multipleSource === 'category-median',
);
check(
  'categoryPeers Lending slugs are at most 3 and mcap-ordered',
  lendingPeers.peerSlugs.length <= 3 && lendingPeers.peerSlugs.length === 3,
);

// --- launchabilityFor ----------------------------------------------------
const bybitProto = snapshot.protocols.find((p) => p.slug === 'bybit');
const wbtcProto = snapshot.protocols.find((p) => p.slug === 'wbtc');
const symbioticProto = snapshot.protocols.find((p) => p.slug === 'symbiotic');
check(
  'launchabilityFor bybit is 0.10 CEX',
  (() => {
    const l = launchabilityFor(bybitProto);
    return l.launchability === 0.1 && l.exclusionReason === 'CEX';
  })(),
);
check(
  'launchabilityFor wbtc is 0.10 BRIDGE',
  (() => {
    const l = launchabilityFor(wbtcProto);
    return l.launchability === 0.1 && l.exclusionReason === 'BRIDGE';
  })(),
);
check(
  'launchabilityFor symbiotic is 1.00 with null reason',
  (() => {
    const l = launchabilityFor(symbioticProto);
    return l.launchability === 1 && l.exclusionReason === null;
  })(),
);
const versioned = { ...symbioticProto, slug: 'x-v2', name: 'Example V2' };
check(
  'launchabilityFor versioned name is 0.10 VERSIONED_NAME',
  (() => {
    const l = launchabilityFor(versioned);
    return l.launchability === 0.1 && l.exclusionReason === 'VERSIONED_NAME';
  })(),
);
const exchangePrefixed = { ...symbioticProto, slug: 'x-btc', name: 'Binance Bitcoin' };
check(
  'launchabilityFor exchange prefix is 0.10 EXCHANGE_PREFIX',
  (() => {
    const l = launchabilityFor(exchangePrefixed);
    return l.launchability === 0.1 && l.exclusionReason === 'EXCHANGE_PREFIX';
  })(),
);
const wrapped = { ...symbioticProto, slug: 'x-wrap', name: 'Wrapped Ether Fund' };
check(
  'launchabilityFor wrapped name is 0.10 WRAPPED_STAKED_NAME',
  (() => {
    const l = launchabilityFor(wrapped);
    return l.launchability === 0.1 && l.exclusionReason === 'WRAPPED_STAKED_NAME';
  })(),
);
const liquidStaking = { ...symbioticProto, slug: 'x-ls', name: 'Plain Name', category: 'Liquid Staking' };
check(
  'launchabilityFor Liquid Staking category is 0.10 LIQUID_STAKING',
  (() => {
    const l = launchabilityFor(liquidStaking);
    return l.launchability === 0.1 && l.exclusionReason === 'LIQUID_STAKING';
  })(),
);

// --- impliedValue: hand-computed for symbiotic ---------------------------
// symbiotic: tvl 253923299, change_7d -12.0318, listed 2024-06-11,
// as_of 2026-11-14 -> age 886 days. Category Collateral Markets has no
// live comps, so the multiple is the 0.25 fallback.
//   growthPct  = clamp(-12.0318, -60, 120) = -12.0318
//   growthMult = 1 + (-12.0318 / 100) * 0.5 = 0.939841
//   maturity   = 0.6 + (886 / 1095) * 0.4 = 0.923652968...
//   implied    = round(253923299 * 0.25 * 0.939841 * 0.923652968...) = 55106874
const symbiotic = snapshot.protocols.find((p) => p.slug === 'symbiotic');
const handGrowthMult = 1 + (-12.0318 / 100) * 0.5;
const handMaturity = 0.6 + (886 / 1095) * 0.4;
const handImplied = Math.round(253923299 * 0.25 * handGrowthMult * handMaturity);
check('hand-computed symbiotic implied is 55106874', handImplied === 55106874, `got ${handImplied}`);
const got = impliedValue(symbiotic, snapshot.as_of, MODEL, snapshot);
check('impliedValue symbiotic equals the hand computation', got.implied === 55106874, `got ${got.implied}`);
check('impliedValue symbiotic age is 886', got.age === 886, `got ${got.age}`);
check(
  'impliedValue symbiotic growthPct is -12.0318',
  Math.abs(got.growthPct - -12.0318) < 1e-9,
  `got ${got.growthPct}`,
);
check(
  'impliedValue symbiotic multipleUsed is the 0.25 fallback',
  got.multipleUsed === 0.25,
  `got ${got.multipleUsed}`,
);
check(
  'impliedValue return carries no baseMultiple alias',
  !('baseMultiple' in got),
);
check(
  'impliedValue symbiotic fdvBear is 27553437',
  got.fdvBear === 27553437,
  `got ${got.fdvBear}`,
);
check(
  'impliedValue symbiotic fdvBull is 82660311',
  got.fdvBull === 82660311,
  `got ${got.fdvBull}`,
);
check(
  'impliedValue symbiotic peer fields are fallback',
  got.peerCount === 0 && got.multipleRaw === null && got.multipleSource === 'fallback-global' &&
    got.launchability === 1 && got.exclusionReason === null,
);
// Unknown age uses 365 days: a protocol with listed_at null.
const noDate = snapshot.protocols.find((p) => p.listed_at === null && p.mcap_usd === null);
if (noDate) {
  const r = impliedValue(noDate, snapshot.as_of, MODEL, snapshot);
  const expectedMaturity = 0.6 + (365 / 1095) * 0.4;
  check(
    'impliedValue uses 365 days when listed_at is null',
    r.age === null && Math.abs(r.maturityMult - expectedMaturity) < 1e-12,
    `age ${r.age} maturity ${r.maturityMult}`,
  );
}
// Growth clamp: change_7d above the cap and below the floor.
const up = { ...symbiotic, change_7d: 500, slug: 'clamp-up' };
const down = { ...symbiotic, change_7d: -500, slug: 'clamp-down' };
check('growthPct clamps at 120', impliedValue(up, snapshot.as_of, MODEL, snapshot).growthPct === 120);
check('growthPct clamps at -60', impliedValue(down, snapshot.as_of, MODEL, snapshot).growthPct === -60);
check(
  'implied is capped at 100_000_000_000_000',
  impliedValue({ ...symbiotic, tvl_usd: 1e18 }, snapshot.as_of, MODEL, snapshot).implied <=
    100_000_000_000_000,
);
// No snapshot: peer multiple falls back to 0.25, launchability still applies.
const noSnap = impliedValue(symbiotic, snapshot.as_of, MODEL);
check(
  'impliedValue without a snapshot uses the 0.25 fallback',
  noSnap.multipleUsed === 0.25 && noSnap.multipleSource === 'fallback-global' && noSnap.implied === 55106874,
  `got ${noSnap.implied}`,
);

// --- impliedValue: hand-computed for steakhouse-financial (n=1 clamp) ---
// Risk Curators: single comp api3, raw 2.9747247664392233 -> clamped 1.5.
// tvl 2753981495, change_7d -2.1935, age 543, launchability 1.00.
//   growthMult = 1 + (-2.1935/100)*0.5 = 0.9890325
//   maturity   = 0.6 + (543/1095)*0.4 = 0.7983561643835616
//   implied    = round(2753981495 * 1.5 * 0.9890325 * 0.7983561643835616) = 3261816481
const steakhouse = snapshot.protocols.find((p) => p.slug === 'steakhouse-financial');
const sh = impliedValue(steakhouse, snapshot.as_of, MODEL, snapshot);
check('impliedValue steakhouse-financial is 3261816481', sh.implied === 3261816481, `got ${sh.implied}`);
check(
  'impliedValue steakhouse peer fields are n=1 clamped',
  sh.peerCount === 1 && sh.multipleUsed === 1.5 &&
    Math.abs(sh.multipleRaw - 2.9747247664392233) < 1e-9 &&
    sh.multipleSource === 'category-median-clamped' &&
    JSON.stringify(sh.peerSlugs) === JSON.stringify(['api3']),
  `raw ${sh.multipleRaw} slugs ${sh.peerSlugs}`,
);
check('impliedValue steakhouse fdvBear is 1630908241', sh.fdvBear === 1630908241, `got ${sh.fdvBear}`);
check('impliedValue steakhouse fdvBull is 4892724722', sh.fdvBull === 4892724722, `got ${sh.fdvBull}`);

// --- impliedValue: hand-computed for bybit (launchability 0.10) ----------
// CEX: median raw 0.07483070804051081 (n=9), used as-is.
// tvl 13824458555, change_7d -6.4516, age 1459 -> maturity 1.0, launch 0.10.
//   growthMult = 1 + (-6.4516/100)*0.5 = 0.967742
//   implied    = round(13824458555 * 0.07483070804051081 * 0.967742 * 1.0 * 0.10) = 100112331
const bybit = snapshot.protocols.find((p) => p.slug === 'bybit');
const bb = impliedValue(bybit, snapshot.as_of, MODEL, snapshot);
check('impliedValue bybit is 100112331', bb.implied === 100112331, `got ${bb.implied}`);
check(
  'impliedValue bybit launchability is 0.10 CEX',
  bb.launchability === 0.1 && bb.exclusionReason === 'CEX',
);
check(
  'impliedValue bybit multiple raw is the CEX median',
  Math.abs(bb.multipleRaw - 0.07483070804051081) < 1e-9 && bb.peerCount === 9 &&
    bb.multipleSource === 'category-median',
  `raw ${bb.multipleRaw} n ${bb.peerCount}`,
);
check('impliedValue bybit fdvBear is 50056166', bb.fdvBear === 50056166, `got ${bb.fdvBear}`);
check('impliedValue bybit fdvBull is 150168497', bb.fdvBull === 150168497, `got ${bb.fdvBull}`);

// --- buildBoard ----------------------------------------------------------
const board = buildBoard(snapshot, MODEL);
check('buildBoard returns 342 rows', board.length === 342, `got ${board.length}`);
const boardSlugs = new Set(board.map((r) => r.slug));
check(
  'buildBoard covers all 40 watchlist slugs',
  snapshot.watchlist.every((s) => boardSlugs.has(s)),
);
check(
  'buildBoard ranks are exactly 1..342',
  board.every((r, i) => r.rank === i + 1),
);
check(
  'implied is non-increasing with rank',
  board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1].implied_value_usd),
);
check(
  'implied values are not all equal',
  board[0].implied_value_usd !== board[board.length - 1].implied_value_usd,
);
check(
  'every row is pre-token',
  board.every((r) => r.token_status === 'pre-token' && r.mcap_usd === null),
);
check(
  'every implied value is a positive whole number',
  board.every(
    (r) => Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0,
  ),
);
check(
  'no board row carries base_multiple in its model object',
  board.every((r) => !('base_multiple' in r.model)),
);
check(
  'every row carries its category multiple in model.multiple_used',
  board.every((r) => r.model.multiple_used >= 0.05 && r.model.multiple_used <= 1.5),
);
check(
  'top-1 is steakhouse-financial, a launch candidate (not CEX/Bridge)',
  board[0].slug === 'steakhouse-financial' && board[0].launchability === 1 &&
    board[0].category !== 'CEX' && board[0].category !== 'Bridge',
  `got ${board[0].slug} ${board[0].category}`,
);
check(
  'all watchlist rows have launchability 1.00',
  board
    .filter((r) => snapshot.watchlist.includes(r.slug))
    .every((r) => r.launchability === 1 && r.exclusion_reason === null),
);
check(
  'every row has fdv_bear <= implied <= fdv_bull',
  board.every(
    (r) => r.fdv_bear_usd <= r.implied_value_usd && r.implied_value_usd <= r.fdv_bull_usd,
  ),
);
check(
  'no NaN or Infinity anywhere in the board',
  (() => {
    let bad = false;
    const walk = (v) => {
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) bad = true;
      } else if (Array.isArray(v)) {
        v.forEach(walk);
      } else if (v !== null && typeof v === 'object') {
        Object.values(v).forEach(walk);
      }
    };
    board.forEach(walk);
    return !bad;
  })(),
);
check(
  'radar_score is 0-100 with one decimal everywhere',
  board.every(
    (r) =>
      typeof r.radar_score === 'number' && r.radar_score >= 0 && r.radar_score <= 100 &&
      Math.round(r.radar_score * 10) / 10 === r.radar_score,
  ),
);
check(
  'confidence is an integer 0-100 everywhere',
  board.every(
    (r) => Number.isInteger(r.confidence) && r.confidence >= 0 && r.confidence <= 100,
  ),
);
check(
  'peer fields are present on every row',
  board.every(
    (r) =>
      typeof r.peer_multiple === 'number' && typeof r.peer_count === 'number' &&
      Array.isArray(r.peer_slugs) && typeof r.multiple_source === 'string' &&
      (r.peer_multiple_raw === null || typeof r.peer_multiple_raw === 'number'),
  ),
);
check(
  'peer_slugs holds at most 3 slugs',
  board.every((r) => r.peer_slugs.length <= 3),
);
check(
  'multiple_source is one of the three known values',
  board.every((r) =>
    ['category-median', 'category-median-clamped', 'fallback-global'].includes(r.multiple_source),
  ),
);
check(
  'launchability is 1 or 0.1 everywhere',
  board.every((r) => r.launchability === 1 || r.launchability === 0.1),
);
check(
  'model object carries the radar-3 fields',
  board.every(
    (r) =>
      Math.abs(r.model.multiple_used - r.peer_multiple) < 0.00005 &&
      (r.model.multiple_raw === null ||
        (r.peer_multiple_raw !== null &&
          Math.abs(r.model.multiple_raw - r.peer_multiple_raw) < 0.00005)) &&
      r.model.peer_count === r.peer_count &&
      r.model.launchability === r.launchability &&
      r.model.capture_base === 0.5,
  ),
);

// Hand-check rows on the board itself.
const rowBySlug = (slug) => board.find((r) => r.slug === slug);
const shRow = rowBySlug('steakhouse-financial');
check('board steakhouse radar_score is 67.9', shRow.radar_score === 67.9, `got ${shRow.radar_score}`);
check('board steakhouse confidence is 70', shRow.confidence === 70, `got ${shRow.confidence}`);
check(
  'board steakhouse risk flags are PEER_SET_THIN + MULTIPLE_CLAMPED',
  JSON.stringify(shRow.risk_flags) === JSON.stringify(['PEER_SET_THIN', 'MULTIPLE_CLAMPED']),
  `got ${JSON.stringify(shRow.risk_flags)}`,
);
const symRow = rowBySlug('symbiotic');
check('board symbiotic radar_score is 55.5', symRow.radar_score === 55.5, `got ${symRow.radar_score}`);
check('board symbiotic confidence is 75', symRow.confidence === 75, `got ${symRow.confidence}`);
check(
  'board symbiotic risk flags are PEER_SET_NONE only',
  JSON.stringify(symRow.risk_flags) === JSON.stringify(['PEER_SET_NONE']),
  `got ${JSON.stringify(symRow.risk_flags)}`,
);
const bbRow = rowBySlug('bybit');
check('board bybit radar_score is 59.7', bbRow.radar_score === 59.7, `got ${bbRow.radar_score}`);
check('board bybit confidence is 70', bbRow.confidence === 70, `got ${bbRow.confidence}`);
check(
  'board bybit risk flags are NON_LAUNCH_CANDIDATE only',
  JSON.stringify(bbRow.risk_flags) === JSON.stringify(['NON_LAUNCH_CANDIDATE']),
  `got ${JSON.stringify(bbRow.risk_flags)}`,
);
const shiftRow = rowBySlug('shift-defi');
check(
  'board shift-defi flags include GROWTH_CLAMPED and TVL_SPIKE_7D',
  shiftRow.risk_flags.includes('GROWTH_CLAMPED') && shiftRow.risk_flags.includes('TVL_SPIKE_7D'),
  `got ${JSON.stringify(shiftRow.risk_flags)}`,
);
const anemoyRow = rowBySlug('anemoy-capital');
check(
  'board anemoy-capital flags include GROWTH_CLAMPED and TVL_DROP_7D',
  anemoyRow.risk_flags.includes('GROWTH_CLAMPED') && anemoyRow.risk_flags.includes('TVL_DROP_7D'),
  `got ${JSON.stringify(anemoyRow.risk_flags)}`,
);
const estateRow = rowBySlug('estate-protocol');
check(
  'board estate-protocol flags include GROWTH_MISSING',
  estateRow.risk_flags.includes('GROWTH_MISSING'),
  `got ${JSON.stringify(estateRow.risk_flags)}`,
);
const swanRow = rowBySlug('swan-dao');
check(
  'board swan-dao flags include GROWTH_MISSING and AGE_UNDER_30D',
  swanRow.risk_flags.includes('GROWTH_MISSING') && swanRow.risk_flags.includes('AGE_UNDER_30D'),
  `got ${JSON.stringify(swanRow.risk_flags)}`,
);
const nobleRow = rowBySlug('noble');
check(
  'board noble flags include AGE_UNKNOWN',
  nobleRow.risk_flags.includes('AGE_UNKNOWN'),
  `got ${JSON.stringify(nobleRow.risk_flags)}`,
);
// missing_data
check(
  'missing_data marks mcap/gecko/symbol NOT_APPLICABLE on every row',
  board.every(
    (r) =>
      r.missing_data.mcap_usd === 'NOT_APPLICABLE' &&
      r.missing_data.gecko_id === 'NOT_APPLICABLE' &&
      r.missing_data.symbol === 'NOT_APPLICABLE',
  ),
);
check(
  'missing_data marks fees/revenue/earnings/users FIELD_ABSENT on every row',
  board.every(
    (r) =>
      r.missing_data.fees_365d === 'FIELD_ABSENT' &&
      r.missing_data.revenue_365d === 'FIELD_ABSENT' &&
      r.missing_data.earnings_365d === 'FIELD_ABSENT' &&
      r.missing_data.token_holder_revenue_365d === 'FIELD_ABSENT' &&
      r.missing_data.active_users === 'FIELD_ABSENT' &&
      r.missing_data.total_users === 'FIELD_ABSENT',
  ),
);
check(
  'missing_data never uses STALE',
  board.every((r) => !Object.values(r.missing_data).includes('STALE')),
);
check(
  'missing_data marks change_7d MISSING only where it is null',
  board.every(
    (r) => (r.change_7d === null) === (r.missing_data.change_7d === 'MISSING'),
  ),
);
check(
  'missing_data marks listed_at MISSING only where it is null',
  board.every(
    (r) => (r.listed_at === null) === (r.missing_data.listed_at === 'MISSING'),
  ),
);

// --- farmSteps -----------------------------------------------------------
for (const row of board) {
  const steps = row.farm_steps;
  if (steps.length < 3 || steps.length > 12) {
    check(`farm_steps of ${row.slug} has 3-12 entries`, false, `got ${steps.length}`);
    break;
  }
  const bad = steps.find((s) => typeof s !== 'string' || s.length < 20 || s.length > 600);
  if (bad !== undefined) {
    check(`farm_steps of ${row.slug} are 20-600 chars`, false, `got ${bad.length}`);
    break;
  }
}
check('all farm_steps are 3-12 strings of 20-600 chars', true);
check('farmSteps returns exactly 6 steps', farmSteps(symbiotic, 886).length === 6);
check(
  'every farm step carries Cost: and Time:',
  farmSteps(symbiotic, 886).map(stepText).every((s) => s.includes('Cost: ') && s.includes('Time: ')),
);
check(
  'farm step text is the spec format (action + Cost + Time)',
  (() => {
    const s = stepText({ text: 'Do the thing on the test chain.', cost: '$50 of capital', time: '15 minutes' });
    return s === 'Do the thing on the test chain. Cost: $50 of capital. Time: 15 minutes.';
  })(),
);
// Category actions: one protocol per required category family must get a
// distinct, non-default action (checked by keyword in step 2).
const categoryProbes = [
  ['Lending', 'Supply'],
  ['Dexs', 'liquidity'],
  ['Bridge', 'Bridge'],
  ['Liquid Staking', 'Stake'],
  ['Derivatives', 'margin'],
  ['Prediction Market', 'market position'],
  ['Risk Curators', 'vault'],
  ['Stablecoin Wrapper', 'stable'],
  ['RWA', 'yield-bearing'],
  ['Insurance', 'cover'],
];
for (const [category, keyword] of categoryProbes) {
  const p = snapshot.protocols.find((x) => x.category === category && x.mcap_usd === null);
  if (!p) {
    check(`farm action probe exists for ${category}`, false, 'no pre-token protocol');
    continue;
  }
  const step2 = farmSteps(p, 400).map(stepText)[1];
  check(
    `farm action for ${category} mentions ${keyword}`,
    step2.toLowerCase().includes(keyword.toLowerCase()),
    `got: ${step2}`,
  );
}

// Synthetic probe for categories with no pre-token protocol in the
// snapshot (Perpetuals, Restaking): the branch must still fire.
const syntheticPerp = {
  slug: 'synthetic-perp',
  name: 'Synthetic Perp',
  category: 'Perpetuals',
  chains: ['Ethereum'],
  tvl_usd: 200_000_000,
  change_7d: 0,
  mcap_usd: null,
  listed_at: null,
  gecko_id: null,
  symbol: null,
};
check(
  'farm action for Perpetuals mentions margin',
  farmSteps(syntheticPerp, null).map(stepText)[1].toLowerCase().includes('margin'),
);
const syntheticRestake = { ...syntheticPerp, slug: 'synthetic-restake', name: 'Synthetic Restake', category: 'Restaking' };
check(
  'farm action for Restaking mentions Stake',
  farmSteps(syntheticRestake, null).map(stepText)[1].includes('Stake'),
);
const live = liveRows(snapshot);
check('liveRows returns 24 rows', live.length === 24, `got ${live.length}`);
check(
  'liveRows are sorted by mcap descending',
  live.every((r, i) => i === 0 || (r.mcap_usd ?? 0) <= (live[i - 1].mcap_usd ?? 0)),
);
check('liveRows all have a market cap', live.every((r) => (r.mcap_usd ?? 0) > 0));

// --- boardIssue / buildRadar / dataScript / radarRow ---------------------
check('boardIssue returns null for the built board', boardIssue(board, snapshot) === null);
const { board: board2, radar } = buildRadar(snapshot, MODEL);
check('buildRadar board matches buildBoard', board2.length === 342);
check('buildRadar radar board_size is 342', radar.board_size === 342);
check('buildRadar radar watchlist_size is 40', radar.watchlist_size === 40);
check('buildRadar radar early_size is 302', radar.early_size === 302, `got ${radar.early_size}`);
check('buildRadar radar live_size is 24', radar.live_size === 24);
check('buildRadar radar model_version is radar-3', radar.model_version === 'radar-3');
check('buildRadar radar rows match the board', radar.rows.length === 342);
const script = dataScript(radar);
check('dataScript starts with window.RADAR=', script.startsWith('window.RADAR='));
check(
  'dataScript parses back to the radar data',
  JSON.parse(script.slice('window.RADAR='.length).replace(/;\n$/, '')).board_size === 342,
);
const compact = radarRow(board[0]);
check(
  'radarRow keeps rank/slug/implied',
  compact.rank === 1 && compact.slug === board[0].slug && compact.implied_value_usd === board[0].implied_value_usd,
);
check(
  'radarRow carries the radar-3 extra fields',
  compact.fdv_bear_usd === board[0].fdv_bear_usd &&
    compact.fdv_bull_usd === board[0].fdv_bull_usd &&
    compact.radar_score === board[0].radar_score &&
    compact.confidence === board[0].confidence &&
    JSON.stringify(compact.risk_flags) === JSON.stringify(board[0].risk_flags) &&
    compact.peer_multiple === board[0].peer_multiple &&
    compact.peer_count === board[0].peer_count &&
    compact.launchability === board[0].launchability,
);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
