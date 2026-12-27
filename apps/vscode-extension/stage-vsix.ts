import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

// Stages exactly what the .vsix ships into dist/vsix/, for `vsce package` to
// run there. vsce reads `devDependencies` from the manifest and cannot parse
// pnpm's `catalog:` references, so the staged manifest leaves them (and the
// scripts) out; neither is part of an installed extension.
const STAGE = "dist/vsix";

const manifest = JSON.parse(await readFile("package.json", "utf8")) as Record<
  string,
  unknown
>;
delete manifest.devDependencies;
delete manifest.scripts;
manifest.files = ["dist", "media", "README.md", "CHANGELOG.md", "LICENSE"];

await rm(STAGE, { recursive: true, force: true });
await mkdir(`${STAGE}/dist`, { recursive: true });
await writeFile(
  `${STAGE}/package.json`,
  `${JSON.stringify(manifest, null, 2)}\n`
);
await Promise.all([
  cp("dist/extension.cjs", `${STAGE}/dist/extension.cjs`),
  cp("dist/webview.js", `${STAGE}/dist/webview.js`),
  cp("dist/permission-hook.cjs", `${STAGE}/dist/permission-hook.cjs`),
  cp("media", `${STAGE}/media`, { recursive: true }),
  cp("README.md", `${STAGE}/README.md`),
  cp("CHANGELOG.md", `${STAGE}/CHANGELOG.md`),
  cp(new URL("../../LICENSE", import.meta.url), `${STAGE}/LICENSE`),
]);
