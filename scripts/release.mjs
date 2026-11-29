// Releases a new version of the app. GitHub then builds it for Windows and Linux,
// publishes it, and marginant.com offers it. Run it by double-clicking
// "Release new app version.cmd" in the Margin Ant folder.
import { execFileSync, spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nextVersion, readVersion, setVersion, VERSION_FILES } from "./version.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stop = (message) => {
  console.log(`\n${message}\nNothing was released.`);
  process.exit(1);
};

if (git("branch", "--show-current") !== "main") stop("Switch to the main branch first.");
const unsaved = git("status", "--porcelain");
if (unsaved) stop(`These changes are not saved in Git yet:\n${unsaved}\nAsk your coding helper to commit them.`);
git("fetch", "origin", "--tags");
if (git("rev-list", "--count", "HEAD..origin/main") !== "0") stop('GitHub has newer work. Run "git pull" in the app folder first.');

const tags = git("tag", "--list").split("\n");
let version = readVersion(root);
const bumped = tags.includes(`v${version}`);
if (bumped) version = nextVersion(version);

console.log("\nChecking the app before release...");
const tested = spawnSync("npm", ["test"], { cwd: root, stdio: "inherit", shell: true });
if (tested.status !== 0) stop("A check failed.");

const ask = createInterface({ input: process.stdin, output: process.stdout });
const answer = await ask.question(`\nRelease version ${version} to everyone? Type YES and press Enter: `);
ask.close();
if (answer.trim().toUpperCase() !== "YES") stop("You did not type YES.");

if (bumped) {
  setVersion(root, version);
  git("add", ...VERSION_FILES);
  git("commit", "-m", `Release ${version}`);
}
git("tag", `v${version}`);
// Both go up together, or neither does.
git("push", "--atomic", "origin", "main", `v${version}`);

console.log(`
Version ${version} is on its way.
GitHub is building it now (about 15 minutes):
  https://github.com/iamsko/marginant-app/actions
When both builds turn green, marginant.com offers it by itself.
`);
