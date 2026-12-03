// Local Nx plugin: adds one e2e-ci--<name> task to the e2e project per app
// combination in .github/scripts/generate-matrix.js, plus the eslint/biome
// formatting checks and the Bun build that e2e.yml ran, and an e2e-ci task that
// depends on all of them. In CI, `nx affected -t e2e-ci` runs them all and
// Nx Cloud distributes the individual tasks across workers.
import { execFileSync } from "node:child_process";
import path from "node:path";

const BOOLEAN_OPTIONS = [
  "trpc",
  "tailwind",
  "nextAuth",
  "betterAuth",
  "prisma",
  "drizzle",
  "appRouter",
];

function readMatrix(workspaceRoot) {
  const output = execFileSync(
    "node",
    [path.join(workspaceRoot, ".github/scripts/generate-matrix.js")],
    { encoding: "utf8" },
  );
  return JSON.parse(output.trim().replace(/^matrix=/, "")).include;
}

function appTarget(name, cliFlags, after = []) {
  const afterArgs = after.map((s) => ` --after ${s}`).join("");
  return {
    command: `node e2e/run.mjs --name ${name}${afterArgs} -- ${cliFlags.join(" ")}`,
    cache: true,
    inputs: ["default", "^default"],
    dependsOn: ["^build"],
    metadata: { description: `Scaffold and build a T3 app: ${name}` },
  };
}

export const createNodesV2 = [
  "e2e/project.json",
  (projectFiles, _options, context) => {
    const targets = {};

    for (const combo of readMatrix(context.workspaceRoot)) {
      const enabled = BOOLEAN_OPTIONS.filter((o) => combo[o] === "true");
      const name = [...enabled, combo.dbType].join("-");
      targets[`e2e-ci--${name}`] = appTarget(name, [
        "--noGit",
        "--CI",
        ...BOOLEAN_OPTIONS.map((o) => `--${o}=${combo[o]}`),
        `--dbProvider=${combo.dbType}`,
      ]);
    }

    // check-well-formatted in e2e.yml: one linter set up at a time.
    const formatFlags = [
      "--noGit",
      "--CI",
      "--trpc",
      "--tailwind",
      "--nextAuth",
      "--drizzle",
      "--appRouter",
      "--dbProvider=postgres",
    ];
    targets["e2e-ci--format-eslint"] = appTarget(
      "format-eslint",
      [...formatFlags, "--eslint=true", "--biome=false"],
      ["lint", "format:check"],
    );
    targets["e2e-ci--format-biome"] = appTarget(
      "format-biome",
      [...formatFlags, "--eslint=false", "--biome=true"],
      ["check"],
    );

    targets["e2e-ci--bun"] = {
      ...appTarget("bun", []),
      command: "node e2e/run.mjs --name bun --bun",
      metadata: { description: "Scaffold and build a T3 app with Bun" },
    };

    targets["e2e-ci"] = {
      executor: "nx:noop",
      cache: true,
      dependsOn: Object.keys(targets),
      metadata: { description: "Run every E2E app build" },
    };

    return projectFiles.map((file) => [
      file,
      { projects: { [path.dirname(file)]: { targets } } },
    ]);
  },
];
