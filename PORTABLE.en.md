**English** | [简体中文](PORTABLE.md)

# Portable use and migration

The portable package supports Windows 10 / 11, 64-bit. Extract the **entire ZIP** to a writable folder and double-click **Start Crate Atlas.cmd**. It opens real-map analysis. Choose **Official maps**, or open a `.map`, `.yrm` or `.mpr` file. Search the catalog by English / Chinese name or filename and filter by version, mode, maximum players or theater. Shared entries still let you choose RA2 or YR analysis rules. The large button at the top switches to the probability demo.

The package contains verified stock Red Alert 2 1.006 and Yuri's Revenge 1.001 rules, terrain, building and unit assets. No game installation, MIX selection or online download is needed. Python and its decoding dependencies, the native search tool, voxel components, Node.js, Canvas and FFmpeg are included.

## Language

On first launch, the tool uses the Windows **display language**: Chinese selects Simplified Chinese; other languages select English. Use **中文 / English** at the top of any of the three pages to change it. Changing language reloads that page and retains its current result URL and saved regions. Later launches use the saved choice, including after a server restart or from another browser connected to the same installation.

`data/ui-language.json` stores this preference. It is local to the installation and excluded from source control and newly built packages. To carry it into an upgrade, copy this file to the new installation. Otherwise the new installation chooses from the system language again. A demo opened directly through `file://` uses the browser language and browser storage instead.

The interface, map / video annotations, explanatory text and diagnostic messages follow the selected language. Map coordinates, numerical results, API identifiers, paths, filenames and user-entered map / region names are preserved. Official maps can be found using either language regardless of the current UI language. English documentation links are available from the English interface and at the top of each document.

## Optional game directory

Use **Game directory (optional)** for another installation or a Mod. Enter its root path or click **Browse…**, then **Save and close**. Saving enables that directory and reanalyzes the current map. Browsing alone does not save; Cancel keeps the previous setting. The default is **Auto · Prefer selected directory**, falling back to bundled YR resources when none is configured. Bundled RA2 and YR can also be selected explicitly. An invalid directory does not replace the previous setting.

Discovery reads loose INI files, numbered expansion MIX archives, standard nested archives and explicit includes. No particular Mod's resource order, configuration or artwork is embedded. Directory probabilities are approximate: uncertain objects are assumed to make final placement fail and retry. Expansion DLL behavior and custom launcher loading are not verified. See [analysis scope](REAL-MAPS.en.md).

New packages start with no Mod path and contain no absolute paths from the build machine. Existing installations keep their saved directory.

| Location | Purpose |
| --- | --- |
| `assets/original` | Bundled stock archives, verified by fixed SHA-256 hashes. Keep them with the tool. |
| `official-maps` | Offline original multiplayer maps and searchable catalog. |
| `data/game-directory.json` | Optional local directory path; excluded from Git and builds. Old local settings retain only the path. |
| `data/ui-language.json` | Saved interface language; excluded from Git and builds. |
| `output` | Analysis results, images, videos and exports. Saved results can be reopened. |
| `runtime` | Bundled runtimes and voxel components. Do not move these separately. |

Region selections are stored in the browser, keyed by the original map's SHA-256. Before changing browser, address / port, or clearing site data, use **Export plan** to save placements and regions. On the same map, **Import plan** lets you restore both or either one. Copying the installation folder alone does not migrate browser storage.

Legacy MIX imports under `data/resources` no longer participate in default loading. Research CLI runs can still explicitly supply `--ra2-mix` and `--yr-mix`.

## Starting and upgrading

Keep the launcher window open. If the default port is occupied, run `"Start Crate Atlas.cmd" --port 8777`. Do not run from inside the ZIP. The tool does not write the registry or modify game files.

Extract upgrades into a new folder. The current source and subsequent builds automatically replace an identified older Crate Atlas service on the same port, including another installation. Launching the same installation and code reuses its service. Servers with the shutdown interface finish active calculations, uploads and exports first. Startup waits up to 60 seconds; a timeout leaves the old service running, so retry later. Unidentified applications are never terminated; use `--port 8777` instead.

