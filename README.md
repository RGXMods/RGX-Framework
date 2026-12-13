# RGX-Framework


`v2.27.0` recovers malformed profile stores, retries failed options tabs, and keeps DataBroker displays up to date when a source registers again. See the [release notes](docs/changelogs/2.27.0.md).

**One dependency. Everything your addon suite needs.**

RGX-Framework is a modern, self-contained WoW addon framework for Retail,
WoW Forever (beta), Classic Era, TBC, Wrath/Titan, Cataclysm, and Mists. One shared dependency
provides events, timers, hooks, slash commands, minimap buttons, options panels,
database profiles, DataBroker, media, dropdowns, UI controls, and a visual design
system. It is not a player-facing addon; it loads silently and exposes an API.

---

## Quick Start
**Latest published release:** [`v2.27.0`](https://github.com/RGXMods/RGX-Framework/releases/tag/v2.27.0)

**1. Declare the dependency:**

```toc
## RequiredDeps: RGX-Framework
## SavedVariables: MyAddonDB
```

**2. Declare your addon — one call:**

```lua
-- Line 1 of MyAddon.lua is the addon. RGXAddon is a framework-provided
-- global; RequiredDeps guarantees it exists. No local, no assert.
RGXAddon "MyAddon" {
    slash   = "myaddon",              -- /myaddon opens the options panel
    minimap = "Interface\\AddOns\\MyAddon\\media\\logo.tga",
    db      = { enabled = true, volume = 80 },   -- SavedVariables proxy on addon.db
    every   = {
        heartbeat = { 30, function(self, timer)
            self.heartbeatTicks = (self.heartbeatTicks or 0) + 1
        end },
    },
    options = {
        General = {
            { section = "Settings" },
            { toggle = "enabled", label = "Enable Addon" },
            { slider = "volume",  label = "Volume", min = 0, max = 100 },
        },
    },
    onInit = function(self)
        self:RegisterEvent("PLAYER_LOGIN", function()
            self:Print("Ready!")
        end)
    end,
    welcome = "loaded — /myaddon for options",
}
```

That is a **complete addon**: profile-aware saved settings, a tabbed options
panel with db-bound controls, a slash command, a minimap button, branded chat
output, and lifecycle work routed through scoped framework methods. The `addon`
object carries `RegisterEvent`, `RegisterUnitEvent`, `RegisterMessage`, `After`,
`Every`, `Print`, `Warn`, and `Error`, so consumers do not need raw WoW plumbing.

> Declarative `on` triggers, one-line controls, named `every` timers and
> `options.columns` all ship today; see the [Declarative API](docs/DECLARATIVE-API.md).
> Use scoped methods for behavior that is not declarative.

**3. À la carte — individual systems when you need them:**

```lua
-- Events (id string enables targeted unregistration)
RGX:RegisterEvent("PLAYER_LOGIN", function() print("logged in") end, "myAddon-login")

-- Timers
RGX:After(1.0, function() print("one second later") end)

-- Fonts — one-line DB-bound style UI, one-line application
local Fonts = RGX:GetFonts()
Fonts:AttachStyleSelector(parent, db, "titleText")
Fonts:ApplyStyle(myLabel, db.titleText)

-- Colors
myFontString:SetTextColor(RGX:GetColors():GetRGB("primary"))

-- Minimap button with custom click handling
RGX:CreateMinimapButton({
    name = "MyAddonMinimap",
    icon = "Interface\\AddOns\\MyAddon\\media\\logo.tga",
    onLeftClick = function() myPanel:Open() end,
})

-- Slash command with a custom handler
RGX:RegisterSlashCommand("myaddon", function(msg) print("/myaddon:", msg) end, "MYADDON")
```

For module-dependent code, wrap in `OnReady`:

```lua
RGX:OnReady(function()
    local Fonts = RGX:GetFonts()
    local Colors = RGX:GetColors()
    local Textures = RGX:GetTextures()
    local Drops = RGX:GetDropdowns()
    local UI = RGX:GetUI()
    local MM = RGX:GetMinimap()
end)
```

Core-only APIs (events, timers, hooks, slash commands) are available immediately — no `OnReady` needed.

---

## What It Provides

| Category | Details |
|---|---|
| **Lifecycle** | `OnReady`, `OnLogin`, module readiness tracking |
| **Events & Messages** | Blizzard event registration + internal message bus + module-local emitters |
| **Timers** | `After`, `Every`, `CancelTimer` — native OnUpdate driver, no C_Timer |
| **Hooks** | Post-hooks via `hooksecurefunc` — safe for Blizzard UI functions |
| **Slash Commands** | `RegisterSlashCommand` — no raw SLASH_X boilerplate |
| **Combat Queue** | `QueueForCombat`, `SafeShow`, `SafeHide`, `SafeSetPoint`, and more |
| **Fonts** | 40 bundled + 4 WoW defaults (44 total), 10 blocked in unavailableFonts, grouped dropdowns, style objects |
| **Colors** | Named palette, class/quality/power colors, color math, wrapping, picker integration |
| **Textures** | Statusbar registry and dropdown controls |
| **Dropdowns** | Nested UIDropDownMenu with auto-width, inline buttons, dual-schema items |
| **UI Controls** | Slider, toggle, label, dropdown, color picker, section, preview, reset button |
| **Options Panels** | Tabbed settings windows registered with WoW Settings |
| **Minimap** | Circular-drag buttons with persistent angle, tooltip, show/hide |
| **Design** | Static brand palette (`primary`, `accent`, `border`, etc.) + visual building blocks |
| **DataBroker** | Data sources for minimap and datatext displays |
| **Sound** | Level-up sound system with variant playback and SavedVar integration |

---

## Interoperability

RGX-Framework runs without third-party libraries.

| Integration | What works |
|---|---|
| `RGXDataBroker` | Native registry. Use `RGX:GetDataBroker()` to publish or observe RGX data objects. |
| LibSharedMedia-3.0 | Optional, read-only sound discovery. When available through LibStub, RGX reads `HashTable("sound")` and, if supported, listens for `LibSharedMedia_Registered` to rescan after sound registrations. RGX does not publish sounds back to that library. An addon that exposes a lazy `ScanSoundFiles()` export or a `List("aura")`/`AuraSound(key)` catalog must opt in with `RGXSharedMedia:RegisterProvider(name)` before a scan calls those helpers; reading an addon's exported data tables stays automatic. |
| LibDataBroker-1.1 (LDB) | Optional two-way bridge. When the real library is already installed through LibStub, every RGX data object is mirrored into LDB and every LDB data object becomes readable through the RGX registry. Attribute writes stay live in both directions, and a name owned by both registries before activation is left untouched and logged once. RGX never publishes a fake `LibDataBroker-1.1` ID and never vendors the library. |
| LibDBIcon | Optional one-call migration. `RGX:GetMinimap():CreateFromDataObject(name, object, db)` accepts a LibDBIcon data object and its saved table, keeping `minimapPos`, `hide`, `lock`, `OnClick`, `OnTooltipShow` and live `icon` changes. Existing RGX minimap buttons are unchanged. |

Bridge status is readable at runtime:

```lua
local DB = RGX:GetDataBroker()
DB:IsLDBBridgeActive()   -- true once the real LibDataBroker-1.1 is bridged
DB:EnableLDBBridge()     -- manual retry; also runs automatically at load and login
```

With no LibStub or no LibDataBroker-1.1 present, the bridge is inert and the framework behaves exactly as before.

Migrating a LibDBIcon caller keeps the same data object and saved table:

```lua
-- Before
LibDBIcon:Register(name, object, MyAddonDB.libdbicon)

-- After
RGX:GetMinimap():CreateFromDataObject(name, object, MyAddonDB.libdbicon)
```

The call reads `object.icon`, `OnClick` and `OnTooltipShow`, and persists `minimapPos`, `hide` and `lock` in the table it is given. Later icon changes are applied with `btn:SetIcon(pathOrFileID)` or automatically when the same name changes through the RGX registry.

## Module Reference

| Module | Global | `RGX:Get*()` | Status |
|---|---|---|---|
| Core | `RGXFramework` | — | Active |
| Fonts | `RGXFonts` | `GetFonts()` | Active |
| Colors | `RGXColors` | `GetColors()` | Active |
| Textures | `RGXTextures` | `GetTextures()` | Active |
| Dropdowns | `RGXDropdowns` | `GetDropdowns()` | Active |
| UI | `RGXUI` | `GetUI()` | Active |
| ColorPicker | `RGXColorPicker` | `GetColorPicker()` | Active |
| Minimap | `RGXMinimap` | `GetMinimap()` | Active |
| Design | `RGXDesign` | `GetDesign()` | Active |
| DataBroker | `RGXDataBroker` | `GetDataBroker()` | Active |
| Sound | `RGXSound` | `GetSound()` | Active |
| SharedMedia | `RGXSharedMedia` | `GetSharedMedia()` | Active |
| PetBattles | `RGXPetBattles` | `GetPetBattles()` | Active |
| Profession | — | `GetProfession()` | Active |
| Combat | `RGXCombat` | `GetCombat()` | Active |
| Reputation | `RGXReputation` | `GetReputation()` | Active |
| Achievement | `RGXAchievement` | `GetAchievement()` | Active |
| LevelUp | `RGXLevelUp` | `GetLevelUp()` | Active |
| Collectibles | `RGXCollectibles` | `GetCollectibles()` | Active |
| Loot | `RGXLoot` | `GetLoot()` | Active |
| Quest | `RGXQuest` | `GetQuest()` | Active |
| Honor | `RGXHonor` | `GetHonor()` | Active |
| Delves | `RGXDelves` | `GetDelves()` | Active |
| Housing | `RGXHousing` | `GetHousing()` | Active |
| TradingPost | `RGXTradingPost` | `GetTradingPost()` | Active |
| Prey | `RGXPrey` | `GetPrey()` | Active |

Every in-tree module is loaded by the XML loader. There are no dormant modules.

---

## Font Coverage

**Available (19 families, 30 names):**

Sans/UI: Inter, Ubuntu, Liberation Sans, DejaVu Sans, DejaVu Sans Condensed, Lato, Poppins, Rajdhani
Serif: Crimson Text
Monospace: IBM Plex Mono, JetBrains Mono
Display: Bebas Neue, Bangers, Creepster, Anton
Pixel: Press Start 2P, Silkscreen, VT323
Fantasy: Uncial Antiqua
WoW defaults: Friz Quadrata, Arial Narrow, Morpheus, Skurri

**Temporarily unavailable (10 fonts with corrupted assets):** Montserrat, Merriweather, Playfair Display, Oswald, Orbitron, Audiowide, Cinzel — blocked in `unavailableFonts` until asset files are replaced.

Total: 40 bundled (30 available + 10 blocked) + 4 WoW defaults (Friz Quadrata, Arial Narrow, Morpheus, Skurri) = 44 registered, 34 selectable.

Font pack addons can extend the registry at runtime with `Fonts:RegisterFontPack(addonName, defs)`.

---

## Wiki

Full documentation lives in the [`docs/`](docs/) directory. The packaged addon
also includes [`AGENTS.md`](AGENTS.md) for AI agents; it points to the matching
source docs and tells agents to obtain reference data themselves.

### Getting Started

- **[Super Simple Integration](docs/SUPER-SIMPLE.md)** — the absolute minimum code to use RGX
- **[Migration Guide](docs/MIGRATION.md)** — moving an addon onto RGX-Framework

### Core Systems

- **[Architecture](docs/ARCHITECTURE.md)** — load order, module registration, `...` varargs pattern, lifecycle, timer driver, event dispatch, combat queue
- **[API Reference](docs/API.md)** — complete public API by module (every method, every parameter)
- **[Troubleshooting](docs/TROUBLESHOOTING.md)** — common issues and fixes

### Module Deep-Dives

- **[Fonts System](docs/FONTS.md)** — registry, blocklist, style objects, dropdown schemas, UI controls, flag helpers, dual-schema design
- **[Dropdowns System](docs/DROPDOWNS.md)** — nested menus, auto-width, inline buttons, item normalization, MenuUtil vs legacy compat
- **[Theming & Design](docs/THEMING.md)** — color palette, font styling conventions, texture system, consistent UI patterns
- **[Timer Bars](docs/TIMERS.md)** — LibCandyBar-3.0 replacement: frame-based countdown/progress bars, completion/cancel callbacks, pooled-consumer compatibility fields

### Localization

RGX-Framework ships complete WoW client locale coverage for its own
user-facing output across all twelve WoW client locales: **enUS** (base),
**deDE**, **esES**, **esMX**, **frFR**, **itIT**, **koKR**, **ptBR**,
**ptPT**, **ruRU**, **zhCN**, **zhTW**. The framework's own slash-command
output, control fallback labels, and reputation rank names are
read from a single locale registry (`libraries/locale/locale.lua` +
`libraries/locale/overrides.lua`). The English base loads unconditionally and
every non-English block is guarded on `GetLocale()`, so untranslated keys
fall through to English with no nil leaks.

Consumer addons inherit the same convention via the
`RGXLocale:NewLocale(addonName, locale, isDefault)` registry documented in
`docs/ROADMAP.md` and `libraries/locale/locale.lua`: register one `enUS` base
table plus guarded per-locale blocks. The frozen per-consumer
`Handle:SetLocale` / `Handle:GetLocale` wire-scope contract in
`libraries/sound/sound.lua` is unchanged.

### Design & Philosophy

- **[Foundation Decisions](docs/FOUNDATION.md)** — which capabilities RGX owns, and why
- **[Roadmap](docs/ROADMAP.md)** — profile/database system, SharedMedia drop-in, pack system, localization, longer-term plans
- **[Studio Roadmap](docs/STUDIO-ROADMAP.md)** — separate Tauri visual authoring product, contract and preview boundaries, phased delivery
- **[Distribution](docs/DISTRIBUTION.md)** — runtime package boundary, checksums, and installation
- **[Releasing an RGX addon](docs/ADDON-RELEASE.md)** — the shared CI, packager and release flow every addon copies, with templates

### Other

- **[Changelog](docs/CHANGES.md)** — current version release notes
- **[Font Sources & Licenses](docs/FONT-SOURCES.md)** — attribution for all bundled fonts
- **[Declarative API](docs/DECLARATIVE-API.md)** — the `RGXAddon` authoring surface, verified against source

---

## Source Contract Conformance

RGX-Framework temporarily maintains an [MCP](https://modelcontextprotocol.io) server at [`tools/rgx-mcp/`](tools/rgx-mcp/) as a source-tree contract-conformance fixture. It gives CI and framework contributors tools that read the canonical schema and docs:

| Tool | What it does |
|---|---|
| `rgx_validate_addon` | Validate an `RGXAddon` opts table against `contract/schemas/rgx-addon.schema.json` |
| `rgx_audit_lua` | Scan Lua for unsafe patterns the framework prevents (raw `C_Timer`, manual event frames, `SLASH_` globals, unguarded `SetAttribute`, raw aura event/API plumbing, raw hook reassignment) |
| `rgx_generate_addon` | Emit a contract-congruent addon Lua file using only shipped keys |
| `rgx_get_contract` | Return the schema + declarative API reference for agent context |
| `rgx_edit_definition` | Source-development slice: strictly normalize/import/patch/export one label definition using shared authoring logic; emits data only |

The source-development [definition round trip](docs/UI-CONTROLS.md#definition-round-trip-source-development-slice)
adds a small external editor (`node tools/editor/serve.mjs`, loopback only) and
in-game `/rgxf editor` adapter over the same versioned data contract. This slice
is source-only (not in the addon package) and is not a complete Studio application
or Blizzard Edit Mode integration. Browser/WoW visual checks remain required.

Read-only by design — it never edits repos, commits, or touches the game.
An MCP-capable harness can configure it using the source `.mcp.json` example (run
`npm ci` once in `tools/rgx-mcp/`); discovery varies by harness. It is optional,
source-only, and excluded from the WoW addon release. The framework's essential
API is the [runtime Lua interface](docs/API.md) used by dependent addons. Its
schema and reusable authoring logic also remain framework-owned; future Studio
consumes that foundation rather than replacing it. See the
[API/contract/MCP comparison](docs/RGX-MCP.md#runtime-api-contract-and-mcp).
RGX-Framework publishes only the framework addon package. See
[`docs/DISTRIBUTION.md`](docs/DISTRIBUTION.md).

---

## Compatibility

- **Clients:** Retail `120107`, WoW Forever (beta) `16001`, Classic Era `11509`, TBC `20506`, Wrath/Titan `38002`, Cataclysm `40402`, Mists `50504`
- **Distribution:** one runtime-only addon package; see [Distribution](docs/DISTRIBUTION.md)
- `C_AddOns.GetAddOnMetadata` and `GetAddOnMetadata` both handled
- `ColorPickerFrame` old API and `ColorPickerInteraction` new API both handled
- `Settings.RegisterCanvasLayoutCategory` and `InterfaceOptions_AddCategory` both handled
- **Source conformance tooling:** temporary in-tree MCP fixture for CI; not a published product

---

## Support

- **GitHub:** https://github.com/RGXMods/RGX-Framework
- **Issues:** https://github.com/RGXMods/RGX-Framework/issues
- **Discord:** https://realmgx.com

---

## License

[MIT](LICENSE.txt) for framework code. Bundled fonts retain their own open licenses — see [docs/FONT-SOURCES.md](docs/FONT-SOURCES.md) for attribution.
