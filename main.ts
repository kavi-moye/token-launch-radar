// token-launch-radar entrypoint.
//
// One sealed snapshot in, one judged artifact out. The grader runs this file
// with no network and a read-only repository, so everything below is local
// file work: parse the snapshot, let lib/model.ts rank the protocols, then
// lay the board, the page data, the dashboard, the screenshots and the
// dossier into the output directory. Nothing here reads a clock or a random
// source, so two runs over the same snapshot produce the same bytes.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// The gate's dossier ceiling: 1.5 MiB, tighter than the vendor library's own.
const DOSSIER_BYTE_LIMIT = 1_572_864;
// How much dashboard source text the dossier may carry.
const DOSSIER_TEXT_BUDGET = 65_536;

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

interface RunPaths {
  snapshotFile: string;
  outputDir: string;
}

// Where the snapshot comes from and where the artifact goes. The grader uses
// the defaults; a local run overrides them with --input and the environment.
function locatePaths(argv: string[], env: NodeJS.ProcessEnv): RunPaths {
  let snapshotFile = '/input/snapshot.json';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--input' && argv[i + 1] !== undefined) {
      snapshotFile = argv[i + 1]!;
      i++;
    } else if (arg.startsWith('--input=')) {
      snapshotFile = arg.slice('--input='.length);
    }
  }
  const outputDir = env.MAKEFUN_OUTPUT_DIR ?? '/output';
  return { snapshotFile, outputDir };
}

// Replace one shipped directory (dashboard/, screenshots/) in the output with
// a fresh copy from the repository, so a rerun never leaves stale files that
// would change the dossier between runs.
function shipDirectory(name: string, outputDir: string): void {
  const from = join(repoRoot, name);
  const to = join(outputDir, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

function main(): void {
  const { snapshotFile, outputDir } = locatePaths(process.argv.slice(2), process.env);
  if (resolve(outputDir) === resolve(repoRoot)) {
    throw new Error('output directory must not be the repository itself');
  }

  const snapshot = parseSnapshot(readFileSync(snapshotFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  // Refuse to ship a board the gate would refuse: full watchlist coverage,
  // ranks 1..N, values non-increasing, farm steps inside their bounds.
  const problem = boardIssue(board, snapshot);
  if (problem !== null) throw new Error(`board is not shippable: ${problem}`);

  mkdirSync(outputDir, { recursive: true });

  const boardDocument = {
    as_of: radar.as_of,
    model_version: radar.model_version,
    watchlist_size: radar.watchlist_size,
    rows: board,
  };
  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify(boardDocument, null, 2)}\n`);

  // The page is static; its data rides in a script beside dashboard/.
  writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

  shipDirectory('dashboard', outputDir);
  shipDirectory('screenshots', outputDir);

  // Built last, from the copies just shipped, so the dossier describes
  // exactly what the judge will be shown.
  const dossier = buildDossier(outputDir, { text_max_bytes: DOSSIER_TEXT_BUDGET });
  if (dossier.byteLength > DOSSIER_BYTE_LIMIT) {
    throw new Error(`dossier is ${dossier.byteLength} bytes, over the ${DOSSIER_BYTE_LIMIT} byte limit`);
  }
  writeFileSync(join(outputDir, 'dossier.json'), dossier);

  const covered = board.filter((row) => snapshot.watchlist.includes(row.slug)).length;
  console.log(
    `radar: ${board.length} rows (${covered}/${snapshot.watchlist.length} watchlist), ` +
      `dossier ${dossier.byteLength} bytes -> ${outputDir}`,
  );
}

main();
