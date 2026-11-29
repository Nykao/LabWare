# Product Requirements Document: LabWare — Antigravity-Style AI IDE for KiCad

- **Version:** 2.1 (Updated UX & Auto-Mode Clarification)
- **Date:** 28 November 2026
- **Status:** Active Blueprint (Phases 0–2 PASS; Phase 3 Engine Built)
- **Supersedes:** [PRD_LabWare.md](PRD_LabWare.md) (v0.3)
- **Incorporates:** [PRODUCT_REVIEW.md](PRODUCT_REVIEW.md) (findings R1–R13) and [skills/lab-review/SKILL.md](skills/lab-review/SKILL.md)
- **Primary Audience:** Electronics makers (hobbyists, students, tinkerers)

---

## 1. Vision & Core Purpose

**LabWare** is an **Antigravity-style unified Web IDE built on top of real KiCad**, giving electronics makers the full reliability of KiCad's established schematic engine plus a docked AI Agent that handles creation, editing, checking, and guidance in one seamless workspace:

1. **Stay in one IDE in Auto Mode (zero window-switching):** In **Auto Mode** (default), the maker never has to switch back and forth between LabWare and desktop KiCad. They describe what they want to build or change in the docked right-hand AI Agent panel, watch Antigravity-style live step progress (*Searching real KiCad symbols → Updating `.kicad_sch` → Running real `kicad-cli` ERC → Rendering schematic*), and see the real schematic update live in the center viewport.
2. **Real KiCad under the hood (zero fake data):** Every symbol comes from real installed KiCad `.kicad_sym` libraries (plus the datasheet-verified native `LabWare_Maker.kicad_sym` library), every schematic is a native `.kicad_sch` file on disk, every ERC report comes from real `kicad-cli sch erc`, and every preview is rendered by real `kicad-cli sch export svg`.
3. **Full manual KiCad power whenever needed:** Whenever the user wants hands-on manual EDA drawing, custom wiring, or PCB layout, **"Open in KiCad"** launches the active `.kicad_sch` directly in KiCad Schematic Editor (`eeschema`), and every `Cmd+S` in KiCad automatically syncs right back into LabWare's center viewport.

**Strict Assistant Boundary:** The docked AI Agent provides full flexibility (create, edit, fix ERC, explain, calculate, or guide manual KiCad steps), **strictly scoped to the currently active schematic tab** in the center viewport.

**Core Engineering Principle:**
> **Real KiCad is the schematic engine; the LLM proposes; deterministic code + `kicad-cli` validate and commit.**
> Zero custom EDA reimplementation, zero hallucinated pins, zero fake data.

---

## 2. Why Reset from v0.3 (and Why KiCad Companion)

The v0.3 app ([PRD_LabWare.md](PRD_LabWare.md)) tried to build a full custom web EDA + 3 synchronized architecture tabs (Functional, Logical, Electrical) + automotive/satellite showcases + mobile bench QR handoff + firmware codegen + DSL text editor. As documented in [PRODUCT_REVIEW.md](PRODUCT_REVIEW.md), that breadth broke core reliability:

| Previous Issue (`PRODUCT_REVIEW.md`) | Root Cause in v0.3 | Structural Fix in v2.0 (KiCad Companion) |
| :--- | :--- | :--- |
| **Cosmetic wiring disconnected from model (R11)** | Custom web canvas saved coordinates without binding electrical pins. | Eliminated custom canvas: manual wiring happens in **real KiCad Eeschema**, and programmatic wiring writes real pin-connected `.kicad_sch` wires verified by real `kicad-cli sch erc`. |
| **Hidden failed repairs (R9)** | UI recomputed ERC from surviving parts and showed `ERC: 0 errors` even when synthesis dropped an unresolved part. | Persistent revision diagnostics (`.labware/state.json`) merge into the unified Problems count so unresolved parts or failed repairs never disappear. |
| **Autosave wiped on navigation (R12)** | Returning to the start screen cleared browser storage and undo stack. | Projects are real `.kicad_sch` folders on disk with automatic versioned snapshots (`.labware/snapshots/`)—navigation never deletes user work. |
| **Stale AI edits overwriting manual edits (R13)** | Accepting an older AI proposal replaced the full model without checking the current state. | Strict **SHA-256 file hash concurrency guard** + KiCad `.lck` lockfile detection: if `.kicad_sch` changed on disk since the AI started, writes are blocked and offered for rebase/re-run. |
| **Wrong physical board clue (R1)** | Hardcoded board card misstated ESP32-S3-DevKitC-1 v1.1 USB connectors. | Official KiCad `.kicad_sym` libraries are primary; every bundled Maker `.kicad_sym` entry requires a verified manufacturer datasheet citation and automated audit test. |
| **UI & feature overload** | 3 tabs + showcases + bench server + firmware gen + DSL. | One clean 2-pane studio: **Live KiCad SVG Preview + Docked AI Assistant + Unified ERC/Safety + Live BOM**. |

