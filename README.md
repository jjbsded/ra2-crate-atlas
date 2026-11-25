**English** | [简体中文](README.zh-CN.md)

# Crate Atlas — Red Alert 2 / Yuri's Revenge

Current probability model: **up to 1000 finite retries integrated with exact mathematical weights, reporting final creation success or failure**. Candidate searches remain incremental. See [the model contract](docs/probability-model.md).

Explore where random crates can appear on real maps, compare regions and inspect the game's placement rules. Crate Atlas runs locally on **Windows 10 / 11, 64-bit**, without starting the game.

## Download and run

**v0.6.0 for Windows x64: [ZIP](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Windows-x64.zip) · [7z — smaller download](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Windows-x64.7z)**. Both contain identical complete installations. Fully extract either archive and run **Start Crate Atlas.cmd** or **启动工具.cmd**. No separate Python, Node.js or game installation is required. The 7z download needs a compatible extractor. Stock resources and runtimes are included; no specific Mod configuration or artwork is bundled.

**v0.6.0 Toy: [ZIP](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Toy-Web.zip)**. One maintained Toy combines official precomputed maps and browser-local custom-map analysis with native lossless artwork, within a 50,000,000-byte ZIP. Extract everything and run **Start Toy.cmd** using Windows PowerShell/.NET; no Python, Node.js or game installation is needed. It also supports HTTPS static hosting.

