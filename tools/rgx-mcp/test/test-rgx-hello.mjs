#!/usr/bin/env node
// rgx-mcp end-to-end test: use the real MCP server (over the real MCP
// client SDK, real stdio transport -- no reimplementation of the protocol)
// to generate, validate, and audit the actual RGX-Hello reference addon.
//
// This is the concrete answer to "does rgx-mcp actually work": rather than
// synthetic fixtures, it's pointed at a real shipped addon and has to
// produce a correct verdict about it.
//
// Usage: node test/test-rgx-hello.mjs <path-to-RGX-Hello-checkout> [--allow-older-minimum]

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import luaparse from "luaparse";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createDefinitionEngine, exampleDefinition } from "../../../contract/engine/definition.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import { createValidateAddon } from "../../../contract/engine/validate-addon.mjs";
import { generateAddonLua } from "../../../contract/engine/generate-addon.mjs";
import { engineCases, tocCases } from "../../ci/contract-vectors.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = join(HERE, "..", "src", "server.js");
const definitionSchema = JSON.parse(readFileSync(join(HERE, "../../../contract/schemas/rgx-definition.schema.json"), "utf8"));
const { importDefinition } = createDefinitionEngine(definitionSchema);

const helloPath = process.argv[2];
if (!helloPath) {
  console.error("Usage: node test/test-rgx-hello.mjs <path-to-RGX-Hello-checkout> [--allow-older-minimum]");
  process.exit(1);
}
const allowOlderMinimum = process.argv.includes("--allow-older-minimum");
const realCore = readFileSync(join(helloPath, "data", "core.lua"), "utf8");
const realToc = readFileSync(join(helloPath, "RGX-Hello.toc"), "utf8");
const minimumFrameworkVersion = realToc.match(/^## X-RGX-Framework-MinVersion:\s*(\S+)/m)?.[1] ?? "0";
const frameworkVersion = JSON.parse(readFileSync(join(HERE, "..", "..", "ci", "release-snapshot.json"), "utf8")).version;

function compareVersions(left, right) {
  const parse = (value) => {
    const match = (value === "0" ? "0.0.0" : value).match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/);
    if (!match) throw new Error(`invalid Framework version: ${value}`);
    return { base: match.slice(1, 4).map(Number), pre: match[4]?.split(".") };
  };
  const a = parse(left), b = parse(right);
  for (let index = 0; index < 3; index++) {
    const difference = a.base[index] - b.base[index];
    if (difference) return difference;
  }
  if (!a.pre || !b.pre) return a.pre ? -1 : b.pre ? 1 : 0;
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index++) {
    const x = a.pre[index], y = b.pre[index];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function optsValue(node) {
  if (["StringLiteral", "NumericLiteral", "BooleanLiteral"].includes(node.type)) return node.value;
  if (node.type === "NilLiteral") return null;
  if (node.type === "FunctionDeclaration") return { $lua: "function" };
  if (node.type !== "TableConstructorExpression") throw new Error(`unsupported opts node: ${node.type}`);

  const values = node.fields.filter((field) => field.type === "TableValue");
  if (values.length === node.fields.length) return values.map((field) => optsValue(field.value));

  const result = {};
  for (const field of node.fields) {
    if (field.type !== "TableKeyString") throw new Error(`unsupported opts table field: ${field.type}`);
    result[field.key.name] = optsValue(field.value);
  }
  return result;
}

const ast = luaparse.parse(realCore, { luaVersion: "5.1", encodingMode: "x-user-defined" });
const addonCalls = ast.body.filter((statement) => {
  const expression = statement.type === "CallStatement" && statement.expression;
  return expression?.type === "TableCallExpression"
    && expression.base?.type === "StringCallExpression"
    && expression.base.base?.type === "Identifier"
    && expression.base.base.name === "RGXAddon";
});
if (addonCalls.length !== 1) throw new Error(`expected one curried RGXAddon declaration, found ${addonCalls.length}`);
const addonCall = addonCalls[0].expression;
const actualAddonName = addonCall.base.argument.value;
const actualOpts = optsValue(addonCall.arguments);

const RGX_HELLO_GENERATE_SPEC = {
  name: "RGX-Hello",
  dbName: "RGXHelloDB",
  slash: "rgxhello",
  minimap: true,
  every: { heartbeat: 1 },
  compat: { GetAddOnMetadata: ["C_AddOns.GetAddOnMetadata", "GetAddOnMetadata"] },
  db: { enabled: true, volume: 50 },
  toggles: ["enabled"],
  sliders: [{ key: "volume", label: "Volume", min: 0, max: 100, suffix: "%" }],
  textboxes: [{ key: "keyword", label: "Keyword", placeholder: "Type a keyword" }],
  panelAlphas: [{
    key: "overlayOpacity", label: "Panel Opacity", default: 80,
    presets: [{ label: "Low", value: 25 }, { label: "High", value: 100 }],
  }],
};

let failures = 0;
function check(label, cond, detail) {
  if (cond) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? " -- " + detail : ""}`);
  }
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [SERVER_ENTRY],
});
const client = new Client({ name: "rgx-mcp-hello-test", version: "0.1.0" }, { capabilities: {} });
await client.connect(transport);

try {
  console.log("== Shared definition authoring (source-development slice) ==");
  const definitionResource = await client.readResource({ uri: "rgx://schemas/definition" });
  check("definition resource exposes the canonical schema",
    JSON.stringify(JSON.parse(definitionResource.contents[0].text)) === JSON.stringify(definitionSchema));
  const edited = await client.callTool({ name: "rgx_edit_definition", arguments: {
    operation: "patch", definition: exampleDefinition, changes: { enabled: false, text: "AI-authored Ω", x: 23 },
  } });
  const authored = JSON.parse(edited.content[0].text);
  check("AI authoring preserves false and returns an interoperable data-only definition",
    authored.sourceOnly === true && authored.definition.enabled === false
      && importDefinition(authored.wire).text === "AI-authored Ω" && authored.definition.x === 23);
  const rejected = await client.callTool({ name: "rgx_edit_definition", arguments: {
    operation: "normalize", definition: { ...exampleDefinition, version: 2 },
  } });
  check("AI definition tools reject unsupported versions", rejected.isError === true);
  console.log("== Approved module API catalog (issue #7) ==");
  const catalogFile = JSON.parse(readFileSync(join(HERE, "../../../contract/schemas/rgx-api.catalog.json"), "utf8"));
  const catalogResource = await client.readResource({ uri: "rgx://schemas/api-catalog" });
  check("catalog resource matches the checked-in catalog",
    JSON.stringify(JSON.parse(catalogResource.contents[0].text)) === JSON.stringify(catalogFile));
  const fullCatalog = await client.callTool({ name: "rgx_get_api_catalog", arguments: {} });
  const fullReport = JSON.parse(fullCatalog.content[0].text);
  check("catalog tool returns every catalog entry",
    fullReport.catalogVersion === catalogFile.catalogVersion
      && JSON.stringify(fullReport.entries) === JSON.stringify(catalogFile.entries));
  const aurasEntry = catalogFile.entries.find((entry) => entry.module === "auras");
  const aurasCatalog = await client.callTool({ name: "rgx_get_api_catalog", arguments: { module: "auras" } });
  const aurasReport = JSON.parse(aurasCatalog.content[0].text);
  check("catalog tool filters to one module",
    aurasReport.entries.length === 1 && JSON.stringify(aurasReport.entries[0]) === JSON.stringify(aurasEntry));
  const unknownCatalog = await client.callTool({ name: "rgx_get_api_catalog", arguments: { module: "nope" } });
  check("catalog tool rejects unknown modules fail-closed",
    unknownCatalog.isError === true && unknownCatalog.content[0].text.includes("Known modules"));
  console.log("== Master capability registry (issue #133) ==");
  const capabilityFile = JSON.parse(readFileSync(join(HERE, "../../../contract/schemas/rgx-capability.registry.json"), "utf8"));
  const capabilityResource = await client.readResource({ uri: "rgx://schemas/capability-registry" });
  check("capability registry resource matches the generated registry",
    JSON.stringify(JSON.parse(capabilityResource.contents[0].text)) === JSON.stringify(capabilityFile));
  check("capability registry covers shipped modules and native research",
    capabilityFile.capabilities.some((entry) => entry.id === "module.inventory")
      && capabilityFile.capabilities.some((entry) => entry.id === "domain.professions"));
  console.log("== RGX-Hello source congruence ==");
  check("parsed the real RGX-Hello declaration", actualAddonName === "RGX-Hello");
  const minimumComparison = compareVersions(minimumFrameworkVersion, frameworkVersion);
  check(
    "RGX-Hello targets this Framework source version",
    minimumFrameworkVersion !== "0" && (minimumComparison === 0 || (allowOlderMinimum && minimumComparison < 0)),
    JSON.stringify({ frameworkVersion, minimumFrameworkVersion, allowOlderMinimum })
  );
  const expectsDeclarativeEvery = compareVersions(frameworkVersion, "2.7.0") >= 0 && minimumComparison >= 0;
  check(
    "RGX-Hello declaration matches its minimum Framework contract",
    !expectsDeclarativeEvery
      || (Array.isArray(actualOpts.every?.heartbeat)
        && actualOpts.every.heartbeat[0] === 1
        && actualOpts.every.heartbeat[1]?.$lua === "function"),
    JSON.stringify({ minimumFrameworkVersion, every: actualOpts.every })
  );
  check(
    "RGX-Hello compatibility declaration is valid when present",
    actualOpts.compat === undefined
      || (Array.isArray(actualOpts.compat?.GetAddOnMetadata)
        && actualOpts.compat.GetAddOnMetadata[0] === "C_AddOns.GetAddOnMetadata"
        && actualOpts.compat.GetAddOnMetadata[1] === "GetAddOnMetadata"),
    JSON.stringify({ compat: actualOpts.compat })
  );

  console.log("== rgx_generate_addon (RGX-Hello spec) ==");
  const gen = await client.callTool({ name: "rgx_generate_addon", arguments: RGX_HELLO_GENERATE_SPEC });
  const generatedLua = gen.content?.[0]?.text ?? "";
  console.log(generatedLua);
  check("generator produced a RGXAddon call", generatedLua.includes('RGXAddon "RGX-Hello"'));
  check(
    "generator's SavedVariables hint matches what RGX-Hello actually ships (RGXHelloDB, no hyphen)",
    generatedLua.includes("RGXHelloDB") && !generatedLua.includes("RGX-HelloDB")
  );
  check("generator emits the slider's % suffix", generatedLua.includes('suffix = "%"'));
  check("generator emits textbox rows with placeholder hints", generatedLua.includes('{ textbox = "keyword", label = "Keyword", placeholder = "Type a keyword" }'));
  check(
    "generator emits panel alpha rows with defaults and presets",
    generatedLua.includes('{ panel_alpha = "overlayOpacity", label = "Panel Opacity", default = 80, presets = { { label = "Low", value = 25 }, { label = "High", value = 100 } } }')
  );
  check("generator emits a named repeating timer", generatedLua.includes("every   = {") && generatedLua.includes("heartbeat = { 1, function(self, timer)"));
  check(
    "generator emits declarative compatibility paths",
    generatedLua.includes("compat  = {")
      && generatedLua.includes('GetAddOnMetadata = { "C_AddOns.GetAddOnMetadata", "GetAddOnMetadata" }')
  );
  let generatedParses = true;
  let generatedParseError = "";
  try {
    luaparse.parse(generatedLua, { luaVersion: "5.1" });
  } catch (error) {
    generatedParses = false;
    generatedParseError = error.message;
  }
  check("generated addon parses as Lua 5.1", generatedParses, generatedParseError);
  const sliderGen = await client.callTool({ name: "rgx_generate_addon", arguments: {
    name: "SliderModes", db: { amount: 25 }, sliders: [{ key: "amount", valueDisplay: "hover", progress: false }],
  } });
  const sliderLua = sliderGen.content?.[0]?.text ?? "";
  check("generator preserves hover-only slider values and disabled fill", sliderLua.includes('valueDisplay = "hover"') && sliderLua.includes('progress = false'));

  const namedTimerGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: { name: "TimerKeys", every: { end: 2, "cache.refresh": 30 } },
  });
  const namedTimerLua = namedTimerGen.content?.[0]?.text ?? "";
  check("generator quotes punctuated timer names", namedTimerLua.includes('["cache.refresh"] = { 30'));
  check("generator quotes reserved-word timer names", namedTimerLua.includes('["end"] = { 2'));
  check("generator sorts timer names deterministically", namedTimerLua.indexOf('["cache.refresh"]') < namedTimerLua.indexOf('["end"]'));

  const invalidTimerGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: { name: "InvalidTimer", every: { "   ": 0 } },
  });
  check("generator rejects invalid named timers", invalidTimerGen.isError === true, JSON.stringify(invalidTimerGen));

  const invalidCompatGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: { name: "InvalidCompat", compat: { Get: "not a path" } },
  });
  check("generator rejects invalid compatibility paths", invalidCompatGen.isError === true, JSON.stringify(invalidCompatGen));

  const layoutGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: {
      name: "LayoutGen",
      db: { enabled: true },
      pages: [{
        tab: "General",
        page: "Basics",
        grid: 2,
        cards: [
          { card: "Display", columns: 2, controls: [{ toggle: "enabled", label: "Enable" }, { slider: "scale", label: "Scale", min: 50, max: 150 }] },
          { card: "Audio", controls: ["slider volume 0-100 'Volume'"] },
        ],
      }],
    },
  });
  const layoutLua = layoutGen.content?.[0]?.text ?? "";
  check(
    "generator emits declarative page/card layouts",
    layoutLua.includes('page = "Basics"')
      && layoutLua.includes('grid = 2')
      && layoutLua.includes('card = "Display"')
      && layoutLua.includes('columns = 2')
  );
  let layoutParses = true;
  let layoutParseError = "";
  try {
    luaparse.parse(layoutLua, { luaVersion: "5.1" });
  } catch (error) {
    layoutParses = false;
    layoutParseError = error.message;
  }
  check("generated declarative layout parses as Lua 5.1", layoutParses, layoutParseError);

  const invalidLayoutGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: { name: "InvalidLayout", pages: [{ page: "Basics", cards: [{ card: "Display", controls: [] }] }] },
  });
  check("generator rejects empty declarative cards", invalidLayoutGen.isError === true, JSON.stringify(invalidLayoutGen));

  console.log("\n== rgx_generate_addon_toc (shared vectors) ==");
  for (const vector of tocCases) {
    const first = await client.callTool({ name: "rgx_generate_addon_toc", arguments: vector.spec });
    const second = await client.callTool({ name: "rgx_generate_addon_toc", arguments: vector.spec });
    const firstToc = first.content?.[0]?.text ?? "";
    const secondToc = second.content?.[0]?.text ?? "";
    check(`TOC matches shared vector: ${vector.name}`, firstToc === vector.expected, firstToc);
    check(`TOC regeneration is byte-identical: ${vector.name}`, firstToc === secondToc, secondToc);
  }

  console.log("\n== rgx_validate_addon (RGX-Hello's parsed opts) ==");
  const val = await client.callTool({ name: "rgx_validate_addon", arguments: { opts: actualOpts } });
  const report = JSON.parse(val.content[0].text);
  console.log(JSON.stringify(report, null, 2));
  check("RGX-Hello's opts validate against the shipped schema", report.valid === true, JSON.stringify(report.errors));
  check("no tier4-only keys used", (report.tier4KeysUsed ?? []).length === 0, JSON.stringify(report.tier4KeysUsed));
  const sliderValidation = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ slider: "amount", valueDisplay: "hover", progress: false }] } },
  } });
  check("slider customizations validate against the shared contract", JSON.parse(sliderValidation.content[0].text).valid === true);
  const invalidSlider = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ slider: "amount", valueDisplay: "sometimes" }] } },
  } });
  check("invalid slider value-display modes are rejected", JSON.parse(invalidSlider.content[0].text).valid === false);
  const textboxValidation = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ textbox: "keyword", label: "Keyword", default: "", placeholder: "Type a keyword" }] } },
  } });
  check("textbox controls validate against the shared contract", JSON.parse(textboxValidation.content[0].text).valid === true);
  const textboxString = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: ["textbox keyword 'Keyword'"] } },
  } });
  const textboxStringReport = JSON.parse(textboxString.content[0].text);
  check("one-line textbox controls validate as shipped", textboxStringReport.valid === true && textboxStringReport.tier4KeysUsed.length === 0);
  const invalidTextbox = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ textbox: "keyword", width: 300 }] } },
  } });
  check("unknown textbox keys are rejected", JSON.parse(invalidTextbox.content[0].text).valid === false);
  const alphaValidation = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ panel_alpha: "overlayOpacity", label: "Panel Opacity", default: 80, presets: [{ label: "Low", value: 25 }] }] } },
  } });
  check("panel alpha controls validate against the shared contract", JSON.parse(alphaValidation.content[0].text).valid === true);
  const alphaString = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: ["panel_alpha overlayOpacity 'Panel Opacity'"] } },
  } });
  check("one-line panel alpha controls validate as shipped", JSON.parse(alphaString.content[0].text).valid === true);
  const invalidAlpha = await client.callTool({ name: "rgx_validate_addon", arguments: {
    opts: { db: {}, options: { General: [{ panel_alpha: "overlayOpacity", width: 300 }] } },
  } });
  check("unknown panel alpha keys are rejected", JSON.parse(invalidAlpha.content[0].text).valid === false);

  const everyVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { every: { heartbeat: [1, { $lua: "function" }] } } },
  });
  const everyReport = JSON.parse(everyVal.content[0].text);
  check("declarative every validates as shipped", everyReport.valid === true, JSON.stringify(everyReport.errors));
  check("declarative every is not reported as tier4", (everyReport.tier4KeysUsed ?? []).length === 0, JSON.stringify(everyReport));

  const columnsVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { db: {}, options: { columns: 2, General: [{ toggle: "enabled" }] } } },
  });
  const columnsReport = JSON.parse(columnsVal.content[0].text);
  check("option columns validate as shipped", columnsReport.valid === true, JSON.stringify(columnsReport.errors));
  check("option columns are not reported as tier4", (columnsReport.tier4KeysUsed ?? []).length === 0, JSON.stringify(columnsReport));

  const standardVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: {
      db: {}, icon: "Interface\\AddOns\\RGX-Framework\\media\\square.tga",
      standard: { title: "Basics", description: false },
      options: { General: [{ toggle: "enabled" }] },
    } },
  });
  const standardReport = JSON.parse(standardVal.content[0].text);
  check("declarative standard-card overrides and header icons validate as shipped", standardReport.valid === true, JSON.stringify(standardReport.errors));
  check("declarative standard-card options are not reported as tier4", (standardReport.tier4KeysUsed ?? []).length === 0, JSON.stringify(standardReport));
  const standardOptOutVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { db: {}, standard: false, minimap: false, options: { General: [{ toggle: "enabled" }] } } },
  });
  check("declarative standard-card and minimap opt-outs validate", JSON.parse(standardOptOutVal.content[0].text).valid === true);

  const invalidColumnsVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { db: {}, options: { columns: 5 } } },
  });
  const invalidColumnsReport = JSON.parse(invalidColumnsVal.content[0].text);
  check("invalid column counts are rejected", invalidColumnsReport.valid === false, JSON.stringify(invalidColumnsReport.errors));

  const columnsGen = await client.callTool({
    name: "rgx_generate_addon",
    arguments: { name: "ColumnKeys", db: { enabled: true }, columns: 2, toggles: ["enabled"] },
  });
  const columnsLua = columnsGen.content?.[0]?.text ?? "";
  check("generator emits the column count", columnsLua.includes("columns = 2"));
  let columnsParses = true;
  let columnsParseError = "";
  try {
    luaparse.parse(columnsLua, { luaVersion: "5.1" });
  } catch (error) {
    columnsParses = false;
    columnsParseError = error.message;
  }
  check("generated columns parse as Lua 5.1", columnsParses, columnsParseError);

  console.log("\n== Generation restrictions (issue #7) ==");
  const bannedCallers = /^(CreateFrame|hooksecurefunc|C_Timer(\.|$)|_G(\.|$)|SLASH_)/;
  function astNames(lua) {
    const ast = luaparse.parse(lua, { luaVersion: "5.1" });
    const called = [];
    const assigned = [];
    const resolve = (node) => {
      if (node?.type === "Identifier") return node.name;
      if (node?.type === "MemberExpression" && node.base?.type === "Identifier") {
        return `${node.base.name}.${node.identifier?.name ?? ""}`;
      }
      return null;
    };
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node.type === "CallExpression") {
        const name = resolve(node.base);
        if (name) called.push(name);
      }
      if (node.type === "AssignmentStatement") {
        for (const target of node.variables) {
          const name = resolve(target);
          if (name) assigned.push(name);
        }
      }
      for (const value of Object.values(node)) walk(value);
    };
    walk(ast);
    return { called, assigned };
  }
  const offending = (names) => [...names.called, ...names.assigned].filter((name) => bannedCallers.test(name));
  const offendingSafely = (lua) => {
    try {
      return offending(astNames(lua));
    } catch (error) {
      return [`unparseable: ${error.message}`];
    }
  };
  const baselineNames = astNames(generatedLua);
  check(
    "generated addon has no raw CreateFrame/C_Timer/SLASH_/hook writes",
    offending(baselineNames).length === 0,
    JSON.stringify(baselineNames)
  );
  const dependencyLines = generatedLua.split("\n").filter((line) => line.includes("RequiredDeps"));
  check(
    "generated addon declares only the listed RGX-Framework dependency",
    dependencyLines.length === 1
      && dependencyLines[0].includes("RequiredDeps: RGX-Framework")
      && !/OptionalDeps/.test(generatedLua)
      && !/\brequire\s*\(/.test(generatedLua)
      && !/LoadAddOn/.test(generatedLua),
    JSON.stringify(dependencyLines)
  );

  const hostileNameGen = await client.callTool({ name: "rgx_generate_addon", arguments: {
    name: 'Evil\nCreateFrame("Frame")\nos.exit()',
  } });
  const hostileNameLua = hostileNameGen.content?.[0]?.text ?? "";
  let hostileNameParses = true;
  let hostileNameError = "";
  try {
    luaparse.parse(hostileNameLua, { luaVersion: "5.1" });
  } catch (error) {
    hostileNameParses = false;
    hostileNameError = error.message;
  }
  check("hostile addon names cannot break out of the header comment", hostileNameParses, hostileNameError);
  check(
    "hostile addon names keep the TOC hint line intact",
    hostileNameLua.split("\n")[1]?.startsWith("-- TOC needs:"),
    JSON.stringify(hostileNameLua.split("\n").slice(0, 3))
  );
  check(
    "hostile addon names introduce no raw CreateFrame call",
    offendingSafely(hostileNameLua).length === 0,
    hostileNameLua
  );

  const hostileKey = 'x"] = 1, f = CreateFrame("Frame") or t["';
  const hostileDbGen = await client.callTool({ name: "rgx_generate_addon", arguments: {
    name: "HostileDb", db: { [hostileKey]: true },
  } });
  const hostileDbLua = hostileDbGen.content?.[0]?.text ?? "";
  let hostileDbParses = true;
  let hostileDbError = "";
  try {
    luaparse.parse(hostileDbLua, { luaVersion: "5.1" });
  } catch (error) {
    hostileDbParses = false;
    hostileDbError = error.message;
  }
  check("hostile db keys cannot break out of the db table", hostileDbParses, hostileDbError);
  check(
    "hostile db keys are emitted as escaped string keys",
    hostileDbLua.includes('["x\\"] = 1, f = CreateFrame(\\"Frame\\") or t[\\""] = true'),
    hostileDbLua
  );
  check(
    "hostile db keys introduce no raw CreateFrame call",
    offendingSafely(hostileDbLua).length === 0,
    hostileDbLua
  );

  const injectedSeconds = await client.callTool({ name: "rgx_generate_addon", arguments: {
    name: "InjectedSeconds", every: { tick: "1) end os.exit() --" },
  } });
  check(
    "generator rejects non-numeric timer seconds at the tool boundary",
    injectedSeconds.isError === true,
    JSON.stringify(injectedSeconds).slice(0, 200)
  );

  let engineRejectedSeconds = false;
  try {
    generateAddonLua({ name: "DirectSeconds", every: { tick: "1) end os.exit() --" } });
  } catch {
    engineRejectedSeconds = true;
  }
  check("shared generation engine rejects non-numeric timer seconds", engineRejectedSeconds);

  let engineRejectedDbValue = false;
  try {
    generateAddonLua({ name: "DirectDb", db: { evil: { nested: true } } });
  } catch {
    engineRejectedDbValue = true;
  }
  check("shared generation engine rejects non-scalar db values", engineRejectedDbValue);

  const invalidEveryVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { every: { "   ": [0, { $lua: "function" }, "extra"] } } },
  });
  const invalidEveryReport = JSON.parse(invalidEveryVal.content[0].text);
  check("invalid declarative every definitions are rejected", invalidEveryReport.valid === false, JSON.stringify(invalidEveryReport.errors));

  const onVal = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { on: { login: { $lua: "function" } } } },
  });
  const onReport = JSON.parse(onVal.content[0].text);
  check("declarative on validates as shipped", onReport.valid === true && (onReport.tier4KeysUsed ?? []).length === 0, JSON.stringify(onReport));

  const tier4String = await client.callTool({
    name: "rgx_validate_addon",
    arguments: { opts: { db: {}, options: { General: ["toggle enabled"] } } },
  });
  const tier4StringReport = JSON.parse(tier4String.content[0].text);
  check(
    "one-line controls validate as shipped",
    tier4StringReport.valid && tier4StringReport.tier4KeysUsed.length === 0,
    JSON.stringify(tier4StringReport)
  );

  const addonSchema = JSON.parse(readFileSync(join(HERE, "../../../contract/schemas/rgx-addon.schema.json"), "utf8"));
  const validateAddon = createValidateAddon({ schema: addonSchema, Ajv: Ajv2020 });
  for (const { name, opts, valid: expected, tier4 = [] } of engineCases) {
    if (opts === null) continue; // MCP's transport requires a JSON object.
    const reply = await client.callTool({ name: "rgx_validate_addon", arguments: { opts } });
    const report = JSON.parse(reply.content[0].text);
    const { note, ...engineReport } = report;
    check("shared validation parity: " + name,
      JSON.stringify(engineReport) === JSON.stringify(validateAddon(opts)) && report.valid === expected
        && JSON.stringify(report.tier4KeysUsed) === JSON.stringify(tier4), JSON.stringify(report));
  }

  console.log("\n== rgx_audit_lua (RGX-Hello's actual Lua files) ==");
  const audit = await client.callTool({ name: "rgx_audit_lua", arguments: { path: helloPath } });
  const auditReport = JSON.parse(audit.content[0].text);
  console.log(JSON.stringify(auditReport, null, 2));
  check("RGX-Hello's Lua is clean of unsafe patterns", auditReport.clean === true, JSON.stringify(auditReport.findings));

  console.log("\n== rgx_audit_lua (restricted-aura fixtures) ==");
  const fixtureAudit = await client.callTool({
    name: "rgx_audit_lua",
    arguments: { path: join(HERE, "fixtures") },
  });
  const fixtureReport = JSON.parse(fixtureAudit.content[0].text);
  console.log(JSON.stringify(fixtureReport, null, 2));
  const safeAuraFindings = fixtureReport.findings.filter((finding) => finding.file === "aura-safe.lua");
  const unsafeAuraFindings = fixtureReport.findings.filter(
    (finding) => finding.file === "aura-unsafe.lua" && finding.detector === "raw_aura_plumbing"
  );
  const expectedUnsafeAuraLines = [3, 10, 11, 12, 15, 17, 19, 21, 22, 23, 29, 31, 32, 35, 36, 37, 38, 41, 43, 44];
  check("RGXAuras consumer usage passes the restricted-aura audit", safeAuraFindings.length === 0, JSON.stringify(safeAuraFindings));
  check(
    "raw aura plumbing fails the restricted-aura audit",
    JSON.stringify(unsafeAuraFindings.map((finding) => finding.line)) === JSON.stringify(expectedUnsafeAuraLines),
    JSON.stringify(unsafeAuraFindings)
  );
  check(
    "raw aura findings remain complete across files",
    fixtureReport.findings.some((finding) => finding.file === "z-aura-unsafe.lua"
      && finding.line === 1
      && finding.detector === "raw_aura_plumbing"),
    JSON.stringify(fixtureReport.findings)
  );
  const orderedFiles = fixtureReport.findings.map((finding) => finding.file);
  check(
    "directory audit findings are deterministic by file",
    JSON.stringify(orderedFiles) === JSON.stringify([...orderedFiles].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))),
    JSON.stringify(orderedFiles)
  );

  // The audit is a Lua source scanner: non-.lua paths are refused outright.
  const refusedAudit = await client.callTool({
    name: "rgx_audit_lua",
    arguments: { path: join(HERE, "fixtures", "aura-malformed.txt") },
  });
  check("non-lua paths are refused by the source audit",
    refusedAudit.isError === true
      && (refusedAudit.content?.[0]?.text ?? "").includes(".lua"),
    JSON.stringify(refusedAudit).slice(0, 200));

  // Parse-failure coverage stays out of the repo tree (lua-check scans every
  // in-repo .lua), so the malformed source is written to the OS tempdir.
  const malformedPath = join(tmpdir(), "rgx-malformed-audit-fixture.lua");
  writeFileSync(malformedPath, "local x = {\n");
  const malformedAudit = await client.callTool({
    name: "rgx_audit_lua",
    arguments: { path: malformedPath },
  });
  const malformedReport = JSON.parse(malformedAudit.content[0].text);
  check(
    "unparseable Lua fails the source audit closed",
    malformedReport.clean === false
      && malformedReport.findings.some((finding) => finding.detector === "lua_parse_error" && finding.line === 2),
    JSON.stringify(malformedReport)
  );
} finally {
  await client.close();
}

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : failures + " CHECK(S) FAILED"}`);
process.exit(failures === 0 ? 0 : 1);