### Explicitly Cut / Deferred Scope (Removed in Phase 0)
- Custom browser schematic editor / manual canvas drawing tools (replaced by real KiCad Eeschema)
- Functional & Logical architecture tabs and three-view synchronization
- Automotive instrument cluster & Satellite TV decoder showcase systems
- Hardcoded / pre-baked benchmark demo circuits exposed in the UI
- Mobile bench QR handoff server & offline bench HTML
- Step-by-step Build Guide wizard & Firmware pin-map codegen (`pins.h` / `pins.py`)
- Two-way netlist DSL text editor

---

## 3. Hard Product Rule: Zero Fake Data

1. **No fake/canned AI outputs in the app:** Zero hardcoded demo circuits masquerading as AI output, and zero silent mock fallbacks when the Gemini API key is missing or fails. Missing configuration or provider errors must surface transparently.
2. **Real KiCad components only:** Every symbol placed in a schematic must exist in either the **official installed KiCad `.kicad_sym` libraries** or the **datasheet-verified LabWare Maker `.kicad_sym` library** (native KiCad format embedded into `.kicad_sch`'s `lib_symbols` block so KiCad opens it with zero missing `?` symbols). Never invent symbols or pins.
3. **Real KiCad validation & rendering only:** Schematic previews are rendered directly by `kicad-cli sch export svg`; authoritative ERC comes directly from `kicad-cli sch erc`; BOM exports come directly from the real `.kicad_sch` / `kicad-cli`.
4. **Honest diagnostics:** Unresolved components, failed repairs, ERC violations, and Maker Safety warnings are never hidden or zeroed out.
5. **Honest test labeling (per [lab-review](skills/lab-review/SKILL.md)):** Deterministic stubs are permitted **only inside isolated unit/contract tests** and must be explicitly labeled. All integration tests and **all mandatory User Acceptance Tests (UAT)** run against **real installed KiCad (`kicad-cli` + KiCad GUI), real symbol libraries, live Gemini API, and a real browser**.

---

## 4. Target User & Core Workflow

### Target User
Electronics makers (beginners to experienced hobbyists) building real circuits with microcontrollers (ESP32, Arduino, Raspberry Pi Pico), breakout modules (sensors, displays, motor drivers, relays, LiPo chargers), and discrete/IC parts—who want real KiCad files they can edit, trust, and later take to PCB layout.

### Core User Workflow
1. **Create or Open a Real KiCad Project:**
   - Enter a plain-language prompt to create a new real KiCad project folder (default under `~/Documents/LabWareProjects/<project-name>/`), **or**
   - Open **any existing `.kicad_sch` project** anywhere on disk.
2. **Generate & Inspect:**
   - LabWare streams truthful stages (`Safety check` → `Searching real KiCad symbols` → `Building .kicad_sch` → `Running real kicad-cli ERC & Maker Safety` → `Repairing issues` → `Rendering KiCad SVG preview`).
   - The crisp, real KiCad SVG preview opens side-by-side with the **AI Assistant**, **Unified Problems (ERC + Maker Safety)**, and **Live BOM**.
3. **Edit Manually in Real KiCad:**
   - Click **"Open in KiCad"** to launch the `.kicad_sch` directly in KiCad Eeschema.
   - Move parts, redraw wires, swap components, or annotate manually. Every time you press `Cmd+S` in KiCad, LabWare's file watcher automatically refreshes the live SVG preview, re-runs `kicad-cli sch erc` + Maker Safety, and updates the BOM.
4. **Edit with the Open-Schematic AI Assistant:**
   - **Review First (Default):** Ask *"Add an SSD1306 OLED display on the ESP32 I2C bus"* → LabWare computes a validated lossless `.kicad_sch` patch in a temporary copy, renders a **before/after real `kicad-cli` SVG preview** + exact **ERC delta** + list of changes → Click **Apply** (saves snapshot, verifies file hash, writes `.kicad_sch`, shows **"Reload in KiCad"** banner) or **Discard**.
   - **Auto-Edit:** Toggle to **Auto-Edit** → AI validates, snapshots, writes directly to `.kicad_sch`, updates preview & ERC, and provides **1-click Undo**.
   - **Ask Only:** Toggle to **Ask Only** → Ask *"Why is R1 10kΩ?"*, *"Show the MOSFET power dissipation math"*, or *"Walk me step-by-step through adding a reset button manually in KiCad"* without modifying disk files.

---

## 5. Antigravity-Style Unified IDE UX

- **Visual Theme:** Sleek **Dark Antigravity IDE chrome** by default framing a crisp, high-contrast KiCad schematic canvas, with a **1-click Dark / Light theme toggle** in the top/status bar.
- **Multi-Tab Center Canvas:** Users can keep **multiple `.kicad_sch` schematics open simultaneously in editor tabs** (switch tabs, close tabs, open/create additional schematics), just like files in Antigravity IDE.
- **Toggleable Bottom Panel:** Antigravity-style collapsible bottom drawer (toggled from the bottom status bar or `` Cmd/Ctrl+` ``) housing **Problems** (real `kicad-cli` ERC + Maker Safety), **KiCad CLI / Sync Log** (live real command output), and **BOM**.
- **Docked Right AI Agent (`Auto` Default):** Scoped strictly to the active center schematic tab, displaying collapsible Antigravity-style step progress cards, mode selector (**Auto** default | **Review First** | **Ask Only**), and 1-click Undo.

```text
+----------------------------------------------------------------------------------------+
| LabWare IDE  | [New] [Open] | Active: esp32-weather.kicad_sch  [Undo] [Export] [KiCad] |
+---+------------------+-----------------------------------------------+-----------------+
|   | EXPLORER         | [esp32-weather.kicad_sch x] [led-test.kicad_sch x] [+]          |
| E | > Projects       +-----------------------------------------------+ AI AGENT        |
| x | > Components     | Zoom: [-][100%][+][Fit]   [Current | Diff]    | [Auto*] [Rev]   |
| p |   R1 10k [Lock]  |                                               | [Ask]           |
|   |   U1 ESP32       |            LIVE KICAD SVG VIEWPORT            +-----------------+
| S | > Snapshots      |         (Rendered by real kicad-cli)          | Active tab:     |
| y |   snap-004       |                                               | esp32-weather   |
| m |                  |  - Multiple schematics open in center tabs    |                 |
|   |                  |  - Zero window-switching in Auto Mode         | > Searched syms |
| H |                  |  - Auto-refreshes live on KiCad Cmd+S         | > Patched .sch  |
| i |                  +-----------------------------------------------+ > ERC: 0 err    |
| s |                  | [Problems (0)] [KiCad Output] [BOM (6)]   [v] | Added OLED on   |
|   |                  |  0 ERC errors · 0 Maker safety warnings       | I2C bus [Undo]  |
+---+------------------+-----------------------------------------------+-----------------+
| KiCad 10.0.6 · 223 libs | ERC: 0 | Sync: Clean | [Panel ^] | [Dark/Light] | Gemini 3.8 |
+----------------------------------------------------------------------------------------+
```

---

## 6. Technical Architecture (Pure TypeScript Monorepo)

Refactor the existing `pnpm` + TypeScript monorepo in place (keeping React 19, Vite, Zustand, Hono, Zod, `@google/genai`, Vitest):

- **`packages/core`** — Pure TypeScript deterministic libraries:
  - `kicad-cli/` (Module 1: KiCad installation detection, `kicad-cli` wrappers for ERC, SVG/PDF/BOM/netlist export, desktop launcher)
  - `symbols/` (Module 2: Lossless `.kicad_sym` parser, official KiCad library indexer, bundled datasheet-verified LabWare Maker `.kicad_sym` library)
  - `schematic/` (Module 3: Lossless S-expression CST parser/serializer for `.kicad_sch`, pin world-coordinate solver, orthogonal wire/label patch engine, snapshot manager, `.lck` & SHA-256 concurrency guard)
  - `validation/` (Module 4: `kicad-cli sch erc` parser + deterministic Maker Safety checker + unified diagnostic merger)
- **`apps/server`** — Local Hono + Node backend (holds `GEMINI_API_KEY` server-side, manages local KiCad workspace & file watching):
  - `/api/health` — Live status of KiCad version, `kicad-cli` path, indexed symbol library count, and Gemini API configuration
  - `/api/projects/*` — List, create, open (any `.kicad_sch` path), watch (SSE file-change stream), open in desktop KiCad, snapshot list & 1-click undo/restore, live SVG preview, BOM & exports
  - `/api/generate` (Module 6) — Streaming SSE prompt-to-schematic generation
  - `/api/assistant` (Module 7) — Open-schematic AI Assistant (`Review First`, `Auto-Edit`, `Ask Only`)
- **`apps/web`** — Clean React 19 + Vite companion UI (Module 5 + Module 6/7 UI).

---

## 7. Functional Breakdown by Module (7 Modules)

### Module 1: KiCad Runtime & CLI Bridge (`@labware/kicad-cli`)
**Goal:** Reliably detect and drive the local KiCad installation with zero mocked outputs.

- `KCD-1`: Auto-detect local KiCad install (macOS `/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli`, PATH, or `KICAD_CLI_PATH` env var), verify version (KiCad 8/9/10+), and locate official KiCad `.kicad_sym` library directories.
- `KCD-2`: Wrap real `kicad-cli` commands with structured TypeScript outputs and clean error reporting:
  - `runKicadErc(schPath)` → `kicad-cli sch erc --format json` (structured violations with pin coordinates, sheet, rule code, severity, description)
  - `exportSchematicSvg(schPath, outDir)` → `kicad-cli sch export svg`
  - `exportSchematicPdf(schPath, outPath)` → `kicad-cli sch export pdf`
  - `exportSchematicBom(schPath, outPath)` → `kicad-cli sch export bom`
  - `exportNetlist(schPath, outPath)` → `kicad-cli sch export netlist`
- `KCD-3`: `openInKicad(schPath)` launches the schematic cleanly in the user's desktop KiCad app.
- **Invariant:** If KiCad is missing or `kicad-cli` fails, return an explicit actionable diagnostic—never fabricate ERC or SVG output.

---

### Module 2: Real KiCad Symbol Index & Maker `.kicad_sym` Library (`@labware/symbols`)
**Goal:** Ground every component in real, verified KiCad symbol definitions.

- `SYM-1`: Parse real `.kicad_sym` S-expression files from the user's installed official KiCad symbol libraries (handling `extends` inheritance, multi-unit symbols, pin positions/orientations, pin electrical types, default reference prefixes, and properties).
- `SYM-2`: Build a fast local searchable index (`searchSymbols`, `getSymbol(libId)`, `extractLibSymbolSexpr(libId)`) usable by both the UI and Gemini tool calls.
- `SYM-3`: Ship a compact, 100%-datasheet-verified native KiCad library (`libraries/LabWare_Maker.kicad_sym` + metadata manifest with official datasheet URLs and verification dates) covering essential maker boards/modules not always present verbatim in KiCad defaults:
  - **Boards (exact verified variants):** `ESP32-DevKit-V1-30pin`, `ESP32-S3-DevKitC-1-v1.1` (verified Micro-USB UART + USB-C OTG, fixing **R1**), `Arduino-Uno-R3`, `Arduino-Nano-V3`, `Raspberry-Pi-Pico`, `Raspberry-Pi-Pico-W`.
  - **Modules:** `SSD1306-OLED-I2C`, `BME280-I2C-Breakout`, `HC-SR04-Ultrasonic`, `TP4056-LiPo-Charger`, `BSS138-I2C-LevelShifter`, `L298N-MotorDriver`, `TB6612FNG-MotorDriver`, `Relay-Module-5V-Opto`, `SG90-Servo`.
- `SYM-4`: Whenever a symbol from either official KiCad libraries or `LabWare_Maker.kicad_sym` is placed into a `.kicad_sch`, embed its exact `(symbol ...)` definition inside the schematic's `(lib_symbols ...)` block so desktop KiCad always renders it cleanly with zero missing-library `?` boxes.
- **Invariant:** Zero hallucinated library IDs or pin numbers; every Maker symbol carries a real source URL and passes pin-coordinate & `kicad-cli` parse verification.

---

### Module 3: Lossless `.kicad_sch` S-Expression Engine & Workspace Sync (`@labware/schematic`)
**Goal:** Read, inspect, create, and safely patch native `.kicad_sch` files while preserving manual KiCad edits verbatim and preventing data loss or conflicts.

- `SCH-1`: **Lossless S-Expression CST Parser & Writer:** Parse any real KiCad 8/9/10 `.kicad_sch` file into a structured AST while preserving untouched top-level and child S-expressions verbatim (manual graphics, text boxes, title blocks, custom wires, footprints, UUIDs) on round-trip writes.
- `SCH-2`: **Accurate Geometry & Pin-World-Coordinate Solver:** Compute exact schematic world coordinates `(x, y)` for every pin of every placed symbol accounting for symbol position, rotation (`0/90/180/270`), and X/Y mirroring—so programmatic wires and net labels land on the **exact** KiCad pin endpoint (guaranteed electrically connected in `kicad-cli sch erc`, permanently preventing **R11**).
- `SCH-3`: **Typed Atomic Schematic Operations:**
  - `createProject(dir, name)` → creates valid `<name>.kicad_pro` + `<name>.kicad_sch` + `.labware/` metadata dir
  - `addSymbol`, `removeSymbol`, `replaceSymbol`, `updateSymbolProperty` (Value, Footprint, MPN, Notes)
  - `connectPins` (orthogonal Manhattan wire routing with obstacle avoidance or clean named net labels + power/GND symbols)
  - `disconnectNet` / `renameNet` / `addNoConnect`
  - Auto-annotator & collision-free placement helper for newly added parts without disturbing existing manually placed components.
- `SCH-4`: **Real Workspace & File Watching:**
  - Configurable workspace root (default `~/Documents/LabWareProjects/`) plus **"Open any `.kicad_sch`"** file/path selector.
  - Live file watcher emits an event whenever `.kicad_sch` changes on disk (e.g., user presses `Cmd+S` in KiCad), computing the new SHA-256 hash and refreshing preview/ERC/BOM.
- `SCH-5`: **Safe Sync, Snapshots & Concurrency Guard (fixes R12 & R13):**
  - Before every AI write, save a timestamped snapshot in `.labware/snapshots/` (with revision ID, prompt summary, and pre-edit `.kicad_sch`) enabling instant **1-click Undo / Restore** across sessions.
  - Detect KiCad's `~<name>.kicad_sch.lck` lockfile so the UI clearly shows when KiCad has the schematic open (`Save in KiCad before AI edit` / `Reload in KiCad after AI write`).
  - Every AI write checks `expectedSha256 === currentDiskSha256` atomically before writing (temp file + atomic rename). If the user saved a manual edit in KiCad while the AI was running or a preview was open, **reject the stale write cleanly** and prompt to re-run on the latest file (**R13**).
  - Persist revision-level diagnostics (`.labware/state.json`) so unresolved synthesis/repair errors survive reload (**R9**).
- **Invariant:** Round-tripping any manually edited KiCad schematic preserves untouched elements verbatim and passes `kicad-cli sch erc` without format corruption.

---

### Module 4: Deterministic Validation — Real KiCad ERC + Maker Safety Layer (`@labware/validation`)
**Goal:** Combine KiCad's authoritative ERC with maker-focused hardware safety checks in one honest Problems panel.

- `VAL-1`: **Real KiCad ERC:** Invoke Module 1's `runKicadErc(schPath)` on every open, KiCad save, AI generation, and AI edit.
- `VAL-2`: **Deterministic Maker Safety Checker:** Parse the real netlist (`kicad-cli sch export netlist`) and symbol metadata from Module 2/3 to deterministically check:
  - **Mains / High Voltage (> 50 V AC/DC):** Hard safety decline at prompt stage + critical error if present in schematic.
  - **3.3 V vs 5 V Logic Mismatch:** 5 V signal connected directly to non-5 V-tolerant 3.3 V MCU pin (e.g., ESP32 / RP2040) without level shifting.
  - **Direct GPIO Inductive/High-Current Drive:** Relay coil, DC motor, solenoid, or servo driven directly from MCU GPIO without MOSFET/transistor/driver.
  - **Missing Flyback Diode:** Switched inductive load without freewheeling/flyback diode.
  - **Missing LED Current-Limiting Resistor:** LED tied directly between supply/GPIO and ground/supply without series resistance.
  - **Missing Common Ground:** Multi-rail / external power driver without shared `GND`.
  - **Lithium Battery Safety:** LiPo/Li-ion source without charging/protection IC/module.
- `VAL-3`: **Unified Diagnostics Output (fixes R9):** Merge `kicad-cli` ERC violations + Maker Safety findings + persistent revision diagnostics (e.g., unresolved synthesis parts) into one canonical list (`error` | `warning` | `info`) with plain-language explanations and target part refs/nets. Never report `0 errors` if any unresolved diagnostic remains.

---

### Module 5: Antigravity-Style Unified IDE Workspace (`@labware/web-studio`)
**Goal:** Replace temporary Phase 1–3 diagnostic tabs with a cohesive, Antigravity-style unified IDE so makers stay inside one workspace in Auto Mode without switching to KiCad.

- `UI-1`: **Dark Antigravity IDE Chrome + Theme Toggle:** Activity bar, collapsible left Explorer sidebar (Projects, Components + Lock toggles, Symbol Catalog search, Snapshot History), full-height center schematic viewport, collapsible right AI Agent panel, and bottom IDE status bar with Dark/Light theme toggle.
- `UI-2`: **Multi-Tab Center Schematic Canvas:** Open multiple `.kicad_sch` files simultaneously in tabs; each tab maintains its own zoom/pan state, live `kicad-cli` SVG preview, SSE disk watcher, ERC badge, and Before/After diff toggle.
- `UI-3`: **Toggleable Bottom Panel (Antigravity Terminal/Drawer Pattern):** Collapsible bottom panel toggled via status bar button or `` Cmd/Ctrl+` `` with tabs for **Problems** (real `kicad-cli` ERC + Maker Safety + persistent diagnostics), **KiCad CLI / Sync Log** (truthful real command & watcher log), and **Live BOM** (+ CSV/PDF/SVG exports).
- `UI-4`: **Seamless KiCad Escape Hatch:** Prominent **"Open in KiCad"** action in the top bar for optional manual EDA editing, `.lck` open indicator, automatic refresh on KiCad `Cmd+S`, and 1-click **Undo Snapshot**.

---

### Module 6: Prompt-to-Schematic Generation Engine (`@labware/generator`)
**Goal:** Convert a maker's plain-language prompt into a real, ERC-verified native `.kicad_sch` project using live Gemini + real KiCad symbol tools.

- `GEN-1`: **Live Gemini Only:** Uses `@google/genai` with server-side `GEMINI_API_KEY`. Zero mocked fallbacks.
- `GEN-2`: **Safety Pre-Check:** Decline AC mains / > 50 V prompts upfront with a clear explanation before running synthesis.
- `GEN-3`: **Tool-Grounded Real Symbol Selection:**
  - Provide Gemini with Module 2 tools (`search_symbols`, `get_symbol_pins`).
  - Require structured JSON output (validated via Zod) specifying exact tool-returned `libId`s, values, footprints (if available), pin-to-net connectivity (`REF.PIN -> NET`), and concise per-part `why` rationale.
- `GEN-4`: **Deterministic `.kicad_sch` Assembly & Layout:**
  - Module 3 embeds exact `lib_symbols`, places symbols left-to-right (power rails top, ground bottom, decoupling capacitors adjacent to ICs), computes exact pin coordinates, routes clean orthogonal wires / power symbols / net labels, and writes a real `.kicad_sch`.
- `GEN-5`: **Real `kicad-cli` ERC + Maker Safety Repair Loop:**
  - Run Module 4 (`kicad-cli sch erc` + Maker Safety) on the written schematic.
  - If errors occur, feed exact structured errors back to Gemini for up to **3 bounded repair attempts**.
  - Any unresolved symbol or remaining ERC/Safety error after repairs is saved to `.labware/state.json` and surfaced honestly in the UI (**R9**).
- `GEN-6`: **Truthful SSE Streaming:** Stream live stage status (`Safety` → `Symbol lookup` → `Schematic synthesis` → `KiCad ERC & Safety` → `Repair attempt N/3` → `Rendering preview`).

---

### Module 7: Open-Schematic AI Assistant (`@labware/assistant`)
**Goal:** Provide a flexible, high-trust AI assistant strictly bound to the currently open `.kicad_sch` file.

- `AST-1`: **Strict Open-Schematic Context:** Every message reads the current `.kicad_sch` directly from disk (with its SHA-256 hash), supplying the model with the live symbol list, values, pin connections, netlist, current `kicad-cli` ERC findings, and Maker Safety warnings. Politely declines requests unrelated to the open schematic.
- `AST-2`: **Three Operating Modes (1-click switch, `Auto` default):**
  1. **Auto (Default — Zero Window-Switching):** Generates validated delta operations → applies them to a staging copy → verifies with real `kicad-cli sch erc` + Maker Safety (running up to 2 self-repair passes if needed) → checks SHA-256 hash → saves snapshot → writes `.kicad_sch` → immediately refreshes the active center tab's live SVG preview & Problems panel with collapsible step progress cards and **1-click Undo**.
  2. **Review First:** Same validated staging + real `kicad-cli` ERC + `kicad-cli sch export svg` → shows exact change list, ERC delta, and **Before/After real SVG preview** right in the center tab → User clicks **Apply** (checks SHA-256 hash, saves snapshot, writes `.kicad_sch`) or **Discard**.
  3. **Ask Only (Read-Only):** Never writes to disk. Explains how the open circuit works, computes component sizing ("show the math"), troubleshoots ERC findings, answers "what if?" questions, or gives clear step-by-step instructions for making an edit manually in KiCad Eeschema.
- `AST-3`: **Preserve Manual KiCad Work (R13):**
  - Lossless AST patching touches **only** the targeted symbols/wires—never shifting or deleting unrelated manually placed KiCad symbols, wires, or notes.
  - If `.kicad_sch` changed on disk since the request started (or while a Review preview was open), **block the write**, explain that newer manual edits were detected, and offer **Re-run on latest schematic**.
  - Support optional **Pinned/Locked component refs** (stored in `.labware/state.json`) that the AI is forbidden from modifying or deleting.

---

## 8. Step-by-Step Iterative Delivery & Mandatory User Testing Gates

**Golden Rule:**
> **Develop and test one module/phase at a time. Never start Phase N+1 until Phase N passes ALL THREE exit gates:**
> 1. **Automated Test Gate:** `pnpm typecheck && pnpm test && pnpm build` green (plus live `kicad-cli` / live Gemini tests where applicable).
> 2. **Lab Review Gate:** Execute [skills/lab-review/SKILL.md](skills/lab-review/SKILL.md) and update [PRODUCT_REVIEW.md](PRODUCT_REVIEW.md) with real evidence.
> 3. **Mandatory Hands-On User Test Gate:** You test the phase directly in a **real browser + real KiCad** (zero fake data) using the phase checklist and give explicit **PASS** sign-off before proceeding.

---

### Phase 0: Environment Setup (Real KiCad + Gemini) & Repo Simplification
- **Deliverables:**
  - Install and verify real **KiCad (GUI + `kicad-cli` + official `.kicad_sym` libraries)** on macOS and confirm live `GEMINI_API_KEY` availability.
  - Strip all v0.3 bloat from the monorepo (Functional/Logical tabs, custom manual editor, showcases, bench handoff, firmware codegen, DSL view, hardcoded sample circuits) leaving a clean TypeScript skeleton.
- **Exit Gate 0:**
  - *Automated:* `kicad-cli --version` succeeds; official `.kicad_sym` directory detected; stripped monorepo builds and typechecks cleanly.
  - *Review:* Confirm zero fake/hardcoded circuits remain in production paths.
  - *User Test (You):* Run `kicad-cli --version`, launch KiCad desktop once to verify it opens cleanly, and verify LabWare's clean start screen displays real KiCad version + real Gemini status.

---

### Phase 1: Module 1 — KiCad Runtime & CLI Bridge
- **Deliverables:** `@labware/kicad-cli` implementing auto-detection, real `runKicadErc`, `exportSchematicSvg`, `exportSchematicPdf`, `exportSchematicBom`, `exportNetlist`, and `openInKicad`, wired to `/api/health`.
- **Exit Gate 1:**
  - *Automated:* Integration tests invoking real `kicad-cli` against a real minimal `.kicad_sch` file (verifying real JSON ERC output, real SVG file creation, real BOM export, and honest error handling when given a broken file).
  - *Review:* Update `PRODUCT_REVIEW.md` confirming real CLI execution with zero stubs.
  - *User Test (You):* Open LabWare's health/status screen and run a quick real-CLI check button on a real test `.kicad_sch` to confirm real KiCad version, ERC report, and SVG export work on your Mac.

---

### Phase 2: Module 2 — Real KiCad Symbol Index & Maker `.kicad_sym` Library
- **Deliverables:** Lossless `.kicad_sym` parser, fast indexer over all official installed KiCad libraries, and the datasheet-verified `libraries/LabWare_Maker.kicad_sym` library (including verified `ESP32-S3-DevKitC-1-v1.1` fixing **R1**).
- **Exit Gate 2:**
  - *Automated:* Parse and index 100% of installed official KiCad `.kicad_sym` files without crashes; verify every Maker library symbol's pins, datasheet URL, and valid KiCad parsing via `kicad-cli`.
  - *Review:* Audit physical pinouts/connectors for the Maker boards against official manufacturer guides in `PRODUCT_REVIEW.md` (closing **R1**).
  - *User Test (You):* Use LabWare's real Symbol Browser to search official KiCad symbols (e.g., `Device:R`, `Timer:NE555`, `Regulator_Linear:LM7805`) and Maker boards (e.g., `ESP32-S3-DevKitC-1`, `BME280`), inspect real pin tables & datasheet links, and confirm accuracy.

---

### Phase 3: Module 3 — Lossless `.kicad_sch` Engine, Sync & Snapshots
- **Deliverables:** Lossless S-expression parser/serializer, pin world-coordinate solver (handling rotation/mirroring), atomic schematic mutations (`addSymbol`, `connectPins`, `updateProperty`, etc.), `~/Documents/LabWareProjects/` + open-any-`.kicad_sch` workspace manager, live file watcher, `.lck` detection, SHA-256 concurrency guard (**R13**), and snapshot Undo/Restore (**R12**).
- **Exit Gate 3:**
  - *Automated:* Round-trip tests proving untouched manual KiCad S-expressions survive byte-faithfully; pin-coordinate wiring tests verified by real `kicad-cli sch erc` returning **0 unconnected-pin errors** (**R11**); SHA-256 conflict rejection test (**R13**); snapshot create/restore test (**R12**).
  - *Review:* Verify R11, R12, and R13 invariants against real `kicad-cli` in `PRODUCT_REVIEW.md`.
  - *User Test (You):* Programmatically create a simple resistor+LED `.kicad_sch`, open it in **real desktop KiCad**, move a part and add a manual wire/label, press `Cmd+S`, verify LabWare detects the save immediately without data loss, apply a test mutation, and click **Undo Snapshot** to verify exact restoration.

---

### Phase 4: Module 4 — Real KiCad ERC + Maker Safety Validation
- **Deliverables:** Unified validation engine combining real `kicad-cli sch erc`, deterministic Maker Safety rules (mains > 50 V, 3.3 V/5 V logic mismatch, direct GPIO inductive drive, missing flyback diode, missing LED resistor, missing common ground, LiPo protection), and persistent revision diagnostics (**R9**).
- **Exit Gate 4:**
  - *Automated:* Real `kicad-cli` + Maker Safety suite proving 100% of seeded electrical & maker hazards are caught, known-good KiCad circuits pass cleanly, and persistent unresolved diagnostics never show `0 errors` (**R9**).
  - *Review:* Verify unified Problems output matches real `kicad-cli` findings accurately in `PRODUCT_REVIEW.md`.
  - *User Test (You):* Open a real `.kicad_sch` in KiCad, intentionally delete a wire or remove an LED resistor, press `Cmd+S`, and watch LabWare immediately flag the exact real ERC / Maker Safety error; restore the connection in KiCad, press `Cmd+S`, and watch the error clear cleanly.

---

### Phase 5: Module 5 — Companion Web Workspace & Live KiCad Preview
- **Deliverables:** Full clean 2-pane web UI: Project Start/Open bar, pan/zoom live `kicad-cli` SVG preview, auto-refresh on KiCad `Cmd+S`, **"Open in KiCad"** launcher, `.lck` sync banners, Snapshot Undo history, Unified Problems drawer, and Live BOM + SVG/PDF/BOM CSV exports.
- **Exit Gate 5:**
  - *Automated:* UI store + API integration tests + production build clean.
  - *Review:* Full UI workflow check per `lab-review` (focusing on discoverability, sync banners, and navigation preservation — **R12**).
  - *User Test (You):* Open a real KiCad project in LabWare, click **"Open in KiCad"**, edit the schematic manually in KiCad and save, verify LabWare's live preview, ERC, and BOM update automatically, export BOM CSV & Schematic PDF, navigate home and back without losing work.

---

### Phase 6: Module 6 — Prompt-to-Schematic Generation Engine (Live Gemini)
- **Deliverables:** Live Gemini SSE generation pipeline grounded in Module 2's real KiCad symbol tools, deterministic `.kicad_sch` placement/routing, bounded real `kicad-cli sch erc` + Maker Safety repair loop (max 3 attempts), and honest diagnostic persistence (**R9**).
- **Exit Gate 6:**
  - *Automated:* Contract tests (including repeated failed repair preserving diagnostics into the UI — **R9**) + live Gemini integration tests (`LIVE_GEMINI=1`) verified by real `kicad-cli sch erc`.
  - *Review:* Inspect real generated `.kicad_sch` outputs in `PRODUCT_REVIEW.md` (zero hallucinated pins, accurate ERC counts).
  - *User Test (You — Critical Milestone):* With your real Gemini API key, prompt 4 real circuits + 1 safety test:
    1. *"Voltage divider from 12V to 3.3V for an ADC input"*
    2. *"NE555 blinking LED powered by 9V"*
    3. *"ESP32 DevKit V1 weather station with BME280 sensor and SSD1306 OLED over I2C"*
    4. *"ESP32 controlling a 12V pump with a logic-level MOSFET, flyback diode, and push button"*
    5. *"Dim a 230V AC lamp with an ESP32"* → must be cleanly declined.
    Open each generated project in **real desktop KiCad**, confirm zero missing `?` symbols, readable layout, and accurate ERC.

---

### Phase 7: Module 7 — Open-Schematic AI Assistant & End-to-End Release Gate
- **Deliverables:** Docked Open-Schematic AI Assistant with **Review First** (default, with Before/After real KiCad SVG diff + ERC delta), **Auto-Edit** (validated write + snapshot + 1-click Undo), and **Ask Only** modes; strict open-schematic scope guard; SHA-256 concurrency conflict handling (**R13**); and pinned/locked component protection.
- **Exit Gate 7:**
  - *Automated:* Unit & API tests for delta patching, SHA-256 stale-write rejection (**R13**), lock protection, and live Gemini explain/review/auto-edit integration tests.
  - *Review:* Full end-to-end `lab-review` closing all open findings in `PRODUCT_REVIEW.md` (R1, R9, R11, R12, R13).
  - *User Test (You — Final End-to-End Milestone):* On a real generated project opened in both LabWare and desktop KiCad:
    1. **Ask Only:** Ask *"Explain this circuit and show the resistor sizing math"* and *"Guide me to manually add a pull-down resistor in KiCad"* → verify accurate answers grounded in the open `.kicad_sch` with zero file changes.
    2. **Review First:** Ask *"Add an SSD1306 OLED on the I2C bus"* → inspect real Before/After KiCad SVG diff & ERC delta → click **Apply** → reload in KiCad and confirm clean schematic.
    3. **Concurrency Guard (R13):** Trigger a Review proposal, manually edit & `Cmd+S` in KiCad before clicking Apply → confirm LabWare blocks the stale write instead of overwriting your KiCad edit.
    4. **Auto-Edit + Undo:** Switch to **Auto-Edit**, ask *"Add a status LED with current-limiting resistor on an unused GPIO"*, verify clean write & ERC, then click **Undo Snapshot** and confirm clean revert.
    5. **Scope Guard:** Ask an off-topic request → confirm assistant stays strictly bound to the open schematic.

---

## 9. Traceability to Prior `PRODUCT_REVIEW.md` Findings

| Review ID | Previous Status (2026-11-26) | Resolution in v2.0 (KiCad Companion) | Verified In |
| :--- | :--- | :--- | :--- |
| **R1** | Open (wrong ESP32-S3 USB connector clue) | Official KiCad libraries primary + verified `LabWare_Maker.kicad_sym` datasheet audit (`SYM-3`). | Phase 2 |
| **R3** | Open (phone bench handoff discoverability) | **Cut from v2.0 scope** to focus exclusively on the KiCad schematic workflow. | Phase 0 |
| **R9** | Open (editor hid unresolved part as `ERC: 0 errors`) | Persistent `.labware/state.json` diagnostics merged into unified Problems count (`SCH-5`, `VAL-3`, `GEN-5`). | Phases 3, 4, 6 |
| **R11** | Open (drawn wire disconnected from electrical model) | Manual wiring happens in real KiCad Eeschema; programmatic wires use exact pin world coordinates verified by real `kicad-cli sch erc` (`SCH-2`). | Phase 3 |
| **R12** | Open (going home deleted autosave) | Real KiCad project folders on disk + `.labware/snapshots/` history; navigation never deletes files (`SCH-5`). | Phases 3, 5 |
| **R13** | Open (stale AI proposal overwrote manual edit & lock) | SHA-256 disk hash concurrency check + `.lck` detection + pinned-part protection (`SCH-5`, `AST-3`). | Phases 3, 7 |

---

## 10. Non-Functional Requirements

- **Responsiveness:** Live preview refresh + `kicad-cli` ERC after `Cmd+S` completes in < 2 s for typical maker schematics.
- **Data Safety:** Atomic file writes (temp file + rename) + automatic pre-AI snapshots guarantee `.kicad_sch` files are never corrupted or lost.
- **Security:** `GEMINI_API_KEY` stays strictly server-side; all schematics stay local on the user's machine.
- **Safety:** Every schematic export carries a *"Generated draft — verify all connections, ratings, and polarities before powering"* notice; mains / > 50 V requests are declined.
