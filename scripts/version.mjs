// The app's version number is written in several files. Change them together:
//   node scripts/version.mjs 0.2.0-beta.1
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = /^\d+\.\d+\.\d+(-beta\.\d+)?$/;

// Each file and the part of it that holds the version. A part written as
// [pattern, name] holds the version the way people read it.
const PLACES = {
  "package.json": [/("name": "folio-notes",\s*(?:"private": true,\s*)?"version": ")[^"]+(")/],
  "package-lock.json": [
    /("name": "folio-notes",\s*"version": ")[^"]+(")/,
    /("": \{\s*"name": "folio-notes",\s*"version": ")[^"]+(")/,
  ],
  "src-tauri/Cargo.toml": [/(\nversion = ")[^"]+(")/],
  "src-tauri/Cargo.lock": [/(name = "folio-notes"\r?\nversion = ")[^"]+(")/],
  "src-tauri/tauri.conf.json": [
    /("version": ")[^"]+(")/,
    [/("title": "Margin Ant \| )[^"]+(")/, (version) => versionName(version)],
  ],
  "src/lib/updater.ts": [/(export const APP_VERSION = ")[^"]+(")/],
};
export const VERSION_FILES = Object.keys(PLACES);

/** The version as people read it: 0.1.0-beta.4 is "0.1 Beta 4". */
export function versionName(version) {
  const [numbers, beta] = version.split("-beta.");
  const short = numbers.replace(/\.0$/, "");
  return beta ? `${short} Beta ${beta}` : short;
}

export function nextVersion(current) {
  if (!VERSION.test(current)) throw new Error(`Not a version number: ${current}`);
  return current.replace(/(\d+)$/, (last) => String(Number(last) + 1));
}

export function readVersion(root) {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
}

export function setVersion(root, version) {
  if (!VERSION.test(version)) throw new Error(`Use a version like 0.2.0 or 0.2.0-beta.1, not ${version}`);
  // Work out every change first, so a surprise leaves all files as they were.
  const changes = Object.entries(PLACES).map(([file, patterns]) => {
    let text = readFileSync(join(root, file), "utf8");
    for (const part of patterns) {
      const [pattern, written] = Array.isArray(part) ? part : [part, (same) => same];
      if (!pattern.test(text)) throw new Error(`Could not find the version in ${file}`);
      text = text.replace(pattern, `$1${written(version)}$2`);
    }
    return [file, text];
  });
  for (const [file, text] of changes) writeFileSync(join(root, file), text);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  setVersion(root, process.argv[2] ?? "");
  console.log(`Version is now ${readVersion(root)}`);
}
