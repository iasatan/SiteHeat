import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE_VERSION } from "../js/version.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(process.argv[2] ?? "public");
const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(BASE_VERSION);
if (!match) throw new Error("BASE_VERSION must be a major.minor.patch version.");

const buildNumber = process.env.SITEHEAT_BUILD_NUMBER;
if (buildNumber !== undefined && !/^[1-9]\d*$/.test(buildNumber)) {
  throw new Error("SITEHEAT_BUILD_NUMBER must be a positive integer.");
}
if (process.env.CI && !buildNumber) throw new Error("CI requires SITEHEAT_BUILD_NUMBER.");
const version = buildNumber ? `${match[1]}.${match[2]}.${buildNumber}` : `${BASE_VERSION}-dev`;

await mkdir(output, { recursive: true });
for (const path of ["index.html", "manifest.webmanifest", "service-worker.js", ".nojekyll", "assets", "css", "js", "locales"]) {
  await cp(resolve(root, path), resolve(output, path), { recursive: true });
}
await writeFile(resolve(output, "js/version.mjs"), `export const APP_VERSION = ${JSON.stringify(version)};\n`);
const workerPath = resolve(output, "service-worker.js");
const worker = await readFile(workerPath, "utf8");
const cacheName = /(const CACHE_NAME = `siteheat-shell-v\d+)(:)/;
if (!cacheName.test(worker)) throw new Error("Service worker cache name was not found.");
await writeFile(workerPath, worker.replace(cacheName, (_, prefix, separator) => `${prefix}-${version}${separator}`));
console.log(`Built SiteHeat ${version} in ${output}`);
