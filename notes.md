How to ensure that next version of KiCad doesn't break our app?
Or at least ensure compatibility and update our app API, dependencies accordingly

    I think that we should be able to install any version of KiCad and use it.  If there is a breaking change, we should be able to install the previous version and use it.  We should also have a way to automatically update our app to be compatible with the new version of KiCad.

When installing first time LabWare, detect if KiCad is installed. If not, ask the user if he wants to install KiCad. If yes, ask for the version of KiCad to install. If no, exit the app. If KiCad is already installed, ask the user if he wants to update KiCad. If yes, ask for the version of KiCad to install. If no, exit the app. If KiCad is not installed, we need to provide a way to install it.

in the bottom bar we must provide same functionalities as the Anti Gravity IDE with a terminal view, and the icons associated to open multple windows (Files Explorer, Debug Console, Problems, Output, Extensions, Terminal, etc.) and a window for AI Chat.

We must allow the user to choose the AI models and effort he wants to use. If the user does not choose any, we should use the default ones.

in LabWare IDE, when loading a shcematic or when an existing schematic is alreay open, if there are errors, the AI assistant must help fix the schematic. 

What I mean is that there are 2 modes : 
1. creating a new schematic, then AI has full responsibility to guide the user to create the schematic. In this case, no constraint or predefine rule should be applied. The schematic should be created as per AI's will.
2. when the schematic is already open, there must be a button to fix those errors by the assistant or provide recommendations to the user

when AI is running, there is no progress bar, status on the different steps on going to help user understand if it is stuck or still in progress... user experience is a key element!!

Possibility to provide an URL of a website containing specifications of the schematic to be created or containins an existing .sch or an image of a schematic to be created in our environement. If components do not exist in our library, the Assistant must propose alternatives to the user to replace them.

Possibility to provide a BOM of components and ask what can be created

When schematic is clear and stable, before generating the PCB we can give the option to the user to generate the code if a Microcontroler is detected (like STM32, ESP32, etc.)


If the user ask for PCB, AI should propose several options based on the number of layers, type of connectors, dimensions, etc.

when generating a schematic or updating a schemating with new requests, extra care and focus on the wiring mechanisms in order to have a readable schematic and not spend time to re place components. If some wires are crossing each other, AI should try to reroute them to avoid crossing wires. If wires are too close to each other, AI should try to reroute them to avoid wires being too close to each other. If it is not possible then use netlist to indicate that a connection exists but is not visible. This is very important for the user experience.

In the settings section, user can enter its own API key according to the chosen LLM

Add a voice control section to
talk to the assistant (text to speech + speech to text)

Add a section in the settings (optional, only for advanced users) to enter its own schematic rules, i.e. what should be visible on the schematic, what should not be visible, what should be grouped, what should be hidden, etc.

woukd it be possible to add a section to show for beginners how to create a schematic, i.e. a step by step guide to create a schematic from scratch.

would it be possible to see in the LabWare schematic section the placement of each component on the board? i.e. on the left we see the schematic and on the right we see the placement of each component on the board when AI assistant is thinking and proposing solutions?


In the LabWare project section, we should allow the user to create multiple projects. Each project should have its own set of schematics, and PCBs. 


when the mouse is in the canvas or schematic view, scolling with the mouse allows to zoom in and out. also the pan function to move with the mouse should be possible. This will allow to navigate easily in the canvas or schematic view.

---
### LabWare Assistant Proposals & Post-v2.1 Roadmap Ideas

