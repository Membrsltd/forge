# Real-world exports

Forge turns a report's CAD summary into files you can take into other tools:
a 3D model (STL, glTF, GLB), a dimensioned blueprint (SVG, PDF) and two
explainer animations (a turntable GLB and an animated build-sequence SVG).
This page describes what each export contains, where the files go, and how
the app records and shows them.

## What the exports are built from

The glTF, blueprint and animation exports start from one *export source*,
gathered in `apps/desktop-main/src/ipc.ts` (`buildExportSource`) from the
job's report. If that job has no report, the project's latest report is used,
and the parsed idea fills in anything still missing. The STL export works
differently (see [IPC channels](#ipc-channels)).

| Field | Source |
|---|---|
| Title | Project name, else the report summary, else the idea summary, else "Prototype" |
| Shape and size | `report.payload.cad.primitive` and `.dimensions`, else inferred from the idea text (default 100 × 60 × 40 mm) |
| Materials (BOM) | `report.payload.simulation.materials` |
| Engine | `report.payload.cad.engineLabel`, else `.engine` |
| Plan steps | `report.payload.prototypePlan`, or `report.payload.simulation.actionPlan` when `prototypePlan` has no non-blank entry |
| Date | The date part of `report.payload.generatedAt` |

The shapes are the four CAD primitives the report can name: box, cylinder,
sphere and plate.

## The export modules

All file generation lives in `apps/desktop-main/src/exports/`. These modules
are pure TypeScript with no Electron, Node, filesystem, database or
third-party imports, so the desktop main process and the browser build run the
same code. Their report types are declared in `exports/types.ts` rather than
imported from `db.ts`.

- **`mesh.ts`** builds a triangle mesh for each primitive, in millimetres.
  - Axes: x = width, y = depth, z = height.
  - Normals point outward.
  - Minimum sizes: a 10 mm radius for cylinders and spheres. A plate is 15%
    of the stated height thick, and at least 6 mm.
- **`stl.ts`** writes the mesh as **ASCII STL** in mm.
- **`gltf.ts`** writes glTF 2.0 in two forms:
  - **`.gltf`**: JSON with the binary buffer embedded as a base64 data URI;
  - **`.glb`**: a single binary file.

  Following the glTF spec, units are metres and Y is up. The model is centred
  on x/z and stands on y = 0. The node and mesh are named after the title.
- **`blueprint.ts`** lays out a dimensioned engineering drawing.
  - **Views:** top, front and right side views in third-angle projection,
    drawn to scale. One standard scale (5:1 … 1:50) is chosen to fit an A3
    landscape sheet.
  - **Dimensions:** mm dimension lines with arrowheads and labels. The sizes
    are not always the glTF/GLB sizes: the blueprint rounds each size to a
    whole millimetre and clamps it to 20–800 mm (see
    [What is validated](#what-is-validated)). The drawing is the same
    primitive as the 3D exports, at those clamped sizes.
  - **Title block:** title, scale, units, date, engine and projection. PDF
    sheets also show "Sheet n of N".
  - **Bill of materials:** a numbered table (No., Item, Qty, Notes,
    Criticality) with one row per entry in `report.payload.simulation.materials`.
    With no materials it has a single row, "<Primitive> body", with the part's
    overall size.

  Long text wraps rather than being cut off. `buildBlueprintSvg` draws a
  single sheet that grows taller when the BOM is long.
- **`pdf.ts`** draws the same layout as a **vector PDF 1.4**, written in plain
  TypeScript: it doesn't use Electron's `printToPDF` and adds no dependencies.
  - **Pages:** fixed A3 landscape. A long BOM continues on further pages under
    a repeated header row.
  - **Text:** the standard Helvetica fonts with WinAnsi encoding. Latin-1
    characters (including Ø and ×), plus the WinAnsi extras such as — and
    curly quotes, print as-is; characters
    outside WinAnsi print as "?". The SVG keeps all characters.
- **`animation.ts`** makes two explainer animations:
  - **Turntable:** the glTF model plus one animation that spins it a full
    360° about the vertical axis. It uses 5 keyframes over 8 s with LINEAR
    interpolation, and the loop is seamless. It is available as `.gltf` and
    `.glb`; the app's animation export saves the `.glb`.
  - **Build-sequence SVG:** an animated SVG drawing, timed with SMIL
    (no JavaScript). After a 0.5 s pause, each step appears in turn, 1.5 s
    apart:
    - one step per BOM material (or the single-part fallback), each showing
      a band of the part with "Step n of N", the item and the quantity;
    - then one step per plan entry;
    - finally the mm dimension lines appear, and the finished drawing holds
      for 2.5 s before the loop restarts.
- **`text-metrics.ts`** measures text without a font engine: Helvetica
  advance widths for ASCII and a few common non-ASCII characters, with other
  characters counted wide so measurements err wide (`textWidthPx`), and
  `wrapToWidth`, which wraps text to a pixel width without losing any
  character. The build-sequence SVG wraps its text with `wrapToWidth`, and
  the PDF uses its ASCII widths to centre middle-anchored text. The blueprint
  SVG and PDF do not wrap with it: they wrap by character count
  (`wrap` in `blueprint.ts`).
- **`bundle.ts`** maps an export kind to its files (name, MIME type, data,
  media kind and label). Both the desktop handlers and the web build use it.

## IPC channels

Each channel takes `{ projectId: string; jobId: string }` and rejects with
"Project and job id are required." when either id is missing. The files are
written to **`<userData>/exports`**, the same folder as the existing STL
export. The handler returns the saved paths:

| Channel | `window.forge` method | Files written | Returns |
|---|---|---|---|
| `cad:export-gltf` | `exportGltf` | `prototype-<job>.gltf`, `prototype-<job>.glb` | `{ gltfPath, glbPath }` |
| `cad:export-blueprint-svg` | `exportBlueprintSvg` | `blueprint-<job>.svg` | `{ svgPath }` |
| `cad:export-blueprint-pdf` | `exportBlueprintPdf` | `blueprint-<job>.pdf` | `{ pdfPath }` |
| `cad:export-animation` | `exportAnimation` | `turntable-<job>.glb`, `build-sequence-<job>.svg` | `{ glbPath, svgPath }` |

Other failures reject with the export named, for example
"glTF export failed: <reason>". In these four exports' file names, `<job>`
is the job id with each run of characters other than letters, digits, `_` and
`-` replaced by one `_`, and leading and trailing `_` dropped. An id that
cleans to nothing becomes `export`. So a job id can't point outside the
folder. Exporting the same job again overwrites its files.

The existing STL export, `cad:export-stl` (`exportPrototypeStl`), writes
`prototype-<jobId>.stl` and `prototype-<jobId>.scad` to the same folder,
using the job id as given (not cleaned). It does **not** use the export
source or `report.payload.cad`. It takes the shape and size from the parsed
idea's text (`inferPrimitive`, `parseDimensions`; sizes found there are
clamped to 20–500 mm, default 100 × 60 × 40 mm). So its STL can differ in
shape and size from the glTF, GLB and blueprint of the same job. The `.scad`
file is AI-generated OpenSCAD (`generateScadWithAI`) when a language model is
configured, with the primitive passed only as a hint; otherwise it is a
single primitive. When OpenSCAD is installed, the `.stl` is OpenSCAD's render
of that `.scad`, so it can be the AI-generated design rather than a
primitive. What happens otherwise depends on the report viewer's
"Force OpenSCAD" toggle (sent as `forceOpenScad`):
- **Off (default):** without OpenSCAD, or when its render fails, it writes
  the primitive ASCII STL from `stl.ts` instead.
- **On:** it never falls back. Without OpenSCAD the export fails with
  "OpenSCAD not available. Install it or disable Force OpenSCAD.", and a
  failed render fails with "OpenSCAD render failed. Check your OpenSCAD
  install." The `.scad` file has already been written by then.

It is not recorded as report media.

A fifth channel, `cad:export-source`, returns the export source described
above. The web build uses it.

The channel names appear in four places that must agree:

- `ipc.ts`, the handlers;
- `preload.cts`, the Electron bridge;
- `global.d.ts`, `window.forge`'s types and the `ForgeCadExportChannels` map;
- `web-shim.ts`, the browser build.

`apps/desktop-main/src/__tests__/export-ipc-contract.test.ts` checks this.

## Report media

Each exported file is also saved as report media for the job that was asked
for (`saveReportMedia`), so it shows up on the report's Media tab:

| File | Kind | Label |
|---|---|---|
| `prototype-<job>.gltf` | `model` | glTF model (.gltf) |
| `prototype-<job>.glb` | `model` | glTF model (.glb) |
| `blueprint-<job>.svg` | `image` | Blueprint (SVG export) |
| `blueprint-<job>.pdf` | `document` | Blueprint (PDF) |
| `turntable-<job>.glb` | `model` | Turntable animation (.glb) |
| `build-sequence-<job>.svg` | `image` | Build sequence animation (SVG diagram) |

- **The `document` kind** was added for the PDF. `report_media.kind` is a plain
  text column with no constraint, so it needed no migration. The kinds are
  not defined in one place: the union `"image" | "video" | "model" |
  "document"` is `ReportMediaKind` in `db.ts` and is written out again in
  `global.d.ts`, `ReportViewer.tsx` and `ProjectDetails.tsx`, while
  `exports/bundle.ts` has its own `ExportMediaKind` (`"model" | "image" |
  "document"`) for the kinds the exports save.
- **Re-exporting:** before saving, `deleteReportMediaForFile` removes the job's
  earlier entry for the same file, so a re-export replaces its entry instead
  of adding a duplicate.
- **3D viewer:** it only opens OBJ and ASCII STL (`media:load-model`). So
  "Open 3D" on the Media tab, and the project page's automatic mesh choice,
  only consider files that `canOpenInMeshViewer`
  (`features/report/media.ts`) accepts. glTF and GLB entries show their path
  instead.
- **Progress screen:** it picks its blueprint, 3D preview, infographic and
  concept images with `pickProgressMedia`
  (`features/analysis/progress-media.ts`), which ignores files in the exports
  folder. An exported blueprint never replaces the one the analysis generated.

## Serving exported files

Report media is shown through two routes:

- **`forge-media://`** in the desktop app (`main.ts`);
- **`/media-abs?path=`** in the web build's server (`apps/web/src/server.ts`).

Both use `apps/desktop-main/src/media-roots.ts`, which serves a file only if
it is an existing regular file inside `<userData>/media` or
`<userData>/exports`. Containment is checked both before and after following
symlinks. Everything else is refused, including:

- paths that climb out with `..`, plain or percent-encoded;
- sibling folders whose names start the same way (e.g. `exports-old`);
- symlinks pointing outside the folders;
- directories, missing files and malformed escapes.

`/media-abs` answers 403 for paths outside both folders and 404 for files that
don't exist.

## Web build: download only

In the browser, `window.forge` comes from `apps/desktop-renderer/src/web-shim.ts`.
There, the four export methods call only `cad:export-source` on the server.
They then build the files in the browser with the same `bundle.ts` code and
download them as blobs. Nothing is written to the server's `userData/exports`,
nothing is recorded as report media, and the PDF doesn't use `printToPDF`.
Each method returns the downloaded file names in place of saved paths.

The STL export is not one of them. In the web build, `exportPrototypeStl`
calls the server's `cad:export-stl`, which writes `prototype-<jobId>.stl` and
`prototype-<jobId>.scad` into the server's `userData/exports` as on the
desktop, and then downloads the `.stl` through `/api/download`.

## Buttons in the report viewer

`apps/desktop-renderer/src/features/report/CadExportButtons.tsx` renders four
buttons:

- Export glTF (.gltf + .glb)
- Export blueprint (SVG)
- Export blueprint (PDF)
- Export animation (turntable + build sequence)

`ReportViewer.tsx` shows them in two places: the **3D generation** panel on
the Overview tab, and the **Media** tab, right after "Export STL". Both use
one handler, `handleCadExport`:

- While an export runs, all four buttons are disabled and the running one
  reads "Exporting...".
- On success, a note shows "<export> saved to: <paths>" and the Media tab's
  list reloads.
- On failure, the note shows "Unable to export <export>: <reason>".

## What is validated

These are the checks the export code itself applies.

**Ids and file names**
- Every `cad:export-*` handler rejects a missing `projectId` or `jobId` with
  "Project and job id are required." before writing anything.
- In the four exports' file names, the job id is cleaned as described under
  [IPC channels](#ipc-channels), so it can't climb out of
  `<userData>/exports`. The STL export uses the raw id.

**Sizes and units** (`exports/mesh.ts`, `exports/blueprint.ts`)
- **Units:** only mm, cm, m and in are accepted, case-insensitive, along with
  spelled-out forms such as "millimetres" or "inches". Any other unit, such
  as `ft`, makes the glTF, GLB, blueprint and animation exports fail with
  `Unsupported dimension unit "ft".` Missing dimensions use the default
  100 × 60 × 40 mm.
- **glTF, GLB and STL meshes:** width, height and depth must be positive
  finite numbers of mm. Otherwise the mesh builder throws, e.g.
  "Mesh depth must be a positive number of mm, got 0." Cylinders and spheres
  get a radius of at least 10 mm, and cylinders a height of at least 10 mm.
  A plate is 15% of the height thick, and at least 6 mm.
- **Blueprint (SVG, PDF) and the build-sequence drawing:** each size is
  rounded to a whole millimetre and clamped to 20–800 mm. So the blueprint
  SVG and PDF exports draw a zero or negative size at 20 mm instead of
  failing.
- **The animation export still fails on a zero or negative size.** It builds
  the turntable GLB first, from the unclamped size, so the mesh check throws
  ("Mesh depth must be a positive number of mm, got 0.") and neither the GLB
  nor the build-sequence SVG is written.

**Bill of materials** (`exports/blueprint.ts`)
- Materials whose item is blank are dropped.
- Only `low`, `medium` and `high` count as a criticality. Anything else is
  shown as "—".
- Text has XML-invalid control characters removed and whitespace runs
  collapsed. SVG text is escaped exactly once. In the PDF, characters outside
  WinAnsi print as "?".

**Serving** (`media-roots.ts`)
- `forge-media://` and `/media-abs` serve only existing regular files inside
  `<userData>/media` or `<userData>/exports`. They refuse traversal, sibling
  folders, symlinks pointing out, directories and missing files (see
  [Serving exported files](#serving-exported-files)).

**Formats read back by tests** (`apps/desktop-main/src/__tests__/`)

Each format test parses the output with its own reader, so a broken file
fails the test:

| Format | Test file | What it reads back |
|---|---|---|
| ASCII STL | `export-stl.test.ts` | Facets, unit normals and winding, extents |
| `.gltf` and `.glb` | `export-gltf.test.ts` | GLB header and chunks, embedded buffer, accessors with min/max, extents in metres |
| Blueprint SVG | `export-blueprint-svg.test.ts` | Well-formed XML, views, dimension labels, title block, BOM rows, escaping |
| Blueprint PDF | `export-blueprint-pdf.test.ts` | Its own PDF parser: xref offsets, page tree and A3 MediaBox, every BOM row once and in order |
| Turntable and build-sequence SVG | `export-animation.test.ts` | Increasing keyframe times, unit quaternions, a channel on a real node, one animation per step, the dimensions revealed last |

## Current limits

- **Primitive stand-in geometry only, except the STL.** The glTF, GLB,
  blueprint (SVG, PDF) and animation exports are always one of four
  primitives — box, cylinder, sphere or plate — sized from the report's
  `CadSummary` (or the idea text). They never contain the real design
  geometry, such as the AI-generated OpenSCAD model or a Trellis mesh. The
  STL export is the exception: its `.scad` can be the AI-generated OpenSCAD
  model, and when OpenSCAD is installed its `.stl` is that model's render.
  Only its fallback (no OpenSCAD, or a failed render, with "Force OpenSCAD"
  off) is a primitive; with "Force OpenSCAD" on, those cases fail instead.
- **The STL can disagree with the other exports**, because it takes its shape
  and size from the idea text instead of `report.payload.cad`.
- **Blueprint sizes are clamped** to 20–800 mm and rounded to whole
  millimetres. A part outside that range is drawn and labelled at the limit,
  while its glTF/GLB keeps the real size.
- **The PDF uses WinAnsi-only text** (standard Helvetica). Characters outside
  WinAnsi, such as CJK text or most symbols, print as "?". The SVG keeps them.
- **No viewer for glTF/GLB in the app.** The 3D viewer opens only OBJ and
  ASCII STL, so glTF and GLB entries on the Media tab show their path instead
  of "Open 3D".
- **The web build's four new exports are download-only.** glTF/GLB,
  blueprint SVG/PDF and animation are built in the browser and downloaded;
  they are not saved on the server or recorded as report media (see
  [Web build: download only](#web-build-download-only)). The web build's STL
  export is different: it calls the server's `cad:export-stl`, which writes
  `prototype-<jobId>.stl` and `.scad` into the server's `userData/exports`,
  and then downloads the `.stl` from there.
- **No video.** See the plan below.

## Tests

In `apps/desktop-main/src/__tests__/`:

| Test file | What it covers |
|---|---|
| `export-stl.test.ts`, `export-gltf.test.ts`, `export-blueprint-svg.test.ts`, `export-blueprint-pdf.test.ts`, `export-animation.test.ts` | The file formats. Each output is read back with the test's own parser |
| `export-bundle.test.ts` | Which files each export kind produces |
| `export-ipc-handlers.test.ts` | Runs the real handlers with Electron and the database mocked |
| `export-ipc-contract.test.ts` | The channel names agree across the four files |
| `media-serving.test.ts` | What the two media routes serve and refuse |
| `progress-media.test.ts` | The progress screen's media choice |
| `export-wiring.test.ts`, `export-buttons.test.ts` | Preload, types, web build and UI wiring, checked from source (the renderer has no DOM test setup) |

## Planned: MP4/WebM video (not implemented)

**Nothing in this section is implemented yet.** No export produces a video
file. No code looks for or calls ffmpeg, and nothing renders in an offscreen
window.

The plan is an optional real video of the design, made in the desktop app's
main process:

1. **Detect ffmpeg.** Run `ffmpeg -version` on the `PATH`, the way the STL
   export checks for OpenSCAD, and note whether the `libx264` (MP4) and
   `libvpx-vp9` (WebM) encoders are available.
2. **Render the turntable frames offscreen.** Open a hidden `BrowserWindow`
   with `show: false` and `webPreferences.offscreen: true` at a fixed size
   (e.g. 1280 × 720). Load a small local viewer page that displays
   `turntable-<job>.glb`. Step its animation clock to fixed times at
   **30 fps**: 240 frames for the 8 s, 360° clip, with frame n at
   t = n / 30 s. Capture each frame from the window, either from the
   offscreen `paint` event or with `webContents.capturePage()`. Stepping the
   clock rather than recording in real time keeps the frame rate exact
   however slow rendering is. The turntable loops seamlessly, so the video
   can loop too.
3. **Encode with ffmpeg.** Pipe the frames, as raw RGBA or PNG, into an
   ffmpeg process reading from stdin at 30 fps, and encode MP4 (H.264,
   `yuv420p`) or WebM (VP9). Write `turntable-<job>.mp4` or `.webm` to
   `<userData>/exports` and record it as `video` report media; the app
   already has that media kind.
4. **Fall back.** If ffmpeg is missing, lacks the encoder, or fails, close
   the offscreen window, write no video, and offer the existing exports
   instead: the glTF turntable animation (`turntable-<job>.glb`) and the
   animated build-sequence SVG. Say why no video was made.

The web build has no `BrowserWindow`, so it would keep offering the GLB and
SVG animations only.
