#!/usr/bin/env node
// Targeted rule/needs regression for the shared include, not a general GitLab
// evaluator. Real MR pipeline creation remains the integration acceptance gate.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    case '$CI_COMMIT_REF_PROTECTED == "true" && $CI_COMMIT_TAG =~ /^v[0-9]+\\.[0-9]+\\.[0-9]+([+-][0-9A-Za-z.-]+)?$/':
      return context.protected === true && /^v[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$/.test(context.tag);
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
const releaseJob = config["release:gitlab"];
for (const [tag, isProtected, expected] of [
  ["v2.7.9", true, true], ["v2.7.9-beta.1", true, true],
  ["v2.7.9", false, false], ["v1", true, false], ["", true, false],
]) {
  assert.equal(selected(releaseJob, { tag, protected: isProtected }), expected);
}
assert(config.stages.indexOf(releaseJob.stage) > config.stages.indexOf("validate"));

// Exercise the actual shared job with a fake Releases API. No project write
// or live credential is needed to check the request and read-back contract.
const releases = mkdtempSync(join(tmpdir(), "rgx-gitlab-release-"));
try {
  const mock = join(releases, "api.cjs");
  writeFileSync(mock, `
    const assert = require('node:assert/strict');
    let posted = false;
    global.fetch = async (url, options) => {
      const base = 'https://gitlab.example/api/v4/projects/42/releases';
      const mode = process.env.MODE;
      assert.equal(options.headers['JOB-TOKEN'], 'fixture-job');
      assert.equal(options.redirect, 'error');
      if (options.method === 'POST') {
        assert.equal(url, base);
        assert(!posted && !['existing', 'wrong-sha', 'denied', 'missing'].includes(mode));
        assert.deepEqual(JSON.parse(options.body), {
          tag_name: 'v2.7.9', name: 'Test Addon v2.7.9', description: process.env.DESCRIPTION,
        });
        posted = true;
        return new Response(null, { status: mode === 'race' ? 409 : mode === 'create-fails' ? 500 : 201 });
      }
      assert.equal(url, base + '/v2.7.9');
      if (mode === 'denied') return new Response(null, { status: 403 });
      if (posted || ['existing', 'wrong-sha'].includes(mode)) {
        return Response.json({ tag_name: 'v2.7.9', commit: { id: mode === 'wrong-sha' ? 'other' : 'candidate' } });
      }
      return new Response(null, { status: 404 });
    };
  `);
  const run = (mode, description = "") => spawnSync("sh", ["-ec", releaseJob.script[0]], {
    cwd: releases, encoding: "utf8",
    env: { PATH: process.env.PATH, NODE_OPTIONS: `--require=${mock}`,
      CI_API_V4_URL: "https://gitlab.example/api/v4", CI_PROJECT_ID: "42",
      CI_PROJECT_TITLE: "Test Addon", CI_COMMIT_TAG: "v2.7.9",
      CI_COMMIT_SHA: "candidate", CI_JOB_TOKEN: "fixture-job", MODE: mode, DESCRIPTION: description },
  });
  const result = (mode, status, message, description) => {
    const runResult = run(mode, description);
    assert.equal(runResult.status, status, `${mode}: ${runResult.stderr}`);
    assert.match(runResult.stdout + runResult.stderr, message);
  };
  result("existing", 0, /GITLAB RELEASE OK/);
  result("wrong-sha", 1, /does not match/);
  result("denied", 1, /read-back failed \(HTTP 403\)/);
  result("missing", 1, /No release notes found/);
  mkdirSync(join(releases, "docs/changelogs"), { recursive: true });
  writeFileSync(join(releases, "docs/CHANGELOG.md"),
    "## 2.7.10\n\n- Newer\n\n## 2.7.9\n\n- Target\n\n### Detail\n\n## 2.7.8\n\n- Older\n");
  result("create", 0, /GITLAB RELEASE OK/, "- Target\n\n### Detail");
  writeFileSync(join(releases, "docs/changelogs/2.7.9.md"), "# Tagged notes\n\n- Exact contents\n");
  result("race", 0, /GITLAB RELEASE OK/, "# Tagged notes\n\n- Exact contents\n");
  result("create-fails", 1, /creation failed \(HTTP 500\)/, "# Tagged notes\n\n- Exact contents\n");
} finally {
  rmSync(releases, { recursive: true, force: true });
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

// Exercise the job's shell and real Git transport. Only the release API is simulated.
const sandbox = mkdtempSync(join(tmpdir(), "rgx-mirror-"));
try {
  const target = join(sandbox, "remote.git");
  const ref = "refs/tags/v1";
  const git = (...args) => execFileSync("git", args, {
    cwd: sandbox, encoding: "utf8", stdio: "pipe",
  }).trim();
  git("init", "-q");
  git("init", "--bare", target);
  git("config", "user.name", "Mirror fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("commit", "--allow-empty", "-m", "old");
  git("tag", "-a", "v1", "-m", "old");
  const old = git("rev-parse", ref);
  git("push", target, `${ref}:refs/tags/backup`, "HEAD:refs/heads/main");
  const main = git("-C", target, "rev-parse", "refs/heads/main");
  git("commit", "--allow-empty", "-m", "new");
  git("tag", "-f", "v1");
  const next = git("rev-parse", ref);
  const mock = join(sandbox, "github.cjs");
  writeFileSync(mock, `
    global.fetch = async url => {
      if (url !== 'https://api.github.com/repos/test/example/releases/tags/v1') throw Error(url);
      if (process.env.RACE) require('node:child_process').execFileSync('git',
        ['-C', process.env.MIRROR_URL, 'update-ref', 'refs/tags/v1', 'refs/heads/main']);
      if (!process.env.HTTP) throw Error('offline');
      return {status: Number(process.env.HTTP)};
    };
  `);
  const run = (http, expected, overrides = {}) => {
    const result = spawnSync("sh", ["-ec", config["mirror:github"].script.at(-1)], {
      cwd: sandbox, encoding: "utf8",
      env: { PATH: process.env.PATH, MIRROR_URL: target, GIT_ALLOW_PROTOCOL: "file",
        CI_COMMIT_TAG: "v1", CI_COMMIT_REF_PROTECTED: "true", MIRROR_RETAG_OID: old,
        GITHUB_MIRROR_REPOSITORY: "test/example", NODE_OPTIONS: `--require=${mock}`,
        HTTP: http, ...overrides },
    });
    assert.equal(result.status, expected, `${http}: ${result.stdout} ${result.stderr}`);
    assert.equal(git("-C", target, "rev-parse", "refs/heads/main"), main);
    assert.equal(git("-C", target, "rev-parse", "refs/tags/backup"), old);
    return git("-C", target, "rev-parse", ref);
  };
  assert.equal(run("", 0), next, "absent tag");
  assert.equal(run("", 0), next, "identical tag");
  git("-C", target, "update-ref", ref, old);
  assert.equal(run("200", 0), old, "published tag");
  for (const status of ["", "403", "429", "500"]) assert.equal(run(status, 1), old);
  assert.equal(run("404", 1, { MIRROR_RETAG_OID: "" }), old);
  assert.equal(run("404", 1, { MIRROR_RETAG_OID: main }), old);
  assert.equal(run("404", 1, { CI_COMMIT_REF_PROTECTED: "false" }), old);
  assert.equal(run("404", 1, { RACE: "1" }), main, "competing update wins");
  git("-C", target, "update-ref", ref, old);
  assert.equal(run("404", 0), next, "authorized unpublished recovery");
  assert.equal(run("", 0), next, "retry after recovery");
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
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
