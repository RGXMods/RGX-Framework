#!/usr/bin/env node
// Targeted rule/needs regression for the shared include, not a general GitLab
// evaluator. Real MR pipeline creation remains the integration acceptance gate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const config = load(readFileSync(join(ROOT, ".gitlab/ci/addon.yml"), "utf8"));
function matches(expression, context) {
  switch (expression) {
    case undefined: return true;
    case '$CI_PIPELINE_SOURCE == "merge_request_event"': return context.source === "merge_request_event";
    case '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH': return Boolean(context.branch) && context.branch === "main";
    case '$CI_COMMIT_TAG': return Boolean(context.tag);
    case '$CI_COMMIT_TAG =~ /^v/': return Boolean(context.tag) && context.tag.startsWith("v");
    case '$PUBLIC_MIRROR_ENABLED == "true" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH':
      return context.publicMirrorEnabled === true && Boolean(context.branch) && context.branch === "main";
    case '$PUBLIC_MIRROR_ENABLED == "true" && $CI_COMMIT_TAG =~ /^v/':
      return context.publicMirrorEnabled === true && Boolean(context.tag) && context.tag.startsWith("v");
    default: throw new Error(`Uncovered shared pipeline rule: ${expression}`);
  }
}
function selected(job, context) {
  // GitLab jobs without rules use except:merge_requests by default.
  if (!job.rules) return context.source !== "merge_request_event";
  for (const rule of job.rules) {
    if (!matches(rule.if, context)) continue;
    if (rule.exists && !context.hasContractTools) continue;
    return rule.when !== "never";
  }
  return false;
}

let checks = 0;
for (const publicMirrorEnabled of [true, false]) {
for (const hasContractTools of [true, false]) {
  for (const scenario of [
    { source: "merge_request_event", branch: "", tag: "", contract: true, mirror: false },
    { source: "push", branch: "task/example", tag: "", contract: false, mirror: false },
    { source: "push", branch: "main", tag: "", contract: true, mirror: true },
    { source: "push", branch: "", tag: "v2.7.9", contract: true, mirror: true },
    { source: "push", branch: "", tag: "nightly-1", contract: true, mirror: false },
    { source: "web", branch: "task/example", tag: "", contract: false, mirror: false },
  ]) {
    const context = { ...scenario, hasContractTools, publicMirrorEnabled };
    const jobs = new Set(Object.entries(config)
      .filter(([name, job]) => name.includes(":") && selected(job, context))
      .map(([name]) => name));
    assert(jobs.has("addon:validate"), `${scenario.source}: missing required addon:validate job`);
    assert.equal(jobs.has("contract:bundle"), scenario.contract && hasContractTools);
    assert.equal(jobs.has("mirror:github"), scenario.mirror && publicMirrorEnabled);
    for (const name of jobs) {
      for (const dependency of config[name].needs ?? []) {
        const required = typeof dependency === "string" ? dependency : dependency.job;
        assert(jobs.has(required), `${name} needs absent job ${required}`);
      }
    }
    checks++;
  }
}
}
assert.deepEqual(config["contract:bundle"].needs, ["addon:validate"]);
assert.deepEqual(config["mirror:github"].needs, ["addon:validate"]);
const mirrorScript = config["mirror:github"].script.join("\n");
assert(!mirrorScript.includes("--prune"), "mirror must not prune downstream refs");
assert(!/refs\/(?:heads|tags)\/\*/.test(mirrorScript), "mirror must not sweep wildcard refspecs");
assert(mirrorScript.includes("HEAD:refs/heads/${CI_DEFAULT_BRANCH}"), "mirror must push only the default branch");
assert(mirrorScript.includes("refs/tags/${CI_COMMIT_TAG}:refs/tags/${CI_COMMIT_TAG}"), "mirror must push only the tagged release");
assert(mirrorScript.includes("releases/tags/"),
  "mirror must ask GitHub whether an existing tag is already published");
assert(mirrorScript.includes('force="--force"'),
  "mirror must be able to move an unpublished tag");
assert(mirrorScript.includes("is already published on GitHub; leaving it untouched"),
  "mirror must leave a published tag untouched");
const forcedMirrorLines = mirrorScript.split("\n").filter((line) => line.includes("$force"));
assert(forcedMirrorLines.length === 2 && forcedMirrorLines.every((line) => line.includes("refs/tags/")),
  "mirror may force only a tag push, never a branch");
for (const command of config["addon:validate"].script) {
  assert(!/\n\s*&&/.test(command), "YAML folding must not put && at the start of a shell line");
}

// The framework-only full gate set (framework.yml) is included by the
// framework's own .gitlab-ci.yml, never by consumer addon pipelines.
const framework = load(readFileSync(join(ROOT, ".gitlab/ci/framework.yml"), "utf8"));
const gates = framework["framework:gates"];
assert(gates, "framework pipeline must define framework:gates");
const gatesScript = gates.script.join("\n");
for (const gate of [
  "npm run lua-check",
  "npm run lua-runtime-check",
  "npm run schema-check",
  "npm run docs-check",
  "npm run flavor-check",
  "npm run package-check",
  "npm run arch-check",
]) {
  assert(gatesScript.includes(gate), `framework:gates must run ${gate}`);
}
assert(gates.rules?.some((rule) => rule.if === '$CI_PIPELINE_SOURCE == "merge_request_event"'),
  "framework:gates must run on merge request pipelines");

// Run the real package-boundary gate against .pkgmeta fixtures: a stale
// manifest must fail on the MR, not at the tag.
const boundary = config["addon:validate"].script.find((command) => command.includes("package boundary OK"));
assert(boundary, "addon:validate must include the package-boundary gate");
const heredoc = boundary.match(/node - <<'NODE'\r?\n([\s\S]*?)\r?\n\s*NODE/);
assert(heredoc, "package-boundary gate must keep its node heredoc");
const probe = (manifest) => {
  const dir = mkdtempSync(join(tmpdir(), "rgx-pkgmeta-"));
  mkdirSync(join(dir, "tests"));
  mkdirSync(join(dir, "tools"));
  writeFileSync(join(dir, ".pkgmeta"), manifest);
  try {
    execFileSync("node", ["-e", heredoc[1]], { cwd: dir, stdio: "pipe" });
    return 0;
  } catch (error) {
    return error.status ?? 1;
  }
};
assert.equal(probe("package-as: X\nignore:\n  - tests\n  - tools\n"), 0,
  "a .pkgmeta that ignores tests must pass");
assert.equal(probe("package-as: X\nignore:\n  - tests\n"), 0,
  "tools is a structural packager exclusion and needs no .pkgmeta entry");
assert.equal(probe("package-as: X\nignore:\n  - tools\n"), 1,
  "a .pkgmeta missing tests must fail");
assert.equal(probe("package-as: X\n"), 1,
  "a .pkgmeta without an ignore list must fail");

// A heredoc terminator or a stray shell token in an inline script fails at
// runtime, not in the YAML parser. Syntax-check every shared script entry.
const syntaxCheck = (document) => {
  for (const [name, job] of Object.entries(document)) {
    if (!job || !Array.isArray(job.script)) continue;
    for (const command of job.script) {
      try {
        execFileSync("sh", ["-n"], { input: command, stdio: "pipe" });
      } catch (error) {
        assert.fail(`${name}: shell syntax error: ${error.stderr?.toString().trim() || error.message}`);
      }
    }
  }
};
syntaxCheck(config);
syntaxCheck(framework);

console.log(`GITLAB PIPELINE RULES OK  ${checks} source/tooling scenarios; framework full gates + required validation preserved; public mirror gated by PUBLIC_MIRROR_ENABLED`);
