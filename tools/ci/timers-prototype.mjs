// Build an embeddable library, not a separately installed or released addon.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const components = {
  bars: { source: "../../libraries/timers/bars.lua", requires: [] },
  standalone: { source: "./timers-standalone.lua", requires: ["bars"] },
};

export function buildTimers(directory) {
  mkdirSync(directory, { recursive: true });
  const scripts = new Set();
  function include(id) {
    const { source, requires } = components[id];
    for (const dependency of requires) include(dependency);
    const file = basename(source);
    if (scripts.has(file)) return;
    copyFileSync(fileURLToPath(new URL(source, import.meta.url)), join(directory, file));
    scripts.add(file);
  }
  include("standalone");
  const manifest = [
    '<Ui xmlns="http://www.blizzard.com/wow/ui/">',
    ...Array.from(scripts, file => `  <Script file="${file}" />`),
    "</Ui>", "",
  ];
  writeFileSync(join(directory, "Timers.xml"), manifest.join("\n"));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  buildTimers(fileURLToPath(new URL("../../artifacts/Timers/", import.meta.url)));
}
