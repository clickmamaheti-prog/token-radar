// Local replica of the sealed gate's seven rows, plus the audit §8.10
// extra assertions (watchlist launchability, FDV bear/base/bull order,
// no non-finite numbers anywhere in the board).
//
// Run: node tests/gate.test.mjs <out-dir>   (from the repo root)
//   <out-dir> is a fresh main.ts run's output directory.
//   Defaults to /tmp/gate-out-1 when no argument is given.
//
// Every limit below is copied from RULES.txt § gate / § dashboard and
// competition.yaml, not invented here. Nothing in this file is allowed
// to be weakened to make a failing build pass: fix the owning file
// (lib/model.ts, main.ts, dashboard/, screenshots/) instead.
//
// The dossier row rebuilds dossier.json twice: once with the bare call
// the gate uses — buildDossier(out, {text_max_bytes: 65536}) — and once
// with the caps main.ts passes. The vendor's header states the caps
// only refuse and never shape the bytes, so both rebuilds must equal
// the shipped dossier.json byte for byte.

import { readdirSync, readFileSync, statSync, lstatSync } from 'node:fs';
import { dirname, join, extname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDossier } from '../vendor/makefun-board.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const snapshotPath = join(repo, '..', 'token-radar-01-kit', 'input', 'snapshot.json');

const outDir = process.argv[2] ? resolve(process.argv[2]) : '/tmp/gate-out-1';

const MAX_DASHBOARD_FILES = 400;
const MAX_DASHBOARD_BYTES = 4 * 1024 * 1024;
const MAX_BOARD_ROWS = 4000;
const MIN_BOARD_ROWS = 100;
const MAX_BOARD_BYTES = 8 * 1024 * 1024;
const MAX_IMPLIED = 100_000_000_000_000;
const MAX_DOSSIER_BYTES = Math.floor(1.5 * 1024 * 1024);
const MAX_SCREENSHOT_BYTES = 512 * 1024;
const MAX_SCREENSHOT_LONG = 1440;
const MIN_SCREENSHOT_SHORT = 800;
const TEXT_MAX_BYTES = 65536;
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

let failures = 0;
const results = [];

function record(row, ok, detail) {
  results.push({ row, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${row}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures += 1;
}

function fail(row, detail) {
  record(row, false, detail);
}

// ---------------------------------------------------------------- helpers

function walkFiles(dir, rel = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name.startsWith('.')) throw new Error(`dot-directory: ${p}`);
      out.push(...walkFiles(join(dir, p), p));
    } else if (e.isFile()) {
      out.push(p);
    } else {
      throw new Error(`not a regular file or directory: ${p}`);
    }
  }
  return out.sort();
}

/** PNG/JPEG dimensions from the file's own bytes (no decoder, no network). */
function imageDims(buf, name) {
  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const jpegMagic = [0xff, 0xd8, 0xff];
  const startsWith = (magic) => magic.every((b, i) => buf[i] === b);
  if (startsWith(pngMagic)) {
    if (buf.length < 33) throw new Error(`${name}: truncated PNG`);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    // A whole PNG ends with the IEND chunk.
    const iend = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    if (!buf.subarray(buf.length - 8).equals(iend)) {
      throw new Error(`${name}: PNG without a trailing IEND chunk`);
    }
    return { kind: 'PNG', w, h };
  }
  if (startsWith(jpegMagic)) {
    // Walk markers to the first SOF (0xC0-0xCF except 0xC4, 0xC8, 0xCC).
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) throw new Error(`${name}: bad JPEG marker at ${off}`);
      const marker = buf[off + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        off += 2;
        continue;
      }
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { kind: 'JPEG', w: buf.readUInt16BE(off + 7), h: buf.readUInt16BE(off + 5) };
      }
      off += 2 + len;
    }
    throw new Error(`${name}: JPEG with no SOF marker`);
  }
  throw new Error(`${name}: not a PNG or JPEG (bad magic)`);
}

/** Every value in a parsed JSON tree must be a finite number when it is a number. */
function assertFinite(value, path, bad) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) bad.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertFinite(v, `${path}[${i}]`, bad));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const k of Object.keys(value)) assertFinite(value[k], `${path}.${k}`, bad);
  }
}

// ---------------------------------------------------------------- inputs

