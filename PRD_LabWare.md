Product Requirements Document: Text-to-Schematic Studio
Version 0.3 (draft), 25 November 2026 (incorporates Product Review findings R1–R4). Primary audience: makers. Scope: POC v0.3 and the path to an MVP. Working name: Text-to-Schematic Studio.
1. Summary
Text-to-Schematic Studio is a web app where a maker (hobbyist, student or tinkerer) describes a circuit or a whole electronic product in plain language and receives three linked, editable views of it:
1.  Functional architecture: what the system must do.
2.  Logical architecture: which modules implement each function and how they connect (power, signals, buses).
3.  Electronic schematic: standards-conformant sheets with real components, pins, nets and wires.
A prompt bar docked at the bottom of the editor drives everything. Requests range from “voltage divider” or “blinking LED” through “ESP32 weather station” or “robot with two motors”, up to showcase systems such as “automotive instrument cluster” or “satellite TV decoder”. Every module is identifiable in all three views and on the schematic itself, so a reader can always say which part of the system a resistor belongs to and why it exists.
Built for makers. The first release targets people who build with Arduino, ESP32 and Raspberry Pi Pico boards, sensor and motor modules, breadboards and perfboards. They want a circuit that works at first power-up, a wiring list and a parts list they can act on, and a plain-language reason for every part. Professional-grade drawing and checking stay in scope, because a clear and correct schematic is both the best teaching tool and the route to a PCB later.
The product’s core principle: the LLM proposes, deterministic software disposes. The model decides architecture and component choices. Pin numbers, connectivity rules, drawing conventions, layout and routing are produced and checked by code, never by free-form model output.
2. Problem and opportunity
• Drawing a correct schematic needs EDA tool skill, symbol knowledge and electrical judgement. Makers rarely have all three, and tutorials rarely match their exact board and modules.
• Maker failures are rarely exotic: mixing 3.3 V and 5 V logic, driving relays, motors or servos straight from a GPIO pin, forgetting flyback protection on coils, missing a common ground, overloading a board’s supply pin, and using pins that change state at boot. These cost parts, time and motivation.
• Breadboard-first tools such as Tinkercad Circuits and Fritzing are approachable, and Tinkercad Circuits can auto-generate a schematic and a parts list; Wokwi suits ESP32 and Pico work. The tools reviewed for this PRD start from placing parts by hand, not from a plain-language request that is checked against the rules above.
• Existing AI attempts largely stop at a flat netlist or a picture. Research on LLM circuit generation reports that models hallucinate pin labels, violate electrical constraints and output formats that tools cannot read, and that LLM-generated circuits are rarely functional or safe on first pass.
• Products that outgrow one board (a dashboard, a set-top box) need architecture documents (functional and logical views) that stay consistent with the schematic. Today these are separate documents drifting apart.
Opportunity: a tool that keeps functional intent, module structure and the drawn schematic in one traceable model, and that checks its own output the way a design review would, then explains each choice so makers learn while they build.
3. Goals, non-goals, success metrics
Goals
• G1. From one prompt, produce linked functional, logical and electrical views in under about 60 seconds for simple requests.
• G2. Schematics that follow industry drawing conventions and pass an automated electrical rule check (ERC) on the benchmark prompts.
• G3. Every module visible and traceable across the three views and on the schematic.
• G4. A usable basic editor: users can correct, extend and lock what the AI produced.
• G5. Handle larger systems (for example a car dashboard or a TV decoder) at architecture level with representative pin-level sheets, and say honestly what is not detailed.
• G6. Take a maker from idea to something buildable: schematic, pin-by-pin wiring list and parts list for real boards and modules.
• G7. Explain every part and value in plain language so makers learn while they build.
• G8. Prevent the common beginner failures (logic-level mismatch, unprotected inductive loads, overloaded pins, missing common ground) before parts are bought or soldered.
Non-goals (POC)
• PCB layout, footprint creation, autorouting, Gerber output (a maker-friendly PCB hand-off comes after the POC).
• Full SPICE or signal-integrity simulation.
• Certified safety or compliance claims (ISO 26262, EMC, medical). Output is a design draft for review.
• Mains-voltage (AC line) projects: the POC declines to detail them and explains why.
• Real-time multi-user collaboration.
Success metrics
Metric
POC target
Benchmark prompts producing a schematic with 0 ERC errors (simple and maker tiers)
90% or more
Hallucinated pins or parts reaching the canvas
0 (guaranteed by library lookup)
Time to first schematic, simple prompt
under 30 s
Cross-view traceability coverage (every module has a function, every function a module)
100% on benchmarks
Makers who complete “change the design by prompt, then fix one thing by hand”
80% or more in usability test
Pilot makers who report the built circuit worked at first power-up
70% or more
Seeded beginner mistakes (logic level, inductive load, GPIO current, no common ground) caught by the maker rule pack
100%
Pilot makers who answer three “why” questions correctly after using Learn mode
80% or more
4. Users
• Beginner maker or student (primary): knows what an LED and a resistor are, not how to size them. Needs a correct starting circuit, clear wiring instructions and the reason behind each part.
• Experienced hobbyist (primary): builds ESP32, Pico or Arduino projects with sensors, displays and motors. Wants speed, correct power and level handling, and a wiring list and pin map that match.
• Maker moving to a PCB (secondary): wants a clean schematic and a netlist to take into a PCB tool.
• Educator or workshop leader (secondary): reuses and shares projects with a class.
• Hardware and systems engineers (later): the automotive and broadcast scenarios stay as showcases of the three-view model; a full professional workflow follows the POC.
5. What the research says
5.1 Drawing conventions professionals expect
• Signal flows left to right; inputs on the left, outputs on the right; power at the top, ground and negative rails at the bottom. Feedback paths that must run right to left should use net labels instead of long wires.
• Use standard symbols and standard reference designator prefixes (R, C, L, D, Q, U, J and so on, per IEEE 315 and IEC 60617). Number sequentially in reading order. IEC 60617 and IEEE 315 are the governing symbol standards; IEC and ISO 81714 define how symbols are designed for computer use.
• Draw ICs by function, not by physical pin order: power pins top and bottom, inputs left, outputs right, related pins grouped (for example crystal pins together).
• Use supply and ground symbols with meaningful names rather than long power wires. Use distinct AGND and DGND symbols in mixed-signal designs and show the single join point.
• Wires join with junction dots; prefer T-junctions to four-way crossings. If a crossing is unavoidable, make it perpendicular and without a dot.
• Descriptive net names; avoid auto-generated names such as NET001 or N$14 for meaningful signals.
• Designs with roughly 50 or more components should be hierarchical and multi-sheet, with a block diagram showing modules and signal flow. Off-page connectors sit on the right edge of the source sheet and the left edge of the destination.
• Keep decoupling capacitors visibly next to their IC on the schematic. Add test points on key signals and rails.
5.2 Electrical rule checking
• ERC tools classify every pin by electrical type (input, output, passive, power and so on) and use a connection matrix to decide which pin combinations are errors or warnings. An output wired to another output is an error; two passive pins are fine.
• Typical findings: unconnected pins, nets with no driving source, floating inputs, power pins not powered, conflicting outputs. One vendor study cites missing power source (21% of critical errors) and multiple outputs on a net (18%) as leading schematic mistakes.
• Intentional exceptions are handled by waivers (“No ERC” markers) that are local, deliberate and reviewable. Suppressing a check globally is considered bad practice.
• Common review findings: missing bypass capacitors, floating configuration pins, shorted nets from wrong labels, wrong crystal load capacitors, missing pull-ups, unterminated CMOS inputs, unlabeled nets.
5.3 What goes wrong when LLMs generate circuits
• The key failure is hallucinated connectivity: invented pin labels, violated electrical constraints, unreadable output formats.
• Asking a model for a full board-level netlist in one shot produces local logic gaps. Better results come from generating per module, using a strict plain-text syntax that a parser validates, then merging modules.
• Effective systems ground the model in a curated component and pinout knowledge base, add deterministic structural checks plus semantic checks, and loop errors back to the generator (generate, execute, repair). Some tie selection to distributor data and derating rules (voltage and current margins).
• Representing a design as semantic code (components, pins, nets) rather than absolute coordinates is more reliable than asking the model to predict geometry.
Implication for this product: the model outputs a typed design description, the library supplies pins, the engine validates and lays out.
5.4 Reference architectures for the advanced showcase scenarios
Automotive instrument cluster. Vendor reference block diagrams combine an MCU or display SoC, CAN and LIN transceivers (plus optional automotive Ethernet), a system basis chip or PMIC with watchdog or supervisor, wide-input buck/boost and LDO regulators, reverse-battery and overvoltage protection, ESD protection on bus pins, gauge and lamp drivers, a buzzer, sensors with signal conditioning, display and backlight, and a harness connector. Relevant standards and qualification: ISO 7637 transient immunity, ISO 16750-2 supply conditions, LV124 micro-short and superimposed AC tests, ISO 11898-2 for CAN, AEC-Q100 and AEC-Q101 qualification, and ISO 26262 ASIL levels for functional safety. TVS selection for 12 V and 24 V systems is a recurring design step.
Satellite or pay-TV decoder. Typical chain: LNB (feeding a 950 to 1450 MHz IF) to tuner and demodulator, forward error correction, transport demultiplexer, conditional access (smartcard or CI+ module), MPEG or HEVC video decoder, audio and video output. Modern SoCs integrate the DVB-S2 demodulator, application CPU, GPU, HDMI with HDCP 1.4 and 2.2, smartcard interface, DDR, eMMC, Ethernet, USB and PCIe for Wi-Fi. LNB control includes DiSEqC with a 22 kHz tone. Linux DVB documentation models the same decomposition: frontend (tuner plus demodulator), demux, CA, video and audio devices.
5.5 What makers use today and where they fail
Tools.
• Tinkercad Circuits: free and web-based, with drag-and-drop parts, Arduino simulation using blocks or code, an auto-generated schematic and an exportable parts list. It does not natively simulate ESP32.
• Wokwi: favored for ESP32, Raspberry Pi Pico and IoT work, with a strong code editor and virtual instruments. Components are free-floating rather than breadboard-based, and it is less approachable for beginners.
• Fritzing: open source, with synchronized breadboard, schematic and PCB views and a parts library covering Arduino, Raspberry Pi and ESP32 boards. It starts from the breadboard and generates the schematic.
• Circuit Canvas: a web app with a schematic mode and a layout mode that can show a breadboard, perfboard or stripboard.
Makers therefore expect three things: a physical “how do I wire it” view, a library of real boards and modules, and a link to code or simulation. This product answers with the Build guide, the maker library and the pin map export. Simulation stays a later item.
Failure modes the maker rule pack must catch.
• Logic levels: ESP32 logic is 3.3 V and its GPIO pins are not 5 V tolerant, so mixing 3.3 V and 5 V parts needs a level converter.
• Pin confusion: physical pin numbers and GPIO numbers differ; some pins are input-only and some change state during boot.
• Inductive loads: relays, motors, solenoids and servos must not be driven straight from a GPIO pin. Coils need a flyback diode, and the load needs a transistor, MOSFET or driver (a logic-level MOSFET if the gate is driven at 3.3 V).
• Power: powering a 5 V module from 3.3 V, powering a servo from the Arduino 5 V pin, assuming the 3.3 V pin can supply everything, or running LED strip current through a breadboard.
• Grounds: no common ground between an external supply and the controller.
• Inputs: floating inputs need a pull-up or pull-down, and decoupling capacitors are often missing.
6. Product concept: one model, three views
A single design model is the source of truth. The three tabs are projections of it, not separate drawings.
View
Answers
Primary objects
Notation
Functional
What must the system do?
Functions, external actors, flows (energy, signal, data)
Boxes and labeled arrows, left to right, no components
Logical
Which modules implement it and how do they interact?
Modules, typed ports, interfaces, power tree
Block diagram with colored modules, rail and bus labels
Electrical
How is it wired?
Sheets, symbols, pins, nets, wires, ports
IEC 60617 style symbols (ANSI style optional), titled module frames
Traceability chain: Requirement → Function (F) → Module (M) → Sub-circuit → Components and nets. Selecting any item in one tab highlights its counterparts in the other two.
7. Functional requirements
Priority: Must = in POC v0.3. Should = in POC if time allows, otherwise MVP. Could = MVP or later.
7.1 Prompt bar
ID
Requirement
Priority
P1
Prompt bar docked at the bottom of the editor, always visible; Enter sends, Shift+Enter adds a line.
Must
P2
Ambiguous requests produce a short “assumptions” card (supply voltage, load current, standards) with defaults already applied and editable. The system does not block on questions.
Must
P3
Live progress by pipeline stage: Requirements, Functional, Logical, Components, Netlist, Checks, Layout.
Must
P4
Follow-up prompts edit the existing design as a visible cross-view diff (“add reverse battery protection”, “add an OLED display”, “make the LED 20 mA”), not a full regeneration. Structural edits propagate through Functional, Logical (including shared rail and bus budgets on neighboring modules), Electrical, explanations/math, Build guide, BOM and Pin map; value-only edits invalidate and refresh ERC, rail budgets, “why” / “show the math” explanations and derived views so stale rationales never remain attached to new values.
Must
P5
Example chips: voltage divider, blinking LED, ESP32 weather station, 12 V load switch, two-motor robot, automotive dashboard, satellite TV decoder.
Must
P6
Each prompt is a revision; user can undo or restore a prompt’s result.
Should
P7
Prompt scoped to a selection (“for the selected module, add ESD protection”).
Should
P8
Attach datasheet or requirements document as context.
Could
P9
Learn mode: every part and value carries a one-sentence “why”, and “Explain this circuit” returns a short walkthrough from input to output. A “show the math” link opens the calculation (for example the LED resistor).
Must
P10
Prompts can name the platform and exact variant (“ESP32 DevKit V1 30-pin”, “Arduino Uno R3”, “Pico W”). If the platform or exact board variant is ambiguous (for example “ESP32”), the assumptions card applies a labeled assumed default so the Functional, Logical and Schematic architecture previews load immediately without blocking. At the first step that depends on physical pinouts (Build guide wiring steps and Pin map), the app displays the assumed variant with physical board markings to check (silkscreen text, pin count per side, USB port) and asks the maker to confirm or switch to another supported variant—updating ERC, Build guide and Pin map before the first connection is presented. Makers who cannot identify their board yet can choose “I'm not sure yet — explore anyway” to keep inspecting the design under a clear unconfirmed-pinout warning.
Must
P11
Beginner and Expert response styles: beginner uses plain words, warnings and fix buttons; expert shows terse rationale.
Should
7.2 Right panel: three tabs
ID
Requirement
Priority
V1
Right panel has three tabs: Functional, Logical, Electrical. Switching tabs keeps the current selection and zoom context.
Must
V2
Functional tab: functions, external actors, labeled flows (energy, signal, data), auto-laid out left to right.
Must
V3
Logical tab: modules, typed ports (power rail with voltage and current budget, CAN, I2C, SPI, analog, RF), interfaces, and a power-tree overlay.
Must (overlay Should)
V4
Electrical tab: an overview sheet (one sheet symbol per module with ports) plus one detail sheet per module; sheet navigator.
Must
V5
Spec strip: key parameters (input voltage range, rails, power budget) editable and fed back into the model.
Should
V6
Per-tab export (SVG, PDF).
Should
V7
Build guide: accessible both as a prominent top-level “Open Build guide” action in the header and as a switch inside the Electrical tab. Shows the active revision ID, confirmed board variant, pin-by-pin wiring list per board and module (“ESP32 GPIO21 to OLED SDA”), highlights connections changed in the latest revision, suggested wire colors, and a build order with a check after each step. Gates pin-by-pin wiring steps on the board variant confirmation check (P10) when the variant is still assumed.
Must
V8
BOM view: parts with quantity, value, form (through-hole, module or surface-mount) and optional manufacturer part number. Purchase-agnostic.
Must
V9
Laptop-to-bench handoff: visible “Open on Phone / Bench Handoff” action from the Build guide that clearly shows the active revision ID and offers (1) an instant local/session QR code + bench URL opening the exact revision in mobile Bench mode, (2) a revision-tagged `.labware.json` transfer guide paired with a prominent “Open saved project for bench” button on the phone landing screen, and (3) a self-contained offline bench HTML export.
Must
7.3 Linking and module identification
ID
Requirement
Priority
L1
Every module has a stable ID (M01, M02, …), a name, and a color used identically in all three tabs, in the module list and in the BOM. Color is never the only cue: ID and name are always printed.
Must
L2
Cross-probing: hover or click a function, module, port or net in any tab to highlight the corresponding items in the others.
Must
L3
On electrical sheets each module sits inside a titled frame (“M03 Power input and protection”) with a colored title bar. Sub-circuits (reverse battery, TVS, filter) get labeled sub-frames.
Must
L4
Reference designators encode the module: module 1 uses R101, C102, U101; module 2 uses R201, and so on. Numbering is sequential in reading order within each module.
Must
L5
Inter-module signals use hierarchical ports on the frame edge, with direction arrows, the net name, and the destination module (“CAN_H to M05”). The same signal keeps the same name in the logical view and on every sheet.
Must
L6
Coverage check: function without module, module without function, port without partner, orphan net.
Must
L7
Collapse, expand and focus mode (dim other modules).
Should
L8
Traceability matrix view (function to module to components).
Could
7.4 Editor basics
ID
Requirement
Priority
E1
Pan, zoom, fit to sheet, grid with snap (coarse 2.54 mm, fine 1.27 mm).
Must
E2
Select, multi-select, move, rotate, mirror, delete, copy and paste, unlimited undo and redo.
Must
E3
Wire tool: orthogonal only, automatic junction dots, net label tool, supply and ground symbol tool.
Must
E4
Component browser from the curated library: search, symbol preview, pin table, drag to place.
Must
E5
Property inspector: reference, value, tolerance, rating, package hint, manufacturer part number, notes, module.
Must
E6
Automatic reference annotation using the module series rule, with re-annotate.
Must
E7
Locking: manually edited or locked objects are never moved or deleted by an AI revision; conflicts are reported instead.
Must
E8
Auto-layout of a module or sheet that respects locked objects.
Must
E9
Save and load project (JSON), autosave in the browser.
Must
E10
Text source view (netlist DSL), kept in two-way sync with the canvas.
Should
E11
Find by reference, net, module. Keyboard shortcut sheet.
Should
E12
Dark and light theme.
Could
7.5 Verification
ID
Requirement
Priority
R1
ERC runs automatically after every generation or edit. Results panel lists errors, warnings and info; clicking a result zooms to the location and highlights the module.
Must
R2
Pin electrical types and a connection matrix: output to output conflict, unpowered power pin, floating input, unconnected pin, single-pin net, net with no driver, shorted named nets.
Must
R3
Generic rule pack (see 8.2): decoupling per IC power pin, current limiting for LEDs, pull-ups on open-drain and I2C lines, terminated unused inputs.
Must
R4
Automotive rule pack: reverse-battery protection, TVS on supply, ESD on external bus pins, CAN termination, watchdog or supervisor present.
Could
R5
Value sanity: LED current, divider loading, power dissipation versus rating, voltage derating margin.
Should
R6
Waivers with mandatory justification, scoped to one object, listed in a report.
Should
R7
Auto-fix suggestions shown as proposed diffs; never applied silently.
Must
R8
SPICE simulation for simple circuits.
Could
R9
Maker rule pack (see 8.3): logic-level compatibility, pin capability and boot-state pins, no direct GPIO drive of coils, motors, relays or servos, flyback diode on inductive loads, common ground across supplies, current budget per board supply pin, pull-ups and pull-downs, LED resistors, battery voltage sanity.
Must
R10
Safety guard: projects involving mains or voltages above 50 V are declined with an explanation; lithium battery designs must include protection and a charging check.
Must
7.6 Export
ID
Requirement
Priority
X1
SVG per sheet; PDF of all sheets.
Should
X2
Project JSON and netlist export (KiCad-compatible netlist as MVP target).
Should
X3
BOM CSV including reference, value, MPN, module.
Should
X4
Shareable read-only link.
Could
7.7 Maker features
ID
Requirement
Priority
M1
Maker part library: popular boards across multiple physical variants (Arduino Uno R3 and Nano V3; ESP32 DevKit V1 30-pin, ESP32-DevKitC V4 38-pin and ESP32-S3-DevKitC-1 44-pin; Raspberry Pi Pico and Pico W), common modules (ultrasonic distance, temperature and humidity, I2C OLED, relay module, servo, motor driver, addressable LEDs, LiPo charger/protection, level shifter, buttons, potentiometers) and breadboard-friendly discrete parts. Each entry has a verified pinout, voltage and current limits, the exact board or module variant, and physical identification markings (silkscreen label, pin count per side, USB connector) for board confirmation.
Must
M2
Modules are drawn as labeled blocks with real pin names and a note on supply voltage and logic level; discrete circuits use standard symbols.
Must
M3
Platform awareness: logic level, per-pin current, input-only and boot-state pins, and the current budget of the board’s supply pins are checked for the chosen board.
Must
M4
Pin map view and export: constants for Arduino C++ (`pins.h`) and MicroPython (`pins.py`), generated deterministically from the schematic and confirmed board variant so firmware and wiring match; available both in-app (Electrical tab Pin map view with copy-to-clipboard) and as downloadable files.
Must
M5
Maker-friendly parts list: through-hole or module flags, alternatives for hard-to-find parts, quantity per project.
Should
M6
Starter firmware skeleton (blink, read a sensor, drive an output) that uses the pin map.
Could
M7
Simulation hand-off to tools makers use (for example Wokwi or Tinkercad) where their formats allow; feasibility to be confirmed.
Could
M8
Breadboard or perfboard layout suggestion derived from the schematic.
Could
M9
Project templates, read-only sharing and remix.
Could
M10
PCB hand-off to a maker-friendly EDA tool through a netlist.
Could
8. Schematic standards and electronic rules
These rules are enforced by the layout engine and ERC, not left to the model.
8.1 Drawing rules
1.  Symbols follow IEC 60617 shapes by default (ANSI/IEEE 315 style selectable later). The product ships its own symbol artwork conforming to the standards’ shapes; standard documents are not copied.
2.  Left to right signal flow; inputs left, outputs right; positive supply top, ground bottom. Right-to-left feedback uses net labels.
3.  Orthogonal wires only, 90 degree turns, grid-snapped, minimum segment length, wires leave pins along the pin normal.
4.  Junction dots only on T-junctions. No four-way junctions. Crossings are perpendicular, undotted, and kept to a minimum.
5.  One net equals one color. GND is black (ink) and VCC supply is red. Different nets crossing must be visually distinguishable. Same-net crossings are replaced by a junction.
6.  Power and ground use symbols with names (+12V_BAT, +5V, +3V3, GND, AGND, DGND), not long wires. Mixed-signal grounds show their join point.
7.  IC symbols are drawn by function: power pins top and bottom, inputs left, outputs right, related pins grouped. Large ICs split into units.
8.  Reference designators with standard prefixes and the module series rule (L4). Values and ratings shown for passives; part number shown for ICs.
9.  Net names are descriptive (VBAT_PROT, CAN_H, I2C1_SDA). Generated names such as NET001 are forbidden for any signal that crosses a module boundary.
10.  Multi-sheet designs have an overview sheet, off-page ports (right edge out, left edge in), sheet numbers, and a title block (project, sheet, module, revision, date).
11.  Decoupling capacitors are drawn next to their IC, not on a separate sheet. Test points on key rails and signals.
12.  Text never overlaps symbols or wires; labels are placed by the engine and checked for collisions.
8.2 Electrical rules (ERC and design rules)
1.  Every pin has an electrical type. Connection matrix decides error, warning or OK.
2.  Every net has at least two pins (or a declared port or test point) and at least one driver or source.
3.  No output-to-output connection without a declared bus or open-drain arrangement.
4.  Every IC power pin is connected to a powered net and has a nearby decoupling capacitor (typically 100 nF per power pin, bulk capacitor near regulators).
5.  Unused CMOS inputs are tied to a defined level; configuration and strap pins are never left floating.
6.  LEDs have current limiting; divider outputs flag load sensitivity; I2C and open-drain lines have pull-ups; CAN has termination at bus ends.
7.  Voltage, current and power ratings leave margin (derating) against the operating point.
8.  Rails are named and their source module is known; each rail’s load sum is compared with its source capacity in the logical view.
9.  Polarized parts (electrolytic capacitors, diodes, LEDs) have clear orientation and pin 1 conventions in the library.
8.3 Rule packs (POC: maker pack; later: automotive and broadcast)
• Maker pack (POC): 3.3 V and 5 V parts never share a signal without a named level-shifting solution; GPIO pins never drive relays, motors, servos or LED strips directly; every coil, motor or relay has a flyback diode and a transistor, MOSFET or driver (logic-level MOSFET when driven at 3.3 V); all supplies share a common ground; each board supply pin stays within its current budget; I2C lines have pull-ups and inputs have pull-ups or pull-downs; LEDs have series resistors; boot-state and input-only pins are not used for outputs; modules are powered at their rated voltage; lithium batteries have protection and a charging path.
• Automotive pack (later): battery input with reverse-polarity protection, TVS sized for 12 V or 24 V systems, input filter, wide-input regulators, supervisor with watchdog, ESD on connector-exposed lines, CAN and LIN transceivers with common-mode and ESD parts, AEC-Q qualified parts preferred in the library, ASIL tag field on modules (informational only).
• Broadcast receiver pack (later): LNB supply and DiSEqC control, F-connector and IF path kept in an RF module, tuner or SoC demodulator with its supplies, smartcard or CI+ interface with ESD and supply control, HDMI with ESD and HDCP-capable transmitter, DDR and flash supplies with sequencing, standby supply.
9. Must have, nice to have, do not do
Must have (POC): prompt bar and cross-view revisions by prompt; three linked tabs; module IDs, colors and frames; module-series reference designators; curated multi-variant maker library (boards with physical identification markings, modules, discrete parts) with verified pinouts; board variant confirmation gate before wiring; maker rule pack and per-part “why” + “show the math” explanations; top-level pin-by-pin build guide with laptop-to-bench phone handoff, BOM, and in-app + downloadable pin map export (`pins.h` / `pins.py`); auto-layout with orthogonal routing; basic editor (select, move, rotate, wire, label, undo); locking; automatic ERC with clickable results; assumptions card; save and load.
Nice to have (Should or Could): text DSL view; starter firmware skeleton export; simulator hand-off; automotive and broadcast rule packs; waivers; power-tree overlay and budget check; traceability matrix; SVG, PDF, BOM CSV and KiCad netlist export; ANSI symbol style; SPICE simulation; datasheet attachment; cloud shareable links.
Do not do
• Do not let the LLM output pin numbers, coordinates or free-form netlists that bypass the library.
• Do not generate a whole complex product in one model call; generate per module and merge.
• Do not draw diagonal wires, four-way junctions, or dotted crossings that look like connections.
• Do not use long power wires where supply symbols belong; do not hide decoupling on a catch-all sheet.
• Do not silently auto-fix, recolor a net, or change a user’s locked or hand-edited objects.
• Do not use generic net names (NET001) on inter-module signals.
• Do not present an unchecked or unreviewed design as production-ready; do not claim ISO 26262, EMC or any other compliance.
• Do not hide limits: modules without pin-level detail are labeled “architecture only”.
• Do not copy standards documents or third-party symbol libraries without license.
• Do not drive relays, motors, servos or LED strips from a GPIO pin, or power them from a board’s logic pin, in any generated design.
• Do not connect 3.3 V logic to 5 V signals without a level-shifting solution that the explanation names.
• Do not assume a board’s pin numbers: show physical pin, GPIO number and function together, and name the exact board variant.
• Do not detail mains-voltage projects, and do not omit protection on lithium batteries.
• Do not bury beginners in jargon: default to short plain explanations with a “show more” link.
10. AI generation pipeline
The LLM is a planner with tools. Each stage emits a typed JSON object validated against a schema before the next stage runs.
1.  Requirements extraction. Parse the prompt into stated requirements, assumptions (with defaults), constraints and applicable standards.
2.  Functional architecture. Functions, actors, flows. Output: F-IDs.
3.  Logical architecture. Modules (M-IDs) mapped to functions; ports, rails and buses with voltage and current budget. Output validated for coverage (L6).
4.  Component selection (per module). The model queries the component library by tool call (search by function and ratings) and receives parts with canonical pinouts, ratings and a source reference. It cannot reference a part that is not returned.
5.  Module netlist (per module). Connections expressed as REF.PIN pairs in a strict text syntax; a parser verifies that every pin exists. Modules are generated separately, then merged through declared ports.
6.  Deterministic checks. ERC, rule packs, derating and budget checks.
7.  Repair loop. Errors are returned to the model as structured messages; up to N attempts; remaining issues are shown to the user, never hidden.
8.  Layout and rendering. Layered auto-layout for the architecture views; module-by-module placement and orthogonal routing for schematics; label collision handling.
9.  Explanation. A short rationale per module (“why these values”) shown on selection.
Edits (P4) classify impact and propagate invalidations deterministically across all views rather than blindly re-running only stages 4 to 8:
• Structural edits (for example “add an OLED display” or “add reverse battery protection”) incrementally update stages 1 to 3 (requirements, functions, modules, ports, rails, L6 coverage), identify both directly affected modules and neighboring modules sharing modified rails or buses (such as power rail load budgets, I2C pull-ups or MCU GPIO allocations), then re-run stages 4 to 9 on the affected set and recompute Build guide, BOM and Pin map.
• Value or parameter edits (for example “make the LED 20 mA” or editing a value in the inspector) update the affected parts and nets, invalidate and recalculate shared rail budgets, run stage 6–7 checks, and regenerate stage 9 “why” rationales, “show the math” calculations, Build guide and BOM so old explanations never remain attached to new values.
• Board variant changes (P10) re-bind the board part to the confirmed variant, remap connected signals to valid pins, and re-run stages 6, 8 and 9 plus Build guide and Pin map before presenting the first wiring step.
• All edit previews display cross-view and neighboring-module impacts alongside any locked-object conflicts before acceptance.
Maker additions: stage 1 also detects the platform (board family, exact variant or assumed flag, logic level, supply source) and lets architecture previews load immediately while flagging unconfirmed variants for confirmation before pin-by-pin wiring; stage 4 prefers boards and ready-made modules a maker can buy as one unit; stage 9 writes the beginner and expert explanations and the “why” for each part; the Build guide, BOM and Pin map are generated deterministically from the validated netlist, never from model text.
Suggested stack for the POC: web front end in TypeScript with SVG rendering; a thin backend that holds the model API key, the component library, ephemeral bench-handoff sessions and the validators (shared TypeScript code so the browser can re-run ERC offline); Google Gemini API (`@google/genai`) with structured outputs and tool calls; a layered graph layout library (`elkjs`) for the architecture diagrams; a custom orthogonal router for schematics.
11. Data model and traceability
Identifiers are stable and never reused: REQ-n, F-n, M-nn, P-nn (port), reference designators, net names.
Minimal shape of the design model:
project { requirements[], functions[], modules[], parts[], nets[], sheets[], revisions[], platform { boardFamily, boardLibraryId, variantStatus: assumed|confirmed|unknown, logicLevelV, supplySource } }
function { id, name, inputs[], outputs[], satisfiedBy: [M-ids] }
module   { id, name, color, functionIds[], ports[], rails[], status: detailed | architecture-only }
port     { id, moduleId, name, type: power|digital|analog|bus|rf, direction, voltage?, current? }
part     { ref, libraryId, value, moduleId, locked, pins{ name -> netName }, learnWhy, mathFormula?, lastModifiedRev }
net      { name, class: power|ground|signal, pins[], ports[], color, lastModifiedRev }
Text form (editable, two-way synced in the Should-level source view):
module M02 "555 astable" fn F2
U201 ne555
R201 resistor 10k
R202 resistor 47k
C201 capacitor 10u
C202 capacitor 100n
VCC: U201.VCC U201.RESET R201.1
DIS: R201.2 R202.1 U201.DIS
THR: R202.2 U201.THR U201.TRG C201.1
GND: U201.GND C201.2 C202.2
OUT: U201.OUT -> M03.LED_DRV
12. User experience
+------------------------------------------------------------------+
| Project name   Rev: r4   [Open Build guide]  [Phone]     ERC: 2! |
+------------------+-----------------------------------------------+
| Design panel     | [ Functional ] [ Logical ] [ Electrical ]     |
|  Spec & assumpt. |                                               |
|  Modules M01..   |   canvas for the selected view                |
|  Problems (ERC)  |   (sheet tabs and module list on Electrical)  |
|  Component lib.  |                                               |
|  Source (DSL)    |                                               |
+------------------+-----------------------------------------------+
| Prompt bar:  Describe a circuit or system...          [ Send ]   |
+------------------------------------------------------------------+
Key interactions:
• Module list in the design panel shows ID, name, color, status (detailed or architecture only) and ERC badge. Hover highlights the module in the active tab; click selects it everywhere.
• On the Electrical tab, the overview sheet shows module sheet symbols connected by ports. Double-click a module to open its sheet. Breadcrumb: Project > Overview > M03.
• After a prompt, a revision diff preview shows cross-view changes (functions/modules added, neighboring rail/bus budget changes, parts/values modified, explanations/math refreshed, nets rewired) plus any locked-object conflicts, with accept or undo per item.
• ERC results group by module; each has a one-click “suggest fix” that previews a diff.
• Empty state shows the example chips and a one-line explanation of the three views; on phone viewports it also surfaces a prominent “Open saved project for bench” button.
• Accessibility: keyboard navigation of modules and results, visible focus, color never sole cue, reduced motion respected.
Maker interactions:
• Learn mode is on by default: hover or tap a part to read “why this part, why this value” in one or two sentences; “show the math” opens the calculation.
• A top-level “Open Build guide” button in the header (as well as the Electrical sub-view switch: Schematic, Build guide, BOM, Pin map) jumps directly to the Build guide. If the board variant is still assumed, the Build guide opens with a Board Variant Confirmation step showing physical markings to verify (with a switcher for supported variants and an “I'm not sure yet — explore anyway” option) before presenting step 1.
• The Build guide displays the active revision ID, highlights any wires changed in that revision, lists wiring pin by pin in a sensible build order with a check after each step (“measure 3.3 V between these two pins before connecting the sensor”), and offers an “Open on Phone / Bench Handoff” dialog (QR bench link, revision-tagged `.labware.json` steps, or standalone offline bench HTML).
• Warnings use plain language and offer a fix: “This servo needs its own 5 V supply. Add one?” Fixes appear as a diff first.
• Build guide and BOM stay readable on a phone, so they can be used at the bench.
13. Reference scenarios
Tier
Prompt
Expected modules
POC depth
Simple
“Voltage divider, 12 V to 3.3 V”
M01 Divider
Full schematic; ERC notes load sensitivity and the input range of the pin it feeds
Simple
“Blinking LED”
M01 Power (battery, decoupling), M02 555 astable, M03 LED driver
Full schematic, values explained
Medium
“5 V 1 A supply from a 12 V battery”
M01 Input protection (reverse polarity, TVS, filter), M02 Buck regulator, M03 Output filter and indicator
Full schematic with build guide
Maker
“ESP32 weather station with a BME280 sensor and an OLED display, powered by USB”
M01 USB power and 3.3 V rail, M02 ESP32 board, M03 I2C sensor, M04 I2C display
Full schematic, build guide, BOM, and in-app + downloadable pin map (`pins.h` / `pins.py`); I2C pull-ups checked
Maker
“Switch a 12 V LED strip or pump from an ESP32 with a push button”
M01 12 V input and 3.3 V regulation, M02 ESP32 board, M03 MOSFET load driver with flyback diode, M04 button input
Full schematic; maker rule pack must catch GPIO drive, missing flyback diode, missing common ground
Maker
“Two-motor robot: Pico, motor driver, ultrasonic distance sensor, LiPo battery with charging and protection”
M01 Battery, charging and protection, M02 Regulators, M03 Pico board, M04 Motor driver and motors, M05 Distance sensor with level handling
Full schematic and build guide; LiPo and motor rules checked
Advanced showcase
“Automotive dashboard (instrument cluster)”
M01 Battery input and protection; M02 Power tree and system basis chip; M03 MCU or display SoC with supervisor; M04 Memory; M05 Vehicle network (CAN FD, LIN, optional Ethernet); M06 Display and backlight; M07 Gauge drivers; M08 Telltale and lamp drivers; M09 Chime; M10 Inputs and sensors; M11 Harness connector and test points
Functional and logical views complete; electrical overview complete; pin-level sheets for M01, M02, M03 (core) and M05; others architecture only
Advanced showcase
“TV satellite decoder”
M01 Power supply and standby; M02 RF front end (LNB supply, DiSEqC, F-connector, tuner or demodulator); M03 Decoder SoC (demux, CPU, GPU, decoders); M04 Conditional access interface (smartcard or CI+); M05 Memory (DDR, eMMC); M06 Audio and video out (HDMI with HDCP, S/PDIF); M07 Connectivity (Ethernet PHY, USB, Wi-Fi); M08 User interface (IR receiver, front panel); M09 Clocks, reset, boot
Same cut as above: detailed sheets for M01, M02 interface, M04 and M09 power and reset basics; others architecture only
The two advanced showcase scenarios deliberately target architecture fidelity first. They demonstrate the three-view model on large products and are not the main maker path.
14. Non-functional requirements
• Performance: canvas stays at 60 fps up to 2,000 symbols per sheet; ERC under 1 s for 500 parts.
• Reliability: the model output never crashes the app; invalid output is rejected at schema validation and retried.
• Determinism: the same design model always renders the same layout (stable seeds); layout is separate from generation.
• Security and privacy: API keys server-side only; prompts and designs private by default; no training on user designs without consent; clear data retention policy.
• Browser support: current Chrome, Edge, Firefox, Safari; usable on tablet; on a phone the Build guide and BOM are readable at the bench, the active revision ID and changed connections are shown clearly, an “Open saved project for bench” entry is prominent on mobile landing, and the canvas is view-only.
• Compliance and IP: own symbol artwork; library data licensed or self-authored with source references; legal review of standards usage.
• Safety: every export carries “generated draft, review before you build”; designs with lithium batteries, motors or voltages above 12 V show a safety note; mains-powered designs are declined in the POC.
• Cost and access: no install; a free tier large enough to complete the benchmark prompts; works on a mid-range laptop.
• Language: plain wording everywhere; English first, with strings ready for translation.
• Observability: log stage timings, ERC outcomes, repair-loop counts, rule-pack hits and user overrides to improve prompts and rules.
15. POC scope, deliverables and acceptance
In the POC: Must items from section 7 (including M4 pin map view & export and V9 bench handoff); the three tabs; the simple, medium and maker prompts in section 13 at full depth, and the two advanced showcase prompts at the stated architecture depth; maker library of ~22 boards (across key physical variants) and modules plus ~60 discrete parts (resistors, capacitors, LEDs, diodes, transistors and MOSFETs, regulators, 555, relay and motor drivers), each with a verified pinout; generic and maker rule packs; Learn mode; Build guide, BOM, and in-app + downloadable pin map export (`pins.h` / `pins.py`).
Out of the POC: items marked Could, PCB, simulation, collaboration.
Acceptance tests
1.  Voltage divider and blinking LED prompts render a correct schematic with 0 ERC errors in under 30 s.
2.  The three maker prompts (weather station, 12 V load switch, two-motor robot) produce a schematic, build guide and BOM with 0 ERC errors after at most 3 repair attempts.
3.  Seeded-mistake test: prompts that invite known beginner errors (“drive a relay directly from a GPIO pin”, “connect a 5 V sensor output to an ESP32 pin”) are corrected or flagged by the maker rule pack with a plain-language explanation.
4.  Every part in the maker prompts shows a “why”; at least 80% of pilot makers answer three “why” questions correctly.
5.  For both showcase prompts, all three tabs open; every module appears in all tabs with the same ID, name and color; the coverage check (L6) passes; architecture-only modules are labeled.
6.  Clicking a module in the Logical tab highlights its frame on the Electrical tab and its function in the Functional tab.
7.  A follow-up prompt (“add reverse battery protection”) produces a diff, keeps manually locked parts unchanged and re-runs ERC.
8.  Deleting a part removes its wires; undo restores them; ERC updates immediately.
9.  No pin used in any generated design is absent from the library, and both the in-app Pin map view and downloaded `pins.h` / `pins.py` files match the confirmed board's Build guide wiring list pin-for-pin (Review R4).
10. Board variant confirmation (Review R1): starting with “ESP32 weather station” without specifying a variant loads Functional/Logical/Schematic previews immediately under an assumed variant; selecting a different supported ESP32 variant updates ERC, Build guide pinouts and Pin map before the first wiring connection is shown; choosing “I'm not sure yet” still permits exploring with an explicit unconfirmed-variant warning.
11. Cross-view edit consistency (Review R2): (a) adding a display to a sensor-only project updates Functional, Logical (including shared rail current budget on the power module), Electrical and Build guide consistently; (b) changing an LED's target current updates both the resistor value and its “why” / “show the math” explanation in the accepted revision while keeping locked parts unchanged.
12. Laptop-to-bench handoff (Review R3): after generating a project and making one wiring change on desktop, the top-level “Open Build guide” action and “Open on Phone / Bench Handoff” flow (QR bench session link, revision-tagged `.labware.json` or offline bench HTML) open the exact revision on a phone viewport, displaying the revision ID and highlighting the changed wire without coaching.
16. Risks and mitigations
Risk
Impact
Mitigation
LLM proposes electrically wrong design
Loss of trust, safety risk
Library grounding, ERC and rule packs, derating checks, repair loop, review disclaimer
Complex products too large for one pass
Incomplete or inconsistent output
Per-module generation, architecture-only status, explicit coverage checks
Auto-layout and routing look poor on dense sheets
Hard-to-read schematics
Hierarchy, net labels over long wires, module frames, manual editing with locks
Library coverage and pinout accuracy
Wrong pins
Verified pinouts with source reference and review step; start small
Symbol and standards licensing
Legal exposure
Own artwork, legal review, no copied standard text
User edits versus regeneration conflicts
Frustration
Locking, diffs, never overwrite hand edits
Scope creep toward full EDA
POC never ships
Hard cutline in section 15
Cost and latency of many model calls
Poor experience
Per-module parallel calls, caching of library queries, smaller model for checks
Board or module variants differ from the library (same name, different pin order or voltage)
Wrong wiring, damaged parts
Entries name the exact variant with physical identification markings (silkscreen, pin count per side, USB port); architecture preview loads immediately under an assumed variant, while pin-by-pin wiring and Pin map gate on a board confirmation check (with “explore anyway” warning); Build guide shows pin names as printed on the confirmed board
Makers over-trust a generated design
Damaged parts, safety incidents
Visible assumptions, check-after-each-step build guide, safety notes, “generated draft” label
Lithium batteries and higher voltages
Fire or injury
Mandatory protection and charging rules, warnings, decline mains projects
Scope drifts toward a breadboard simulator
POC never ships
Simulation and breadboard layout stay at Could; the POC delivers three tabs plus the Build guide
17. Open questions (status as of v0.3)
1.  [Resolved for POC] Beginner-friendly defaults (Learn mode on, plain-language warnings & fix previews) with a Beginner/Expert toggle.
2.  [Resolved for POC] IEC 60617 shapes by default with an instant ANSI/IEEE zigzag toggle.
3.  Component data source: self-authored verified maker library for POC (~80 parts); evaluate open libraries (Fritzing/KiCad) after license check for MVP expansion.
4.  Does the POC need a visual breadboard layout, or is the pin-by-pin Build guide enough? (POC: pin-by-pin Build guide + bench handoff; breadboard visual stays Could.)
5.  Safety limits: confirm the decline rule (proposal: mains or anything above 50 V) and its wording.
6.  Which simulator or export formats matter first: Wokwi, Tinkercad, KiCad? (POC includes KiCad netlist + Arduino/MicroPython Pin map; simulator hand-off stays Could.)
7.  Hosting, data residency and free-tier limits for prompts and designs (POC runs local/thin server with Google Gemini API + ephemeral bench-handoff sessions).
8.  [Resolved for POC] Functional and logical diagrams are generated and prompt-edited (with interactive inspect, cross-probing, collapse/focus and spec strip edits); full direct canvas editing focuses on the Electrical tab.
18. Roadmap (proposal)
• POC v0.3: scope in section 15. Goal: prove the three-view model, library grounding, the maker rule pack, Learn mode, module traceability, board variant confirmation (R1), cross-view edit consistency (R2) and laptop-to-bench handoff (R3).
• MVP: full editor (text source, waivers, export), maker library of several hundred verified parts, breadboard layout suggestion, simulator hand-off, starter firmware skeleton, KiCad netlist export, accounts, cloud save and project sharing; automotive and broadcast packs begin.
• v1: sheet-level auto-fix, SPICE simulation for analog blocks, datasheet ingestion, community templates and remix, team review and comments, PCB hand-off.
19. Sources
• Autodesk, schematic drawing tips: https://www.autodesk.com/products/fusion-360/blog/top-10-tips-draw-next-schematic-design-like-pro/
• LCSC, five best practices for professional schematics: https://www.lcsc.com/blog/?p=4167
• Zuken, four rules for better schematics: https://www.zuken.com/us/blog/how-to-draw-a-circuit-diagram-4-rules-for-better-pcb-schematics/
• Schematic checklist (A. Greenberg, 2025): https://docs.google.com/document/d/1gCPILcrdGZJjRzIDSL-b3ezVReeK5S-7raeub1RohyE/export?format=pdf
• Altium, schematic validation and connection matrix: https://www.altium.com/documentation/altium-designer/schematic/design-validation
• Altium, common schematic errors: https://resources.altium.com/p/how-to-avoid-the-most-common-errors-in-your-schematic-design-process
• IEC TC 3, graphical symbols for diagrams (IEC 60617, 81714): https://tc3.iec.ch/tc-activity/graphical-symbols-for-diagrams/
• LCSC, PCB schematic design guide (standards overview): https://www.lcsc.com/blog/?p=4070
• CircuitLM, multi-agent schematic generation: https://arxiv.org/html/2601.04505v2
• HWE-Bench, board-level schematic design by LLMs: https://arxiv.org/pdf/2603.18102
• pcbGPT, schematic synthesis with validation: https://arxiv.org/html/2606.01188v1
• SchGen, semantic code representations: https://arxiv.org/html/2605.30345v1
• PCBSchemaGen, constrained synthesis with verification: https://arxiv.org/html/2602.00510v2
• NXP, digital instrument cluster block diagram: https://www.NXP.com/assets/block-diagram/en/DigitalCluster_INSTRUMENT-CLUSTER.pdf
• NXP, CAN/LIN system basis chip (ISO 7637-3, ISO 11898-2): https://www.nxp.com/products/UJA113xA
• Texas Instruments, instrument cluster solution: https://ti.com/solution/entry-level-instrument-cluster
• Texas Instruments, LM74912-Q1 (ISO 7637-2, ISO 16750-2, LV124, TVS selection): https://ti.com/document-viewer/lm74912-q1/datasheet
• STMicroelectronics, STiH337 set-top box SoC: https://www.st.com/ja/digital-set-top-box-ics/stih337.html
• STMicroelectronics, STiH246 data brief (dual DVB-S2, DiSEqC): https://www.st.com/resource/en/data_brief/stih246.pdf
• Linux kernel, Digital TV (DVB) hardware components: https://docs.kernel.org/4.20/media/uapi/dvb/intro.html
Added for the maker edition:
• DigiKey, Arduino simulators for hobbyists and makers: https://www.digikey.com/es/maker/blogs/2022/arduino-simulators-for-hobbyists-makers-and-classroom-environments
• DigiKey, getting started with Tinkercad Circuits: https://www.digikey.com/en/maker/tutorials/2022/getting-started-with-tinkercad-circuits
• ALL3DP, best Arduino simulators: https://all3dp.com/2/best-arduino-simulators-online-offline/
• Electronics For You, Fritzing overview: https://www.electronicsforu.com/technology-trends/fritzing-a-practical-eda-tool-for-rapid-pcb-prototyping
• DigiKey, Circuit Canvas: https://www.digikey.com/en/maker/projects/circuit-canvas-web-app-for-drawing-good-looking-circuits-fast/c2198acb175a4d3280113eeed478e640
• Beginner electronics mistakes (logic levels, flyback diodes): https://www.etechnophiles.com/?p=23631
• Arduino forum, do and don’t for ESP boards: https://forum.arduino.cc/t/dos-and-donts-regarding-the-esp-boards/1447131
• Basic skills for electronics hobbyists (power and load mistakes): https://www.universal-solder.ca/troubleshooting-basic-skills-needed-for-electronics/
• DigiKey Maker.io, common digital electronics mistakes: https://www.digikey.com/en/maker/blogs/2022/avoid-these-common-mistakes-in-your-digital-electronic-projects