[Release notes](https://github.com/jjbsded/ra2-crate-atlas/releases/tag/v0.6.0) · SHA-256: [Desktop ZIP](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Windows-x64.zip.sha256) / [Desktop 7z](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Windows-x64.7z.sha256) / [Toy ZIP](https://github.com/jjbsded/ra2-crate-atlas/releases/download/v0.6.0/CrateAtlas-v0.6.0-Toy-Web.zip.sha256)

v0.6.0 ships renderer 19: terrain variants, native VPL lighting, vehicle shadows and four deployed unit poses, plus owner-color, DPI, layer-control and launch-cache fixes. Toy shares the rendering rules; probability algorithms and lossless data are preserved. Automatic regions also qualify when their total multiplier is strictly above 50×. See [Toy](TOY.en.md) and the [combined rendering porting guide](docs/rendering-porting-guide.md).

Choose a release asset above for a runnable package; GitHub's “Source code” downloads omit the full runtime and stock archives. Extract upgrades into a new folder. The full launcher automatically replaces an identified older local service. See [portable use and migration](PORTABLE.en.md).

## English and Chinese

On first launch, the tool follows the **Windows display language**: Chinese selects Simplified Chinese; other languages select English. Switch using **中文 / English** at the top of any page. Subsequent launches remember that choice. UI text, explanations, map / video annotations and diagnostics follow the language; user-entered names, paths and numerical results are preserved. Official maps are searchable by English and Chinese names, full Pinyin and Pinyin initials in either interface language; for example, `Heck Freezes Over`, `bingtianxuedi` and `btxd` find the same map.

The choice is saved locally in `data/ui-language.json`, excluded from Git and release builds. Opening the demo directly as a file uses the browser's language and browser storage instead. All guides below have a language switch at the top.

## What you can do

Toy combines official precomputed maps with browser-local custom-map analysis. It retains native lossless artwork where bundled, exact probability data, regions, origins, touch navigation, 3D and exports within a 50 MB ZIP. See [the Toy guide](TOY.en.md).

For local source testing, use **Start Crate Atlas.cmd / 启动工具.cmd** for the full map tool or **启动演示.cmd** for the probability demo. Their shared `run-python.cmd` prefers bundled Python, then `CRATE_ATLAS_PYTHON`, a project `.venv`, the workspace’s relative portable runtime, or valid Python on PATH; it skips Windows Store placeholders and runs the current project's code. A built Toy package runs through its own **Start Toy.cmd** using Windows PowerShell/.NET without Python. The workspace **启动Toy网页版.cmd** uses the local `output/latest-release.json` pointer.

- **Analyze real maps.** Open `.map`, `.yrm` or `.mpr` files, or choose from 248 original official multiplayer files, deduplicated into 213 choices by physical layout, player starts and crate spawning. Search and filter by game version, mode, maximum players and theater. Build, technology, combat and pickup-reward differences do not split equivalent maps. Sort by native menu order, Chinese pinyin, English name, player count, area or theater. Original RA2 maps also support YR rules. Natural-crate restrictions are advisory and do not hide calculated results.
- **Read probabilities.** The stock static model integrates up to 1,000 attempts with exact mathematical weights and reports final creation success or failure. Percentages use two significant digits. Relative multipliers use the ordinary, no-incoming-transfer cell as the **1× baseline**, not the map-wide average.
- **Compare regions and teams.** Both editions support automatic regions with A–D teams, independent Neutral players (default), and Empty slots. Teammates share territory and never block one another. Region-mode player pins show region colors/team letters or faded red crosses for empty slots. Center labels show names at 70% of the probability font size, vertically centered, with white outer / black inner outlines. Settings, undo/redo and exports retain the applied teams.
- **Erase across regions.** Choose **Empty** as the active region to remove all memberships under a brush, box or fill, including overlaps, regardless of Add / Remove or Shift. The picker and Ctrl + left-click can sample unassigned cells and restore the previous tool. Empty is saved as an editing state, without adding a statistics region; undo/redo still applies.
- **Inspect transfer origins.** Select a destination to highlight origins that can reach it through nearby search, including projection priority. Percentages mean “chance of reaching this destination with this origin fixed,” averaged over frames and excluding retries. Direct rerolls are not transfer origins. Click the same cell again to deselect; dragging does not deselect.
- **Simulate a layout.** Place Grizzlies, Sea Scorpions, Yuri hover transports and one military building per footprint, marked by 3-pixel remap stripes in regional colors or yellow/black. Use normal/chrono destruction, restoration brushes, bulk clearing, undo/redo and cached delta import/export. Toggle the simulation while retaining edits; recalculate either layout. Base adjacency is not required. See [simulation rules and implementation](docs/simulation-mode.md).
- **See passability risks.** Pink marks cells that can receive a crate and then become impassable to ordinary infantry / tracked vehicles. Hatching marks additional potential risks after completely clearing buildings, minerals, trees and units without rubble. These markers do not claim a complete reachable route.
- **View original artwork.** Terrain, heights, buildings, infantry, vehicles and aircraft use original resources, static facings and house colors. A display selector combines artwork opacity and occupancy markers. Probability labels stay on top.
- **Inspect nearby terrain in 3D.** Select a cell and open **3D view**. Rotate, zoom and pan; inspect high cells and the height-difference test area, and compare before / after placement. Default patch: 21×21; choices: 9, 13, 17, 21 or 31 cells per side. Probability colors / labels start off independently. Original theater textures, ramps, cliff relief, bridges, minerals and trees load locally. Buildings / units and complete pathfinding are outside the terrain inspector's scope.
- **Use the navigator.** Drag, minimize or close it; reopening restores its initial position. Click / drag the minimap to locate the viewport. Eight-way buttons and arrow keys move the selected cell; adjacent arrows combine within a short delay. Export the current view as PNG or the entire map as a high-resolution JPEG with readable multipliers.
- **Learn the mechanism.** Three tabs open the Map calculator, Crate Generation Demo and High-Ground Blocking Demo. Crate playback and MP4 export start with probability and occupancy overlays off; the origin marker has no text badge. The canvas fills the content width and renders at the current display DPI, including its independent fullscreen preview. Phase fields show actual default seconds and offer individual resets. Untouched defaults preserve variable search-round durations, probabilities, scan order and PRNG frames. The high-ground demo includes an isolated high cell and a real-map excerpt, without importing a map or configuring resources.
- **Load directory resources (Full only).** Discover rules, art, loose files, expansion MIX archives and includes, including existing CNCMaps ModConfig profiles with custom rules/art and theater resources. See [compatibility and real-map validation](docs/mod-directory-compatibility.md). Unknown or unsupported behavior retains warnings and approximate calculations; Toy does not load Mod resources.
- **Browse game folder maps (Full only).** Search loose maps, packaged maps and missions in the selected game directory. Effective overrides take priority; older packaged versions can be shown separately. Double-click or use arrow keys and Enter to open with that directory's resources.

Analysis describes the map's **initial static state**, not a running match, executed triggers, spawn frequency or arbitrary Mod engine extensions. Mode labels identify map variants; they do not simulate a mode's opening units or later gameplay. See [real-map scope](REAL-MAPS.en.md), [bridge behavior](docs/bridge-crates.en.md) and [official-map loading](docs/stock-map-loading.en.md).

The catalog includes Battle, Megawealth, Land Rush, Naval War, Team Alliance and cooperative maps. Meat Grinder is merged into equivalent modes; Naval War remains for Alaska Oil Spill and Depth Charge and is also shown on combined entries. It excludes campaigns, unlisted distribution files and registry references absent from the original archives. All **248 included map files** can be analyzed under the static model, including ordinary ramp ore, boundary bridges, objects above / below high bridges, initially closed gates and cooperative empty-foundation building records. English map names are display translations; catalog provenance retains the original registry / string-table names and filenames.

## Region statistics

Open **Region statistics** after loading a map. It starts with 12 empty regions and a 2:1 elliptical brush that matches the game projection. Names and colors are editable; new colors maximize perceptual separation from existing ones. The probability layer and labels switch off on entering editing; the nearby **Probability: On / Off / Mixed** button stays synchronized with the original controls.

- Screen-aligned rectangle selection and game-coordinate parallelogram selection preview while dragging and commit on release, using cell centers. Rectangle, parallelogram and ellipse brushes have adjustable sizes. The ellipse preview outlines the cells it covers. Erase removes cells from the current region only.
- Right-drag or Alt + left-drag pans; the wheel zooms; Esc cancels a stroke. **Pick region** or Ctrl + left-click selects the region under a cell, then restores the last non-picker tool. Unassigned cells select **Empty**. With overlaps, the current region wins if present, otherwise the top region does. In Region mode, hold Shift to swap Add and Remove until you release it. In View and Placement modes, hold Shift to move objects and keep it held to move another after dropping or cancelling. In all three modes, Alt erases objects without rubble and Ctrl+Alt restores them.
- Overlap is off by default. Painting transfers membership to the active region. Turning overlap off keeps the active region first, then creation order. Undo keeps 20 edits; use Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z. New edits clear the redo branch.
- Region transparency defaults to 50%, is adjustable and saved. Only usable cells with at least partial camera coverage are selectable; the upper restricted band and cells outside camera bounds are excluded, including when restoring backups. Ordinary zero-probability cells remain selectable.
- The sortable list shows total and area-average multipliers for land crates, water crates and both. Averages include selected zero-probability cells and use the corresponding category's cell count; an empty category shows `—`. Statistics share the map's 1× baseline and ignore display filters. Each row has a tight terrain crop and a minimap location marker; click to locate.
- **Player starts** is on by default. Numbered circles 1–8 represent map waypoints 0–7, not current units or player factions. The switch applies to the main map, minimap, region thumbnails and exports; known single-player maps omit these markers.

Selections autosave in this browser by the original map's SHA-256 and survive reanalysis or resource changes. Before changing browser, address / port or clearing site data, use **Export plan** to back up simulated placements and regions. On the same map, **Import plan** lets you restore both or either one. Damaged records and cross-tab conflicts are reported. Approximate results remain clearly labeled in regional comparisons.

## Source and development

Git contains application code, example maps, research documentation, tests and required small local components. Large original archives and full runtimes are release assets. Results, screenshots, videos, caches, local settings and Mod resources are excluded.

```powershell
gh repo clone jjbsded/ra2-crate-atlas
cd ra2-crate-atlas
python -m pip install -r requirements.txt
python -B server.py --open
```

Use Python 3.11+. Provide stock `ra2.mix` and `ra2md.mix` under `assets/original` (fixed hashes are checked), or use a prepared portable environment. Video export additionally requires Node.js, `@napi-rs/canvas` and FFmpeg. Default port: 8767; override with `--port 8777`. `--page demo` opens the probability demo. `index.html` also supports direct file opening for the offline interactive demo.

The height demo is served at `http://127.0.0.1:8767/cliff-demo.html`. Rebuild its data with `python -B build-cliff-demo.py`. It reuses the terrain viewer but does not calculate probabilities or complete routes for the isolated-high-cell teaching layout.

Representative checks (see [architecture](ARCHITECTURE.en.md) for the full boundary / cache suite):

```powershell
node verify-i18n.cjs
python -B verify-i18n.py
node verify-exact.cjs
node verify-random-frame.cjs
node verify-timing.cjs
node verify-terrain3d.cjs
node verify-map-presentation.cjs
python -B verify-official-maps.py
python -B verify-module-boundaries.py
python -B verify-cliff-demo.py
python -B verify-portable.py
python -B verify-source-package.py
```

Canvas tests need `NODE_PATH` pointing to `runtime/node/node_modules`. For actual-map region checks, run `node verify-regions.cjs output/<analysis>/result.json`.

Build a portable package with verified local runtimes:

```powershell
.\runtime\python\python.exe -B build-portable.py --output ..\CrateAtlas-v0.5.0-Windows-x64 --node .\runtime\node\node.exe --node-license .\runtime\node\LICENSE --ffmpeg .\runtime\ffmpeg\ffmpeg.exe --version v0.5.0 --archive-format both
```

The output folder and requested archives must not already exist. Building both formats requires 7-Zip; `--archive-format zip` builds ZIP only. The builder validates module coverage, browser dependencies, stock archives, precomputed data, native-source digests, voxel provenance, Canvas and FFmpeg before copying files. It creates a file manifest and a SHA-256 checksum for each archive. Extract to a separate test directory, then run `python -B verify-portable-install.py --root <extracted-folder>`. Do not repackage that test directory: verification creates analysis and video outputs.

To rebuild the official catalog from an original Windows game installation:

```powershell
python -B build-map-catalog.py --game "D:\Games\Red Alert II"
```

The builder reads `MULTI.MIX`, `multimd.mix`, official PKT registrations and CSF strings; map bytes are preserved. Catalog metadata records source hashes, merge evidence and omitted references. Shared-version comparison includes terrain, levels, ramps, overlays, occupancy, cleared-object state and crate-related rules; preview images, lighting, AI and editor metadata do not affect merging. Unresolved comparisons keep separate version labels.

## Guides

| Guide | Contents |
| --- | --- |
| [Portable use and migration](PORTABLE.en.md) | Setup, language, optional resources, saved data, upgrades and troubleshooting |
| [Real-map analysis](REAL-MAPS.en.md) | Exact probability model, support boundaries, overlays and exports |
| [Rendering](RENDERING.en.md) | Original artwork, object placement, 3D reconstruction and caches |
| [Architecture](ARCHITECTURE.en.md) | Module responsibilities, dependencies, jobs and regression checks |
| [Crate mechanism research](docs/random-crate-generation.en.md) | Random origins, nearby search, retries, slopes and height changes |
| [Bridge research](docs/bridge-crates.en.md) | Deck / ground occupancy, placement, collection and bridge art |
| [Official-map loading](docs/stock-map-loading.en.md) | Ramp ore, boundary bridges and exceptional stock records |
| [Third-party notices](third-party-notices.md) | Component provenance, licenses and original asset rights |

Original game assets, Mod assets and third-party components retain their respective rights and licenses.

## Official precomputation and lossless storage

The desktop tool retains 278 verified Battle / Team Alliance gameplay inputs. Deduplicated entries reuse their original-file results; newly available engine combinations are calculated on demand. It matches map content, game version, rules/art/terrain and the calculation model before restoring exact probabilities, ordered transfer origins and risk markers. Full-resolution rendering and detailed 3D continue to use current local assets. Missing, incompatible or corrupt cache entries fall back to live calculation; Mod-directory analysis remains live.

Completed official views are also reused from a validated local disk cache. **Recalculate** bypasses both caches, keeps the current view and saved regions, and uses the current resources. The status distinguishes official precomputation and local cached results. These features are included in v0.5.0.

Rebuild bundled data with `run-python.cmd -B build-official-precomputed.py --output official-precomputed-new --jobs 3`, verify it with `run-python.cmd -B verify-official-precomputed.py --data official-precomputed-new --render`, then replace the bundle directory when the service is stopped. Existing output directories are preserved. The portable builder validates and includes only manifest-listed stock gameplay data; rendering, personal regions and Mod data are excluded.

Current builds use lossless XZ for bundled probabilities, gzip for newly generated desktop reports, and pixel-exact WebP for map images, with duplicate layers shared and optional idle recompression. Existing result URLs and older PNG/JSON reports remain supported. The portable builder creates both ZIP and smaller 7z packages; see [storage and packaging](PORTABLE.en.md). These changes preserve probability precision and original artwork resolution.

Automatic partition creates standalone player-free land/water regions when non-shore area exceeds 35 cells OR the candidate region’s combined total multiplier is strictly greater than 50x. Totals use the same map baseline as the statistics table and exact numerators, counting each coordinate once. Exactly 50x does not qualify. Connectivity, ownership and area sorting are unchanged. Click Repartition to update saved regions.
