import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { FILENAME } from "../src/bridge/universal-version.mjs";

export async function buildUniversal() {
  const result = await build({
    entryPoints: [resolve(import.meta.dirname, "../src/universal.mjs")],
    bundle: true, platform: "node", format: "esm", target: "node22",
    write: false, minify: true, legalComments: "inline",
    banner: { js: 'import { createRequire as makeRequire } from "node:module"; const require = makeRequire(import.meta.url);' }
  });
  return Buffer.from(result.outputFiles[0].contents);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bytes = await buildUniversal();
  const hash = createHash("sha256").update(bytes).digest("hex");
  await mkdir("dist", { recursive: true });
  await writeFile("dist/" + FILENAME, bytes);
  await writeFile("dist/" + FILENAME + ".sha256", hash + "  " + FILENAME + "\n");
  console.log(FILENAME, bytes.length, hash);
}
