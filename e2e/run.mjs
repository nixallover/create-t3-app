// Scaffolds one T3 app with the built CLI (cli/dist) and checks it builds.
// Every e2e-ci--* task (see e2e/matrix-plugin.mjs) runs this script.
//
//   node e2e/run.mjs --name <app> [--after <script>]... -- <CLI flags>
//   node e2e/run.mjs --name <app> --bun
//
// --after runs extra package scripts in the app after `build` (e.g. lint).
// --bun scaffolds and builds with Bun instead of pnpm, installing Bun if needed.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: "string" },
    after: { type: "string", multiple: true, default: [] },
    bun: { type: "boolean", default: false },
  },
});
if (!values.name) {
  console.error(
    "usage: run.mjs --name <app> [--after <script>]... [--bun] -- <CLI flags>",
  );
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliDir = path.join(root, "cli");
// Scaffold outside the repo so the CLI project's lint/tsconfig don't leak into
// the generated app, as e2e.yml did. E2E_OUT_DIR overrides it.
const outDir =
  process.env.E2E_OUT_DIR ?? path.join(os.tmpdir(), "create-t3-app-e2e");
const appDir = path.join(outDir, values.name);
mkdirSync(outDir, { recursive: true });
rmSync(appDir, { recursive: true, force: true });

const authEnv = {
  AUTH_SECRET: "foo",
  AUTH_DISCORD_ID: "bar",
  AUTH_DISCORD_SECRET: "baz",
};

const pnpm = (args, opts) => run("pnpm", args, opts);

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  const result = spawnSync(cmd, args, {
    // No prompts in --CI/--default mode; an inherited stdin can fail TTY init.
    stdio: ["ignore", "inherit", "inherit"],
    ...opts,
    env: { ...process.env, ...opts.env },
  });
  if (result.status !== 0) {
    console.error(
      `"${cmd} ${args[0]}" failed: status=${result.status} signal=${result.signal}` +
        (result.error ? ` error=${result.error.message}` : ""),
    );
    rmSync(appDir, { recursive: true, force: true });
    process.exit(result.status ?? 1);
  }
}

if (values.bun) {
  // Like setup-bun in e2e.yml: install Bun and put it first on PATH, since the
  // CLI runs `bun install` itself. Install from npm: bun.sh/install needs
  // unzip, which Nx Cloud machines don't have, and this task can run on any
  // worker.
  const prefix = path.join(os.tmpdir(), "create-t3-app-e2e-bun");
  const binDir = path.join(prefix, "node_modules", ".bin");
  if (!existsSync(path.join(binDir, "bun"))) {
    run("npm", [
      "install",
      "--no-save",
      "--ignore-scripts=false",
      "--prefix",
      prefix,
      "bun@latest",
    ]);
  }
  const bun = path.join(binDir, "bun");
  const PATH = `${binDir}${path.delimiter}${process.env.PATH}`;
  const bunVersion = spawnSync(bun, ["--version"], {
    encoding: "utf8",
  }).stdout.trim();
  // The CLI picks its package manager from npm_config_user_agent. This task
  // inherits pnpm's (nx runs under `pnpm exec`) and `bun run` keeps it, so set
  // Bun's explicitly, as a fresh shell would.
  run(bun, ["run", "dist/index.js", appDir, "--default"], {
    cwd: cliDir,
    env: { PATH, npm_config_user_agent: `bun/${bunVersion}` },
  });
  if (!existsSync(path.join(appDir, "bun.lock"))) {
    console.error("Bun lockfile not found");
    process.exit(1);
  }
  run(bun, ["run", "build"], {
    cwd: appDir,
    env: {
      PATH,
      ...authEnv,
      // can't use the example env's URL: t3-env blocks it
      DATABASE_URL: "mysql://root:root@localhost:3306/test",
    },
  });
} else {
  pnpm(["start", appDir, ...positionals], { cwd: cliDir });
  for (const script of ["build", ...values.after]) {
    pnpm([script], {
      cwd: appDir,
      env: { ...authEnv, SKIP_ENV_VALIDATION: "true" },
    });
  }
}

rmSync(appDir, { recursive: true, force: true });
