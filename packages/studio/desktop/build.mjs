import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = fileURLToPath(new URL("../dist/", import.meta.url));
const declarations = new URL("../../core/test-api.d.ts", import.meta.url);

await mkdir(new URL("../dist/assets/", import.meta.url), { recursive: true });
await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: { main: "desktop/main.ts", worker: "desktop/worker.ts" },
    outdir: out, outExtension: { ".js": ".mjs" }, bundle: true,
    platform: "node", target: "node24", format: "esm", packages: "external", external: ["electron"]
  }),
  build({
    absWorkingDir: root,
    entryPoints: { preload: "desktop/preload.ts" },
    outdir: out, outExtension: { ".js": ".cjs" }, bundle: true,
    platform: "node", target: "node24", format: "cjs", external: ["electron"]
  }),
  build({
    absWorkingDir: root,
    entryPoints: {
      renderer: "desktop/renderer.tsx",
      "editor-worker": "monaco-editor/esm/vs/editor/editor.worker.js",
      "ts-worker": "monaco-editor/esm/vs/language/typescript/ts.worker.js"
    },
    outdir: out + "assets", bundle: true, splitting: true,
    platform: "browser", target: "chrome156", format: "esm", jsx: "automatic",
    define: { STUDIO_AUTHOR_TYPES: JSON.stringify(await readFile(declarations, "utf8")),
      STUDIO_AUTHOR_TYPES_V1: JSON.stringify(await readFile(new URL("../../core/test-api-v1.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V2: JSON.stringify(await readFile(new URL("../../core/test-api-v2.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V3: JSON.stringify(await readFile(new URL("../../core/test-api-v3.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V4: JSON.stringify(await readFile(new URL("../../core/test-api-v4.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V5: JSON.stringify(await readFile(new URL("../../core/test-api-v5.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V6: JSON.stringify(await readFile(new URL("../../core/test-api-v6.d.ts", import.meta.url), "utf8")),
      STUDIO_AUTHOR_TYPES_V7: JSON.stringify(await readFile(new URL("../../core/test-api-v7.d.ts", import.meta.url), "utf8")) },
    loader: { ".ttf": "file" }, assetNames: "[name]-[hash]"
  }),
  copyFile(new URL("./index.html", import.meta.url), new URL("../dist/assets/index.html", import.meta.url)),
  copyFile(new URL("../../runner/excel-data.py", import.meta.url), new URL("../dist/excel-data.py", import.meta.url)),
  copyFile(new URL("../../runner/sqlite-data.worker.ts", import.meta.url), new URL("../dist/sqlite-data.worker.ts", import.meta.url)),
  copyFile(declarations, new URL("../dist/test-api.d.ts", import.meta.url))
]);
