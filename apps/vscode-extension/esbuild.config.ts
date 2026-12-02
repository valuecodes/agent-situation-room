import { context } from "esbuild";
import type { BuildOptions } from "esbuild";

// Three bundles: the extension host entry (Node, CommonJS, `vscode` provided
// by the host), the dashboard script that runs inside the webview (browser),
// and the PermissionRequest hook script Claude Code runs with `node` once
// dashboard approvals are on (Node, CommonJS, no `vscode`).
const watch = process.argv.includes("--watch");

const shared: BuildOptions = {
  bundle: true,
  minify: !watch,
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

const builds: BuildOptions[] = [
  {
    ...shared,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.cjs",
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["vscode"],
    tsconfig: "tsconfig.json",
  },
  {
    ...shared,
    entryPoints: ["src/adapters/claude-code/permission-hook.ts"],
    outfile: "dist/permission-hook.cjs",
    platform: "node",
    format: "cjs",
    target: "node20",
    tsconfig: "tsconfig.json",
  },
  {
    ...shared,
    entryPoints: ["src/webview/main.ts"],
    outfile: "dist/webview.js",
    platform: "browser",
    format: "iife",
    target: "es2022",
    tsconfig: "src/webview/tsconfig.json",
  },
];

const contexts = await Promise.all(builds.map((options) => context(options)));

if (watch) {
  await Promise.all(contexts.map((ctx) => ctx.watch()));
} else {
  await Promise.all(contexts.map((ctx) => ctx.rebuild()));
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
}
