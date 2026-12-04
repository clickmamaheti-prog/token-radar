// Token Radar entrypoint: sealed snapshot in, ranked board + dashboard data out.
//
//   node main.ts [--input <snapshot.json|dir>] [--output <dir>]
//
// Defaults: input /input, output MAKEFUN_OUTPUT_DIR or /output.
//
// The run, in order:
//   1. read + parse the snapshot, score the board, refuse a board the gate rejects
//   2. write board.json ({rows}) and data.js (the dashboard's dataset)
//   3. copy dashboard/ and screenshots/ from this repo (names starting with . skipped)
//   4. write dossier.json LAST, from the finished output directory
//
// Node standard library only. No network, no clock, no randomness: two runs
// over the same snapshot write byte-identical bytes.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The directory this file lives in: the repo root, where dashboard/ and screenshots/ sit. */
const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

/** The dossier's caps, exactly as the scorer's buildDossier call uses them. */
const DOSSIER_CAPS = {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
};

/** How many screenshots the gate wants in the output. */
const MIN_SCREENSHOTS = 3;

/** One command-line option: --name value or --name=value. */
interface CliOptions {
  input: string;
  output: string;
}

/** Read --input/--output out of argv; anything else is refused. */
function parseArgs(argv: string[]): CliOptions {
  let input: string | undefined;
  let output: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    let name: string;
    let value: string | undefined;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 2) {
      name = arg.slice(0, eq);
      value = arg.slice(eq + 1);
    } else {
      name = arg;
    }
    if (name !== '--input' && name !== '--output') {
      throw new Error(`unknown argument: ${arg}`);
    }
    if (value === undefined) {
      i++;
      if (i >= argv.length) throw new Error(`${name} needs a value`);
      value = argv[i]!;
    }
    if (value === '') throw new Error(`${name} needs a non-empty value`);
    if (name === '--input') input = value;
    else output = value;
  }
  return {
    input: input ?? '/input',
    output: output ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output',
  };
}

/** The snapshot's text: the file itself, or snapshot.json inside the given directory. */
function readSnapshotText(inputPath: string): string {
  const resolved = resolve(inputPath);
  let target = resolved;
  if (existsSync(resolved) && lstatSync(resolved).isDirectory()) {
    target = join(resolved, 'snapshot.json');
  }
  try {
    return readFileSync(target, 'utf8');
  } catch {
    throw new Error(`cannot read snapshot at ${target}`);
  }
}

/** Copy a directory tree: regular files only, names starting with . skipped, entries in name order. */
function copyTree(srcDir: string, dstDir: string): number {
  let st;
  try {
    st = lstatSync(srcDir);
  } catch {
    throw new Error(`no ${srcDir} directory`);
  }
  if (!st.isDirectory()) throw new Error(`${srcDir} is not a directory`);
  mkdirSync(dstDir, { recursive: true });
  let copied = 0;
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copied += copyTree(src, dst);
    } else if (entry.isFile()) {
      copyFileSync(src, dst);
      copied++;
    }
    // Anything else (a link, a socket) is not a regular file: skipped, never followed.
  }
  return copied;
}

/** The screenshot files in a directory, in name order, names starting with . skipped. */
function screenshotNames(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function main(argv: string[]): void {
  const { input, output } = parseArgs(argv);
  const outDir = resolve(output);

  const snapshot = parseSnapshot(readSnapshotText(input));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    throw new Error(`board rejected: ${issue}`);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board }, null, 2)}\n`, 'utf8');
  writeFileSync(join(outDir, 'data.js'), dataScript(radar), 'utf8');

  const dashboardFiles = copyTree(join(REPO_ROOT, 'dashboard'), join(outDir, 'dashboard'));
  const shots = screenshotNames(join(REPO_ROOT, 'screenshots'));
  if (shots.length < MIN_SCREENSHOTS) {
    throw new Error(
      `only ${shots.length} screenshot${shots.length === 1 ? '' : 's'} in screenshots/, need at least ${MIN_SCREENSHOTS}`,
    );
  }
  const screenshotFiles = copyTree(join(REPO_ROOT, 'screenshots'), join(outDir, 'screenshots'));

  const dossier = buildDossier(outDir, DOSSIER_CAPS);
  writeFileSync(join(outDir, 'dossier.json'), dossier);

  const top = board[0]!;
  const bottom = board[board.length - 1]!;
  process.stdout.write(
    [
      `token-radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows`,
      `board: ${board.length} rows, implied value $${top.implied_value_usd} down to $${bottom.implied_value_usd}`,
      `wrote ${join(outDir, 'board.json')} (${board.length} rows)`,
      `wrote ${join(outDir, 'data.js')}`,
      `copied ${dashboardFiles} dashboard file${dashboardFiles === 1 ? '' : 's'} and ${screenshotFiles} screenshot${screenshotFiles === 1 ? '' : 's'}`,
      `wrote ${join(outDir, 'dossier.json')} (${dossier.length} bytes)`,
    ].join('\n') + '\n',
  );
}

try {
  main(process.argv.slice(2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`main.ts: ${message}\n`);
  process.exit(1);
}