let snapshot;
try {
  snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
} catch (err) {
  console.log(`FAIL - setup (cannot read snapshot: ${err.message})`);
  process.exit(1);
}
const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
const watchlist = snapshot.watchlist;

let board;
let boardBytes = 0;
try {
  const raw = readFileSync(join(outDir, 'board.json'));
  boardBytes = raw.length;
  board = JSON.parse(raw.toString('utf8'));
} catch (err) {
  console.log(`FAIL - setup (cannot read board.json in ${outDir}: ${err.message})`);
  process.exit(1);
}
const rows = Array.isArray(board) ? board : board.rows;

// ------------------------------------------------------- 1. dashboard_files
try {
  const dashDir = join(outDir, 'dashboard');
  const files = walkFiles(dashDir);
  const sizes = files.map((f) => lstatSync(join(dashDir, f)).size);
  const totalBytes = sizes.reduce((a, b) => a + b, 0);
  const badName = files.find((f) => !PLAIN_NAME.test(basename(f)));
  const hasIndex = files.includes('index.html');
  const hasCss = files.some((f) => extname(f) === '.css');
  const hasJs = files.some((f) => extname(f) === '.js');
  let httpOffender = null;
  for (const f of files) {
    const ext = extname(f);
    const text = readFileSync(join(dashDir, f), 'utf8');
    if (ext === '.html') {
      // No http(s) in any HTML attribute value, <style> body, or inline
      // <script> import. Visible text and comments may carry URLs.
      const attrHit = /=\s*["'][^"']*https?:\/\//i.exec(text);
      const styleBody = /<style[^>]*>([\s\S]*?)<\/style>/gi;
      let m;
      let styleHit = null;
      while ((m = styleBody.exec(text)) !== null) {
        if (/https?:\/\//.test(m[1])) { styleHit = m[1].match(/https?:\/\/[^\s"'<>]*/)[0]; break; }
      }
      const inlineImport = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
      let inlineHit = null;
      while ((m = inlineImport.exec(text)) !== null) {
        const imp = /(?:import\s*\(|from\s+|require\s*\()\s*["']https?:\/\//.exec(m[1]);
        if (imp) { inlineHit = imp[0]; break; }
      }
      if (attrHit) httpOffender = `${f}: attribute value ${attrHit[0].slice(0, 80)}`;
      else if (styleHit) httpOffender = `${f}: <style> body ${styleHit}`;
      else if (inlineHit) httpOffender = `${f}: inline script import ${inlineHit}`;
    } else if (ext === '.css') {
      // A CSS file names no http(s) address at all.
      const hit = /https?:\/\/[^\s"'()<>]*/.exec(text);
      if (hit) httpOffender = `${f}: ${hit[0].slice(0, 80)}`;
    } else if (ext === '.js' || ext === '.mjs') {
      // No http(s) in a JS import, export-from, require, or dynamic import.
      const hit = /(?:import\s+(?:[^'"]*?\sfrom\s+)?|export\s+(?:[^'"]*?\sfrom\s+)?|import\s*\(|require\s*\()\s*["']https?:\/\/[^"']*["']/.exec(text);
      if (hit) httpOffender = `${f}: ${hit[0].slice(0, 80)}`;
    }
    if (httpOffender) break;
  }
  const detail = `${files.length} files, ${totalBytes} bytes`;
  if (!hasIndex) fail('dashboard_files', `no index.html (${detail})`);
  else if (!hasCss) fail('dashboard_files', `no .css file (${detail})`);
  else if (!hasJs) fail('dashboard_files', `no .js file (${detail})`);
  else if (files.length > MAX_DASHBOARD_FILES) fail('dashboard_files', `${files.length} files over ${MAX_DASHBOARD_FILES}`);
  else if (totalBytes > MAX_DASHBOARD_BYTES) fail('dashboard_files', `${totalBytes} bytes over ${MAX_DASHBOARD_BYTES}`);
  else if (badName) fail('dashboard_files', `bad file name: ${badName}`);
  else if (httpOffender) fail('dashboard_files', `http(s) address in ${httpOffender}`);
  else record('dashboard_files', true, detail);
} catch (err) {
  fail('dashboard_files', err.message);
}

// ------------------------------------------------------------- 2. board_file
try {
  const detail = `${Array.isArray(rows) ? rows.length : 'no rows array'} rows, ${boardBytes} bytes`;
  if (!Array.isArray(rows)) fail('board_file', 'rows is not an array');
  else if (rows.length < MIN_BOARD_ROWS || rows.length > MAX_BOARD_ROWS) {
    fail('board_file', `${rows.length} rows outside ${MIN_BOARD_ROWS}..${MAX_BOARD_ROWS}`);
  } else if (boardBytes > MAX_BOARD_BYTES) fail('board_file', `${boardBytes} bytes over ${MAX_BOARD_BYTES}`);
  else {
    const seen = new Set();
    let bad = null;
    for (const r of rows) {
      if (typeof r.slug !== 'string' || r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug)) { bad = `${JSON.stringify(r.slug)}: bad slug`; break; }
      if (!snapshotSlugs.has(r.slug)) { bad = `${r.slug}: slug not in snapshot`; break; }
      if (seen.has(r.slug)) { bad = `${r.slug}: duplicate slug`; break; }
      seen.add(r.slug);
      if (typeof r.name !== 'string' || r.name.length === 0) { bad = `${r.slug}: empty name`; break; }
      if (!Number.isSafeInteger(r.rank) || r.rank <= 0) { bad = `${r.slug}: bad rank ${r.rank}`; break; }
      if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > MAX_IMPLIED) {
        bad = `${r.slug}: bad implied_value_usd ${r.implied_value_usd}`; break;
      }
      if (!Array.isArray(r.farm_steps)) { bad = `${r.slug}: farm_steps is not an array`; break; }
    }
    if (bad) fail('board_file', bad);
    else record('board_file', true, detail);
  }
} catch (err) {
  fail('board_file', err.message);
}

// --------------------------------------------------------- 3. sorted_by_value
try {
  if (!Array.isArray(rows)) fail('sorted_by_value', 'no rows array');
  else {
    const byRank = rows.slice().sort((a, b) => a.rank - b.rank);
    let bad = null;
    for (let i = 0; i < byRank.length; i++) {
      if (byRank[i].rank !== i + 1) { bad = `rank ${i + 1} is ${byRank[i].rank}`; break; }
      if (i > 0 && byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) {
        bad = `rank ${i + 1} ($${byRank[i].implied_value_usd}) rises above rank ${i} ($${byRank[i - 1].implied_value_usd})`; break;
      }
    }
    if (bad) fail('sorted_by_value', bad);
    else if (rows.length >= 2 && rows[0].implied_value_usd === rows[rows.length - 1].implied_value_usd) {
      fail('sorted_by_value', `all ${rows.length} rows share implied $${rows[0].implied_value_usd}`);
    } else {
      record('sorted_by_value', true, `${rows.length} rows, $${byRank[0].implied_value_usd} down to $${byRank[byRank.length - 1].implied_value_usd}`);
    }
  }
} catch (err) {
  fail('sorted_by_value', err.message);
}

// ---------------------------------------------------------------- 4. coverage
try {
  const rowSlugs = new Set(rows.map((r) => r.slug));
  const missing = watchlist.filter((s) => !rowSlugs.has(s));
  if (missing.length > 0) fail('coverage', `missing ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`);
  else record('coverage', true, `${watchlist.length}/${watchlist.length} watchlist slugs covered`);
} catch (err) {
  fail('coverage', err.message);
}

// --------------------------------------------------------------- 5. farm_steps
try {
  let bad = null;
  for (const r of rows) {
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      bad = `${r.slug}: ${Array.isArray(steps) ? steps.length : 'not an array'} farm steps`; break;
    }
    for (const s of steps) {
      if (typeof s !== 'string') { bad = `${r.slug}: non-string farm step`; break; }
      const len = s.trim().length;
      if (len < 20 || len > 600) { bad = `${r.slug}: farm step of ${len} chars (trimmed)`; break; }
    }
    if (bad) break;
  }
  if (bad) fail('farm_steps', bad);
  else record('farm_steps', true, `${rows.length} rows, every step 20..600 chars`);
} catch (err) {
  fail('farm_steps', err.message);
}

// --------------------------------------------------------------- 6. screenshots
try {
  const shotsDir = join(outDir, 'screenshots');
  const names = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  const detail = `${names.length} images: ${names.join(', ')}`;
  if (names.length < 3 || names.length > 4) fail('screenshots', `${names.length} images, need 3..4`);
  else {
    let bad = null;
    for (const name of names) {
      const buf = readFileSync(join(shotsDir, name));
      if (buf.length > MAX_SCREENSHOT_BYTES) { bad = `${name}: ${buf.length} bytes over ${MAX_SCREENSHOT_BYTES}`; break; }
      let dims;
      try {
        dims = imageDims(buf, name);
      } catch (err) {
        bad = err.message; break;
      }
      const long = Math.max(dims.w, dims.h);
      const short = Math.min(dims.w, dims.h);
      if (long > MAX_SCREENSHOT_LONG) { bad = `${name}: long side ${long} over ${MAX_SCREENSHOT_LONG}`; break; }
      if (short < MIN_SCREENSHOT_SHORT) { bad = `${name}: short side ${short} under ${MIN_SCREENSHOT_SHORT}`; break; }
    }
    if (bad) fail('screenshots', bad);
    else record('screenshots', true, detail);
  }
} catch (err) {
  fail('screenshots', err.message);
}

// ----------------------------------------------------------- 7. dossier_matches
try {
  const dossierPath = join(outDir, 'dossier.json');
  const shipped = readFileSync(dossierPath);
  const rebuiltBare = Buffer.from(buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES }));
  const rebuiltMain = Buffer.from(
    buildDossier(outDir, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: { max: 4, max_bytes: 524288 },
      dashboard: { max_files: 400, max_bytes: 4194304 },
    }),
  );
  if (shipped.length > MAX_DOSSIER_BYTES) fail('dossier_matches', `dossier.json is ${shipped.length} bytes over ${MAX_DOSSIER_BYTES}`);
  else if (!shipped.equals(rebuiltBare)) fail('dossier_matches', 'dossier.json differs from a fresh buildDossier(out, {text_max_bytes: 65536}) rebuild');
  else if (!shipped.equals(rebuiltMain)) fail('dossier_matches', 'dossier.json differs from a fresh buildDossier rebuild with main.ts caps');
  else record('dossier_matches', true, `${shipped.length} bytes, byte-identical to both rebuilds`);
} catch (err) {
  fail('dossier_matches', err.message);
}

// ------------------------------------------- audit §8.10 extra assertions
try {
  const rowSlugs = new Set(rows.map((r) => r.slug));
  const wlRows = rows.filter((r) => watchlist.includes(r.slug));
  const badLaunch = wlRows.filter((r) => r.launchability !== 1);
  const badRange = rows.filter(
    (r) =>
      typeof r.fdv_bear_usd !== 'number' ||
      typeof r.fdv_bull_usd !== 'number' ||
      r.fdv_bear_usd > r.implied_value_usd ||
      r.implied_value_usd > r.fdv_bull_usd,
  );
  const nonFinite = [];
  assertFinite(board, 'board', nonFinite);
  // JSON.parse already refuses bare NaN/Infinity tokens; the walk above
  // also catches any non-finite number a parser could smuggle in.
  const rawText = readFileSync(join(outDir, 'board.json'), 'utf8');
  const bareToken = /\bNaN\b|\bInfinity\b/.test(rawText.replace(/"(?:[^"\\]|\\.)*"/g, ''));
  if (badLaunch.length > 0) {
    fail('audit_extra', `watchlist launchability != 1.00: ${badLaunch.map((r) => `${r.slug}=${r.launchability}`).join(', ')}`);
  } else if (badRange.length > 0) {
    fail('audit_extra', `fdv_bear <= implied <= fdv_bull broken: ${badRange.slice(0, 5).map((r) => r.slug).join(', ')}`);
  } else if (nonFinite.length > 0) {
    fail('audit_extra', `non-finite numbers at ${nonFinite.slice(0, 5).join(', ')}`);
  } else if (bareToken) {
    fail('audit_extra', 'bare NaN/Infinity token in board.json text');
  } else {
    record('audit_extra', true, `watchlist launchability 1.00 on ${wlRows.length}/40; fdv_bear <= implied <= fdv_bull on ${rows.length}/${rows.length}; all board numbers finite`);
  }
} catch (err) {
  fail('audit_extra', err.message);
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} rows pass`);
process.exit(failures === 0 ? 0 : 1);
