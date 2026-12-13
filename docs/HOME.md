# RGX-Framework

> Release candidate: **RGX-Framework.toc** is `v2.26.0`; published stable is `v2.25.10`.

**A modern WoW addon framework — one dependency, everything included.**

RGX-Framework is a single `RequiredDeps` entry that provides a declarative addon front door, events, timers, hooks, combat queueing, slash commands, saved-variable profiles, fonts, colors, a color picker, textures, dropdowns, UI controls, a theming system, tooltips, aura scanning, minimap buttons, sound playback, DataBroker support, and more. No embedding. No version conflicts. No library chains.

Current release `v2.25.10` supports Retail `120107`, WoW Forever beta `16001`,
Classic Era `11509`, TBC `20506`, Wrath/Titan `38002`, Cataclysm `40402`, and
Mists `50504` from one runtime-only addon package.

> **Related:** [CurseForge](https://www.curseforge.com/wow/addons/rgx-framework) · [GitHub](https://github.com/RGXMods/RGX-Framework) · [Issues](https://github.com/RGXMods/RGX-Framework/issues) · [RGX-Hello (reference addon + test suite)](https://github.com/RGXMods/RGX-Hello)

---

## Quick Start — the whole addon in one call

```lua
-- MyAddon.toc
## Interface: 120107
## Title: MyAddon
## RequiredDeps: RGX-Framework
## SavedVariables: MyAddonDB

MyAddon.lua
```

```lua
-- MyAddon.lua — this is the entire addon
RGXAddon "MyAddon" {
    slash   = "myaddon",
    minimap = true,
    db      = { enabled = true, volume = 80 },
    every   = {
        heartbeat = { 30, function(self, timer)
            self.heartbeatTicks = (self.heartbeatTicks or 0) + 1
        end },
    },
    options = {
        General = {
            { toggle = "enabled" },
            { slider = "volume", min = 0, max = 100, suffix = "%" },
        },
    },
    welcome = "loaded — /myaddon for options",
}
```

That gives you saved settings with profiles, a tabbed options panel with controls that save **and restore**, a named repeating timer, a slash command, a minimap button whose position persists, and branded chat output. Every key works bare with assumed arguments and accepts an advanced form when you need more — see [[Declarative API]].

`local RGX = _G.RGXFramework` remains available for à la carte use ([[Quick Start]]) — it is the escape hatch, not the front door.

---

## Why RGX?

| Problem | Without RGX | RGX |
|---|---|---|
| Dependency model | Select/compose libraries; often embedded | One shared `RequiredDeps` entry |
| Version conflicts | Library version arbitration at runtime | Single shared instance |
| Addon setup | Assembling separate addon, database and config libraries | `RGXAddon "Name" { }` |
| Options UI | Separate config-definition and widget libraries | Supported declarative forms plus shared UI/design primitives |
| Safety infrastructure | Library guarantees plus consumer integration | Centralized dispatch, lockdown guards and documented restricted-value adapters; client evidence still required |
| Authoring contract | Primarily Lua runtime library interfaces | Canonical schema/shared engine, validation/generation/audit adapters and conformance fixtures |

---

## Module Overview

The complete machine-readable inventory is `contract/schemas/rgx-capability.registry.json` (issue #133): **32 registered modules — 15 library and 17 game — across 31 directories**, plus the Core, research and replacement records. The table below is a convenience subset, not the authoritative full inventory; implementation and per-client validation are separate states.

| Module | Global | Getter | Status |
|---|---|---|---|
| Core (events, timers, hooks, slash, combat queue, db) | `RGXFramework` | — | Active |
| Fonts | `RGXFonts` | `RGX:GetFonts()` | Active |
| Colors | `RGXColors` | `RGX:GetColors()` | Active |
| ColorPicker | `RGXColorPicker` | `RGX:GetColorPicker()` | Active |
| Textures | `RGXTextures` | `RGX:GetTextures()` | Active |
| Dropdowns | `RGXDropdowns` | `RGX:GetDropdowns()` | Active |
| Design | `RGXDesign` | `RGX:GetDesign()` | Active |
| UI | `RGXUI` | `RGX:GetUI()` | Active |
| Tooltip | `RGXTooltip` | `RGX:GetTooltip()` | Active |
| Auras | `RGXAuras` | `RGX:GetAuras()` | Active |
| Minimap | `RGXMinimap` | `RGX:GetMinimap()` | Active |
| Sound | `RGXSound` | `RGX:GetSound()` | Active |
| DataBroker | `RGXDataBroker` | `RGX:GetDataBroker()` | Active |
| SharedMedia | `RGXSharedMedia` | `RGX:GetSharedMedia()` | Active |
| PetBattles | `RGXPetBattles` | `RGX:GetPetBattles()` | Active |
| Combat | `RGXCombat` | `RGX:GetCombat()` | Active |
| Reputation | `RGXReputation` | `RGX:GetReputation()` | Active |

All modules load from `RGX-Framework.xml`; there are no dormant modules.

---

## Wiki Pages

### Start Here

- [[Declarative API]] — the `RGXAddon` front door: shipped keys, bare/advanced forms, controls, layout model
- [[Quick Start]] — TOC setup, à la carte integration, complete examples
- [[Architecture]] — load order, module registration, lifecycle
- [[API Reference]] — full public API

### Module Deep-Dives

- [[Fonts]] · [[Dropdowns]] · [[Colors]] · [[ColorPicker]] · [[UI Controls]] · [[Textures]] · [[Theming]] · [[Tooltip]] · [[Auras]] · [[Minimap]] · [[Sound]] · [DataBroker](API.md#databroker-rgxdatabroker)

### Tooling & Testing

- [[RGX-MCP]] — the temporary source-only conformance fixture used by CI
- [[Testing]] — RGX-Hello, the reference addon and in-game visual test suite

### Guides

- [[Migration]] — moving an addon onto RGX-Framework
- [[Troubleshooting]] — common issues, debug mode
- [[Distribution]] — release assets, flavor metadata, package boundary, installation
- [[Studio Roadmap]] — future product boundary and production gate
- [[Changelog]] — current and historical releases

---

## Versions

Framework releases are tagged `vX.Y.Z`, published to GitHub, and uploaded to
CurseForge when its project ID and secret are configured. The canonical
changelog is [[Changelog]].