1. **Topological Placement & Crossing-Minimized Schematic Router (Enhancement to Item #29):**
   - Replace column-by-stage placement with a connectivity-aware force/Sugiyama layout that places tightly coupled parts directly adjacent (e.g., placing decoupling cap C1 right beside U1's power pins, series resistor R1 on the exact same row as LED D1, pull-down resistor R2 directly below MOSFET Q1's gate, and flyback diode D1 parallel to motor M1) before running A*/channel orthogonal routing with crossing minimization and clean net-label fallback for dense buses.
   - Route power symbols (`GND`/`+3V3`) on tight 2.54 mm header pins (like `SSD1306` pin 2 `GND` above pins 3–4 `SCL`/`SDA`) via a short horizontal jog or upward/leftward offset so `GND` text never overlaps adjacent signal wires, and offset net labels away from orthogonal wire crossings.
2. **Model & Effort Selector in IDE Status Bar (Item #10):**
   - Add a clickable model/effort picker in the right Agent composer & bottom status bar allowing users to pick `gemini-3-flash-preview` / `gemini-3.1-flash-lite` / `Pro` and thinking effort (`Minimal` / `Low` / `Medium` / `High`), persisted per user.
3. **KiCad Version Compatibility Adapter & First-Run Installer (Items #1–6):**
   - Introduce a versioned `KicadCliAdapter` capability layer (detecting KiCad 9/10/11+ CLI flags, ERC JSON schemas, and future KiCad 11 Schematic IPC API for true live in-place reload without reopening Eeschema) plus an onboarding wizard to detect/install/pin KiCad versions.
4. **Multimodal Input: URL / Datasheet / Schematic Image / Existing BOM Ingestion (Items #20–22):**
   - Support pasting a datasheet/spec URL, uploading a reference schematic image (via Gemini multimodal vision), or uploading a CSV BOM to brainstorm buildable circuits and automatically suggest pin-compatible library alternatives when a part is missing.
5. **Interactive Schematic Cross-Probing & Click-to-Highlight:**
   - Parse SVG symbol/net coordinates so clicking a component in the Explorer, a row in the BOM, or an error in the Problems panel zooms and highlights the exact component/pin directly on the KiCad SVG canvas.
6. **MCU Firmware Starter & PCB Stackup Advisor (Items #24–27):**
   - Once ERC = 0 and the schematic is finalized, offer optional pin-map/starter firmware generation (ESP-IDF/Arduino/MicroPython) and a PCB advisor proposing 2-layer vs. 4-layer stackups, connector choices, trace widths, and board dimensions before launching KiCad PCB Editor.

---
### Implementation Status Snapshot (2026-11-28)
- **Implemented & Automated-Tested (`58/58` tests passing + Real Chrome Verified):**
  - Tight-header `GND` jog routing, barycenter neighbor alignment, and crossing-avoiding net label placement (`blueprintCompiler.ts`, `engine.ts`).
  - AI Model & Reasoning Effort selector in the Agent composer & status bar (`GET /api/models`, `localStorage` persistence, server defaults).
  - KiCad version compatibility & setup checker (`supported` / `untested-newer` / `too-old` / `missing`, OS install command & release link).
  - Multimodal reference schematic image upload (PNG/JPG/WebP), CSV/text Parts BOM ingestion, and SSRF-guarded Spec URL ingestion.
  - Real-netlist MCU Firmware Starter (Arduino `.ino`, MicroPython `.py`, `pins.h`), 3-option PCB Stackup Advisor, and 1-click **Open KiCad PCB Editor** (`Firmware & PCB` bottom tab).
  - Live AI progress bar + elapsed timer + **Stop** cancel button, one-click **Fix Errors with AI** in Problems, strict per-tab Agent scoping, and 1-click **Ask AI** on components and Problems rows.
  - **Mouse-Wheel Zoom & Click-and-Drag Pan** directly on the schematic canvas (`25%–400%`, double-click / Fit reset).
  - **Live Split-View Board Component Placement Preview** (`Board Preview` toolbar toggle: Schematic on left + netlist-grounded 2D PCB placement, RF antenna keepout & ratsnest on right, synced while AI thinks/reviews).
  - **Multi-Schematic & Multi-PCB Projects** (`+ Sch` & `+ PCB` inside every workspace project folder with independent `.labware/` metadata & direct KiCad PCB launch).
  - **Settings Sidebar** with runtime **Custom LLM API Key** override (masked status, reset to `.env`) and **Advanced Custom Schematic Rules** (visibility, grouping, wiring & freeform rules injected into AI prompts).
  - **Voice Control** for the AI Assistant (Web Speech API Speech-to-Text dictation in composer + Text-to-Speech read-aloud with auto-speak & speech-rate settings).
  - **Beginner's Interactive 6-Step Schematic Guide** (persisted progress checklist, safety formulas, 1-click "Try This Example in LabWare").
  - **Antigravity Safe Workspace Terminal Tab** (`kicad-cli`, `ls`, `pwd`, `find`, `cat`, `head`, `tail`, `wc` via allowlisted `execFile` with path confinement) + Status Bar quick-access window shortcuts.
- **Remaining for Future v2.3+:**
  - Interactive SVG canvas click-to-highlight cross-probing (mapping SVG `<g>` coordinates back to KiCad refs/nets).
  - Full interactive desktop installer wizard to download/install/switch KiCad binaries automatically from inside LabWare.
  - Native KiCad 11 Schematic IPC API integration once KiCad 11 ships (for live in-place Eeschema reload without reopening).


New :
In the workspace left panel, allow to reduce the number of projects displayed, i.e. show only the last 3 projects or allow the user to filter the projects.

in the window labware IDE for kicad, after creating a new project or entering a prompt or pick up an existing project, this window should be replaced by either :
LLM steps by steps execution until the schematic is displayed
or directly the exisitng schematic or PCB if we are in PCB mode.
if the user closes the window we should be able to recover the state of the window, including the LLM steps by steps execution or the exisitng schematic or PCB.

Generating the step by step real hardware set up, wire, all detailed steps for the users in a extremely readable with clear schematic in order to guide him creaitng its own prototype on a breadboard.

if we already generated step by step for a project we should allow user to re-generate it for the entire project or only for a specific part of the project.


Improve error handling as it seems whenever there is an issue, the user doesn't know and allow easy way to restart the process.

in the right panel, the history should be like any chat at the bootom and always visible, the latest message. the oldest is at the top when scrolling could be necessary.

PCB from KiCad opens but no layout is done. Is it implemented?
the description, info provided in the right panl must simple et clearer. the text is too long. make it shorter, and more readable.

Allow user to add notes to the project, like what he did, what he wants to do next, etc. these notes should be visible in the left panel project description when clicking on the project name in the list of projects. The note field should be editable and the notes should be saved in the project metadata. Also the LLM can be directed to the notes and propose to the user ti draw the schematic or PCB or the next steps or steps to add the component to the schematic or PCB, etc. and this should be in a context where the LLM is aware of the project status, what has been done, what has not been done, and what the user wants to do next, and should use the notes as a context to provide the best possible answer.

components placements improvements as sometimes they are placed outside the limited area

New_1 : after entering a prompt, clicking enter, should send the prompt, instead the cursor goes to the next line. Modify it acccordongly based on the followning :
enter --> send the prompt
Shift + enter --> next line

remove Explain and Math and New project ... at the bottom of the right panel

New_2 : the left bar is not user friendly at all.
Add a project section with some king of hierarchy tree to allow user to see the files in the project.
Add an icon for creating new project not inside the right panel and remove this section from the right panel.

add the note icon below the beginner step by step icon (it's a pen icon) to open the notes section. This one should be the same ui as the beginner step by step section and should be able to open and close like the beginner step by step section, in the same panel where is the beginner step by step section.

the schematic guide for beginner is way to dense, a lot of text. it is boring and not easy to read. improve it. lokk at existing tool that provide tutorail for beginners and copy the ui. and make it more interactive and fun.

inactibe the buttons for board preview, PCB mode and breadboard, firmware and PCB. As we have to make the current features matur and stable. and also those features need more work to be user friendly.

remove LabWare Agent and the type of agent in use at the top of the right panel as this information is redondant with the choice section at the bottom of the right panel.

After commiting this version to Git. I want you to propose a plan for refactoring the entire codebase to follow the mvc design pattern and according to the LABWARE_CODEBASE_AUDIT.md