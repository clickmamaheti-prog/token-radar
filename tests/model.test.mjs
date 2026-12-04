// Tests for lib/model.ts (value model radar-2 + farm plans).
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

// --- constants -----------------------------------------------------------
check('MODEL_VERSION is radar-2', MODEL_VERSION === 'radar-2');
check('growth_weight is 0.5', MODEL.growth_weight === 0.5);
check('growth_floor is -60', MODEL.growth_floor === -60);
check('growth_cap is 120', MODEL.growth_cap === 120);
check('maturity_floor is 0.6', MODEL.maturity_floor === 0.6);
check('maturity_range is 0.4', MODEL.maturity_range === 0.4);
check('maturity_days is 1095', MODEL.maturity_days === 1095);
check('unknown_age_days is 365', MODEL.unknown_age_days === 365);

// --- categoryMultiple ----------------------------------------------------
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
  'impliedValue symbiotic baseMultiple is the 0.25 fallback',
  got.baseMultiple === 0.25,
  `got ${got.baseMultiple}`,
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
  'every row carries its category multiple in model.base_multiple',
  board.every((r) => r.model.base_multiple >= 0.05 && r.model.base_multiple <= 1.5),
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
check('buildRadar radar model_version is radar-2', radar.model_version === 'radar-2');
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

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