Windows v0.2–v0.5 servers lack this interface. Migration verifies their health response, known server source, listening PID, Python command, executable and process creation time before terminating that process. These versions cannot report all active jobs, so unfinished work may be interrupted. If verification fails, the process is left running with an explanatory message. The published v0.5.0 archive does not include this improvement unless locally patched.

Handover does not migrate another installation's `output` or configuration. Reopen the map if an old tab references results from the previous folder. Browser region selections remain available on the same port. **Start Demo.cmd** opens the probability demo directly. **Height demo** at the top opens the isolated-high-cell example. The 3D views require WebGL.

The release's `.zip.sha256` checks the download. `release-files.json` records each packaged file's size and SHA-256. `portable-build.json` records the version, build time and runtime versions without the build machine's absolute paths.

**Cannot connect to the local tool service** (formerly `Failed to fetch`) means the browser request failed; it does not mean official maps are missing or a game directory is required. Start the launcher and keep it open, then retry. If an old API is reported, stop the old server, start the new one and refresh. A missing bundled map archive has a separate extraction error.

## Running from source

Use Python 3.11+ and `python -m pip install -r requirements.txt`, and provide the original resource archives. See [README](README.md) for their location. The portable bundle includes `output/realmap-tools/map-search.exe` and its source digest. Editing the C source requires recompilation; select GCC through `CRATE_CC` or PATH.

Vehicles, aircraft and voxel turrets use `voxel-worker.cs` / `output/realmap-tools/voxel-worker.exe` to call `runtime/voxel/CncVxlRenderText.dll` in a hidden x86 process. No map editor installation or running editor is required. A source installation can compile the bridge through Windows .NET Framework; the portable bundle includes it precompiled. `CRATE_VOXEL_DLL` overrides the component path.

Video dependencies can be set with `CODEX_NODE_MODULES` and `FFMPEG_PATH`; bundled runtimes take priority by default. Licenses and component sources are described in [third-party notices](third-party-notices.md) and the package's `runtime/THIRD-PARTY-NOTICES.md`.

The server root opens the map page. Use `index.html` or `--page demo` for the probability demo.

## Precomputed caches and lossless storage (v0.5.0+)

`official-precomputed` holds Battle / Team Alliance gameplay data for both ore/tree layouts (about 9.07 MB with lossless XZ), without duplicate artwork. Portable builds validate the model revision and file checksums. Entries load per map; unavailable or stale data falls back to live analysis. `output/official-render-cache` indexes locally generated views and is not packaged; deleted or damaged results are regenerated.

**Recalculate** bypasses both bundled and rendered caches while retaining the view and regions. Precomputation improves loading, with full-resolution artwork, detailed 3D and exports preserved. It does not change frame rate or probability definitions.

New desktop reports and CSV downloads are stored as gzip while retaining their existing `.json` / `.csv` URLs. Older results remain readable without migration. Map images use lossless WebP with unchanged dimensions, color and transparent pixels; identical ground/object layers share one image. Images exceeding the encoder's dimension limit retain PNG. Idle recompression further reduces storage without changing pixels or probabilities. Developer scripts calling the analysis CLI still receive plain JSON/CSV files.

Portable builds create both ZIP and smaller 7z packages by default, each with SHA-256 checksums and identical extracted contents. Install 7-Zip on the build machine or pass `--seven-zip`; use `--archive-format zip` for ZIP only. Users need a compatible extractor for the 7z package; running Crate Atlas itself does not require 7-Zip.

## Launch and browser caching

Each launch opens a fresh document URL with the current build fingerprint and a unique launch token. Full-edition HTML, JavaScript and CSS responses use `Cache-Control: no-store` and always return current bytes, including for old conditional requests. Local script/style references also include the current build fingerprint so the first upgrade bypasses previously cached assets.

This does not clear browser storage, saved regions, analysis results or normal PNG/WebP map-image caching. Existing tabs are not forcibly reloaded; launching again opens the current UI. Toy static hosting has its own resource hashes and cache policy. Checks: `verify-server-cache.py` and `verify-server-lifecycle.py`.
