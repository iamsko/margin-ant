// Builds loose-file mods: mods/<id>/index.tsx in this project becomes
// %APPDATA%\MarginAnt\mods\<id>\mod.js, which the open app picks up by itself.
//
//   node scripts/mods.mjs build          build every mod once
//   node scripts/mods.mjs watch          build, then rebuild a mod each time one of its files is saved
//   node scripts/mods.mjs new <id>       start a new mod from mods/_template
//   node scripts/mods.mjs remove <id>    take a built mod out of the app (its source stays)
//
// React and the app's mod helpers ("@marginant/mod") are left out of each mod and taken from the
// app when the mod loads, so every mod shares them. Anything else a mod imports is built into it.
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sources = join(project, "mods");
const configBase = process.env.APPDATA ?? process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const out = join(configBase, "MarginAnt", "mods");
const NAME = /^[a-z][a-z0-9-]{0,31}$/;

// Each of these is taken from the app at run time: globalThis.MarginAnt (see src/boot.ts).
const fromApp = {
  "react": "React",
  "react-dom": "ReactDOM",
  "react/jsx-runtime": "jsxRuntime",
  "react/jsx-dev-runtime": "jsxRuntime",
  "@marginant/mod": "api",
};

const shareWithApp = {
  name: "share-with-app",
  setup(build) {
    const filter = new RegExp(`^(${Object.keys(fromApp).map(k => k.replace(/[/.]/g, "\\$&")).join("|")})$`);
    build.onResolve({ filter }, args => ({ path: args.path, namespace: "app" }));
    build.onLoad({ filter: /.*/, namespace: "app" }, args => ({
      contents: `module.exports = globalThis.MarginAnt.${fromApp[args.path]};`,
      loader: "js",
    }));
  },
};

function modIds() {
  if (!existsSync(sources)) return [];
  return readdirSync(sources).filter(id => NAME.test(id) && existsSync(join(sources, id, "index.tsx")));
}

function options(id) {
  return {
    entryPoints: [join(sources, id, "index.tsx")],
    outfile: join(out, id, "mod.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    loader: { ".png": "dataurl", ".jpg": "dataurl", ".svg": "dataurl", ".css": "text" },
    sourcemap: "inline",
    logLevel: "silent",
    plugins: [shareWithApp, report(id)],
  };
}

function report(id) {
  return {
    name: "report",
    setup(build) {
      build.onEnd(result => {
        const time = new Date().toLocaleTimeString();
        if (result.errors.length) {
          console.log(`${time}  ${id}: not updated, ${result.errors.length} problem(s):`);
          for (const e of result.errors) console.log(`   ${e.location ? `${e.location.file}:${e.location.line}  ` : ""}${e.text}`);
        } else {
          console.log(`${time}  ${id}: updated in the app`);
        }
      });
    },
  };
}

async function build() {
  const ids = modIds();
  if (!ids.length) console.log("No mods yet. Start one with: node scripts/mods.mjs new my-mod");
  let failed = 0;
  for (const id of ids) {
    try { await esbuild.build(options(id)); } catch { failed++; }
  }
  return failed;
}

async function watch() {
  const contexts = new Map();
  const start = async id => {
    const context = await esbuild.context(options(id));
    contexts.set(id, context);
    await context.watch();
  };
  for (const id of modIds()) await start(id);
  console.log(`Watching ${contexts.size} mod(s) in ${sources}. Save a file and it shows in the app.`);
  // A mod folder made while watching is picked up too.
  setInterval(() => { for (const id of modIds()) if (!contexts.has(id)) void start(id); }, 2000);
}

function create(id) {
  if (!id || !NAME.test(id)) throw new Error("Give the mod a short lowercase name, for example: habit-tracker");
  const target = join(sources, id);
  if (existsSync(target)) throw new Error(`mods/${id} already exists.`);
  cpSync(join(sources, "_template"), target, { recursive: true });
  const entry = join(target, "index.tsx");
  const title = id.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
  writeFileSync(entry, readFileSync(entry, "utf8").replaceAll("TEMPLATE_ID", id).replaceAll("TEMPLATE_NAME", title));
  console.log(`Made mods/${id}. Open mods/${id}/index.tsx and start editing.`);
}

function remove(id) {
  if (!id || !NAME.test(id)) throw new Error("Which mod? For example: node scripts/mods.mjs remove habit-tracker");
  const built = join(out, id);
  if (existsSync(built) && statSync(built).isDirectory()) rmSync(built, { recursive: true, force: true });
  console.log(`${id} is out of the app. Its source is still in mods/${id}.`);
}

const [command = "build", arg] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
// Started from inside a Store program (the Claude desktop app is one), new files in %APPDATA% go to
// a private copy the installed app never sees. scripts/Assert-RealAppData.ps1 explains it.
if (process.platform === "win32" && process.env.LOCALAPPDATA) {
  const name = `.write-test-${process.pid}`;
  const packages = join(process.env.LOCALAPPDATA, "Packages");
  writeFileSync(join(out, name), "");
  const hidden = existsSync(packages) && readdirSync(packages)
    .some(p => existsSync(join(packages, p, "LocalCache", "Roaming", "MarginAnt", "mods", name)));
  rmSync(join(out, name), { force: true });
  if (hidden) {
    console.error("Margin Ant would not see these files. Run this from a normal PowerShell window (in Claude: the Terminal panel).");
    process.exit(1);
  }
}
try {
  if (command === "build") process.exitCode = (await build()) ? 1 : 0;
  else if (command === "watch") await watch();
  else if (command === "new") create(arg);
  else if (command === "remove") remove(arg);
  else throw new Error(`Unknown command "${command}". Use build, watch, new or remove.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
