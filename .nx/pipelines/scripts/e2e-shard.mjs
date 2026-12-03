// Runs one shard of the create-t3-app E2E matrix from .github/scripts/generate-matrix.js:
// scaffolds each combination with the built CLI, then builds the generated app.
//
// Nx Cloud CI has no job matrix (GitHub's `strategy.matrix`), so .nx/pipelines/e2e.yaml
// starts one job per shard and each job runs this script with its own index.
//
// Usage: node .nx/pipelines/scripts/e2e-shard.mjs <shard (1-based)> <shard count>
import { execFileSync, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [shard, shards] = process.argv.slice(2).map(Number);
if (
  !Number.isInteger(shard) ||
  !Number.isInteger(shards) ||
  shard < 1 ||
  shard > shards
) {
  console.error("usage: e2e-shard.mjs <shard (1-based)> <shard count>");
  process.exit(2);
}

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const matrixOutput = execFileSync(
  "node",
  [path.join(root, ".github/scripts/generate-matrix.js")],
  { encoding: "utf8" },
);
const { include } = JSON.parse(matrixOutput.trim().replace(/^matrix=/, ""));
const combos = include.filter((_, i) => i % shards === shard - 1);

// As in e2e.yml, scaffold outside the repo so the CLI project's lint/tsconfig
// don't leak into the generated app. E2E_OUT_DIR overrides it for local runs.
const outDir = process.env.E2E_OUT_DIR ?? path.resolve(root, "..");
const buildEnv = {
  ...process.env,
  AUTH_SECRET: "foo",
  AUTH_DISCORD_ID: "bar",
  AUTH_DISCORD_SECRET: "baz",
  SKIP_ENV_VALIDATION: "true",
};

console.log(
  `Shard ${shard}/${shards}: ${combos.length} of ${include.length} combinations`,
);

const failures = [];
for (const c of combos) {
  const name = `ci-${c.trpc}-${c.tailwind}-${c.nextAuth}-${c.betterAuth}-${c.prisma}-${c.drizzle}-${c.appRouter}-${c.dbType}`;
  const dir = path.join(outDir, name);
  const started = Date.now();
  console.log(`\n=== ${name}`);

  const steps = [
    [
      "pnpm",
      [
        "start",
        dir,
        "--noGit",
        "--CI",
        `--trpc=${c.trpc}`,
        `--tailwind=${c.tailwind}`,
        `--nextAuth=${c.nextAuth}`,
        `--betterAuth=${c.betterAuth}`,
        `--prisma=${c.prisma}`,
        `--drizzle=${c.drizzle}`,
        `--appRouter=${c.appRouter}`,
        `--dbProvider=${c.dbType}`,
      ],
      { cwd: path.join(root, "cli") },
    ],
    ["pnpm", ["build"], { cwd: dir, env: buildEnv }],
  ];

  let ok = true;
  for (const [cmd, args, opts] of steps) {
    const result = spawnSync(cmd, args, { stdio: "inherit", ...opts });
    if (result.status !== 0) {
      ok = false;
      break;
    }
  }
  rmSync(dir, { recursive: true, force: true });

  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`=== ${name}: ${ok ? "passed" : "FAILED"} in ${seconds}s`);
  if (!ok) failures.push(name);
}

console.log(
  `\nShard ${shard}/${shards}: ${combos.length - failures.length} passed, ${failures.length} failed`,
);
for (const name of failures) console.log(`  FAILED ${name}`);
process.exit(failures.length > 0 ? 1 : 0);
