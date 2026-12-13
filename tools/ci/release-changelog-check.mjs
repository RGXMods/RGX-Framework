#!/usr/bin/env node
// Regression for #174: the release changelog step must survive a prose-only
// changelog. The step body is read from the real workflow so the test fails if
// the workflow and the fix drift apart. It runs the way GitHub runs `shell:
// bash`: bash -e -o pipefail.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const workflowPath = resolve(process.argv[2] ?? ".github/workflows/release.yml");
if (!existsSync(workflowPath)) {
  console.error(`release workflow not found: ${workflowPath}`);
  process.exit(1);
}

function extractStepBody(source) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^\s*- name: Extract Latest Changelog\s*$/.test(line));
  if (start < 0) throw new Error("Extract Latest Changelog step not found");
  const runAt = lines.findIndex((line, index) => index > start && /^\s*run: \|\s*$/.test(line));
  if (runAt < 0) throw new Error("changelog step has no run block");
  const indent = lines[runAt].match(/^\s*/)[0].length + 2;
  const body = [];
  for (let index = runAt + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === "") {
      body.push("");
      continue;
    }
    if (line.match(/^\s*/)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

const template = extractStepBody(readFileSync(workflowPath, "utf8"));
const scriptSource = template.replaceAll("${{ steps.version.outputs.version }}", "9.9.9");
if (!scriptSource.includes('version="9.9.9"')) {
  throw new Error("changelog step no longer reads the version the way this test replaces it");
}

const root = mkdtempSync(join(tmpdir(), "rgx-changelog-"));
const runCase = (name, files) => {
  const dir = join(root, name);
  mkdirSync(join(dir, "docs", "changelogs"), { recursive: true });
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  const output = join(dir, "github-output");
  const runner = join(dir, "runner");
  mkdirSync(runner, { recursive: true });
  writeFileSync(output, "");
  execFileSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", scriptSource], {
    cwd: dir,
    env: { ...process.env, GITHUB_OUTPUT: output, RUNNER_TEMP: runner },
    stdio: "pipe",
  });
  const outputs = readFileSync(output, "utf8");
  const notes = readFileSync(join(runner, "release-notes.md"), "utf8");
  return { outputs, notes };
};

const failures = [];
const prose = [
  "# RGX-Framework v9.9.9",
  "",
  "This release fixes an escaping bug in the options panel and keeps the",
  "existing profile format unchanged. Nothing else changes.",
  "",
].join("\n");
const bulleted = [
  "# RGX-Framework v9.9.9",
  "",
  "- Fix the options panel escape bug",
  "- Keep the profile format unchanged",
  "",
].join("\n");

try {
  const proseCase = runCase("prose", { "docs/changelogs/9.9.9.md": prose });
  if (!proseCase.outputs.includes("body<<EOF")) failures.push("prose: body output missing");
  if (!proseCase.outputs.includes("existing profile format")) failures.push("prose: body lost the changelog text");
  if (!proseCase.outputs.includes("discord_summary<<EOF")) failures.push("prose: discord_summary output missing");
  if (proseCase.notes !== prose) failures.push("prose: release-notes.md does not match the changelog");
} catch (error) {
  failures.push(`prose: changelog step failed (${error.status ?? error.message})`);
}

try {
  const bulletCase = runCase("bullets", { "docs/changelogs/9.9.9.md": bulleted });
  const summary = bulletCase.outputs.match(/discord_summary<<EOF\n([\s\S]*?)\nEOF/)?.[1] ?? "";
  if (!summary.includes("- Fix the options panel escape bug")) failures.push("bullets: summary lost the bullet lines");
} catch (error) {
  failures.push(`bullets: changelog step failed (${error.status ?? error.message})`);
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}
console.log("RELEASE CHANGELOG OK  prose-only and bulleted notes write body, discord summary and release notes");
