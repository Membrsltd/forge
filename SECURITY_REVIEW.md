# Forge security review

Branch `lily/team-1804353db-5`. Started 2026-12-16. Status: **recon complete; SR-12 and SR-17 to SR-20 fixed. SR-16 is Open: TCP/HTTP and WebRTC STUN/TURN in headless Chrome are covered, and the remaining UDP leaks (SR-21, SR-22) go in the Electron hardening item.** Findings marked Open are provisional. Each one gets reproduction steps, a fix, and a `security-*.test.ts` in a later item.

## Scope

In scope, from the local checkout only:

| Area | Files |
| --- | --- |
| Electron hardening: main window, PDF window, research browser | `apps/desktop-main/src/main.ts`, `ipc.ts` (`renderPdf`), `research-browser.ts` |
| IPC input validation: 79 channels (78 in `ipc.ts`, 1 in `main.ts`) | `apps/desktop-main/src/ipc.ts`, `main.ts`, `preload.cts` |
| Path traversal and file writes | `forge-app:` / `forge-media:` protocols in `main.ts`; every fs write, copy, rename, delete and chmod in `apps/desktop-main/src` and `apps/web/src` |
| Command execution | `spawnSync("openscad")`, research-browser `spawn`, `nanoBananaImage.ts`, `claude-signin.ts`, `codex.ts`, `labs/gpu-runtime.ts`, `labs/lab-runner.ts`, `shell.openExternal` |
| Secrets and redaction | `apps/desktop-main/src/env.ts`, `db.ts` (`simulation_providers`), `apps/web/src/shims/electron.ts` |
| Auto-update | `apps/desktop-main/src/updates.ts` |
| Web adapter | `apps/web/src/server.ts` |
| Dependencies | `npm audit` compared with the `SECURITY.md` advisories table |

Out of scope: the renderer's React code, except where it is the attacker's
foothold; Python lab scripts; packaging and signing; the `site/` folder.

## Method

- **Threat model.** There are three attackers:
  1. **Compromised renderer.** This is script running in the main window, for
     example XSS from LLM output, research-page text, or an imported idea. It
     can call every `window.forge.*` function with any arguments. The question
     for each case is what it can reach beyond the sandbox: file writes, process
     execution, or secrets.
  2. **Hostile web content in the research browser.** Navigation, popups,
     permissions, downloads.
  3. **Another local process or user** reaching the `apps/web` adapter on
     loopback.
- **Recon.** I found handlers with `grep -nE "ipcMain\.(handle|on|once|handleOnce)\("`
  and process launches with `grep -E "\b(spawn|spawnSync|exec|execFile)\("`. I
  traced `fs.write*`, `copyFileSync`, `openExternal` and `showItemInFolder` call
  sites by hand. I diffed the `preload.cts` invoke channels against the
  registered handlers.
- **Verification (later items).** Each High or Medium finding will be fixed in
  code, with a jest test at `apps/desktop-main/src/__tests__/security-*.test.ts`.
  The test sends the attack payload through the real handler and asserts that it
  is rejected. No existing test will be weakened, skipped or deleted.
- **Gates.** `npm run typecheck`, `npm test` and `npm run build` must pass on
  Node 22. This shell defaults to Node v20.18.2, so the gates are run with
  `PATH=$HOME/.nvm/versions/node/v22.22.2/bin:$PATH`. `npm run typecheck:web` is not one of the
  gates and currently fails on an existing error in `labs/redesign.ts:1090`
  (`LeverResolution.note`), in a file no fix has touched.

## Attack surface

### Windows and web contents

| Surface | Where | webPreferences / controls | Notes |
| --- | --- | --- | --- |
| Main window | main.ts:183 | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, preload `preload.cjs` | Permission requests are all denied. `setWindowOpenHandler` denies and opens http(s) links externally. `will-navigate` is always prevented. `will-attach-webview` is prevented. DevTools only in dev. Loads `forge-app://renderer/index.html` (CSP meta in `index.html`). In dev it loads `VITE_DEV_SERVER_URL`, restricted to loopback http(s), and only when the app is not packaged (main.ts:35, SR-23). |
| PDF window | ipc.ts:819 (`renderPdf`) | `sandbox`, `contextIsolation`, `nodeIntegration: false`, `webSecurity`. No preload. | Hidden. `data:` URL with a strict CSP (`default-src 'none'`). Window-open is denied and navigation is prevented. The HTML is built from report data run through `escapeHtml`. |
| Research browser: window | research-browser.ts:317 | `new BaseWindow({ show: false, … })`. A container with no web contents of its own, so it has no webPreferences. | The menu is removed. Hosts the bar and page views below. Normally shown inactive when the browser is headed. It is brought forward and focused when it needs the person: `askPerson` (research-browser.ts:424, research-browser.ts:425) and `show()` (research-browser.ts:438). |
| Research browser: bar | research-browser.ts:328 | `sandbox`, `contextIsolation`, `nodeIntegration: false` | `data:` page. Main only listens for `#skip-N` fragment changes. `executeJavaScript` is called with `JSON.stringify` values. |
| Research browser: page | research-browser.ts:329 | `partition: "persist:research"`, `sandbox`, `contextIsolation`, `nodeIntegration: false` | Loads arbitrary public web pages. **The whole session goes through the address-guard proxy** (`session.setProxy` with `<-loopback>`, research-browser.ts:269), set before the first load, so images, `fetch()`, WebSockets and workers to private addresses are refused, and DNS rebinding is caught at the proxy. WebRTC may use only proxied UDP, which means none (`setWebRTCIPHandlingPolicy("disable_non_proxied_udp")`, research-browser.ts:348), and remote `.local` candidates are not resolved (research-browser.ts:233). Before SR-22 was fixed, STUN/TURN went over UDP straight to loopback and the LAN. Window-open is denied, permissions are denied, downloads are cancelled. `will-navigate`, `will-redirect` and `will-frame-navigate` are all limited to `isPublicWebAddress`. In iframes, `about:`, `blob:` and `data:` are allowed because they fetch nothing over the network. `loadURL` does not fire `will-navigate`, so URLs are checked before loading instead: `browserReadPage` refuses non-public addresses (research-browser.ts:867), and the search-engine and `show()` URLs are app-built. Before SR-16 was fixed, server-side redirects and iframes reached private addresses. The check also refuses `*.localhost`, trailing-dot names, `*.home.arpa` and `100.64.0.0/10` (SR-16). The navigation checks are by name, so on their own they would not catch a public name that resolves to a private address; the proxy does. |
| Research browser: headless Chrome, used by the web adapter when Electron is absent | `research-browser.ts:552` | `spawn(executable, ["--headless=new", "--remote-debugging-pipe", "--user-data-dir=<userData>/research-browser", ...])` | The executable comes from `findInstalledBrowser()`. That function takes `env.FORGE_BROWSER` first, then checks known names (`google-chrome`, `chromium`, …) in every `PATH` directory on Linux, or fixed install paths on macOS and Windows. Anyone who controls the environment or `PATH` chooses the binary. CDP runs over a pipe, not a TCP port. **Every request goes through a filtering proxy** in the main process (`startAddressGuardProxy`, research-browser.ts:131), started with `--proxy-server=http://127.0.0.1:<port>` and `--proxy-bypass-list=<-loopback>` (research-browser.ts:565), so loopback is not exempt. WebRTC may send STUN/TURN only through the proxy (`--webrtc-ip-handling-policy=disable_non_proxied_udp`, research-browser.ts:572). Remote ICE candidates named `<uuid>.local` are not resolved over mDNS (`--disable-features=WebRtcHideLocalIpsWithMdns`, research-browser.ts:578, SR-21). The proxy refuses non-public names, resolves the rest itself, refuses a name with any private IPv4 address, and connects to the address it checked (`publicAddressFor`, research-browser.ts:107). `Fetch` interception on the page and each auto-attached frame stays as a second layer (SR-16). |

### Electron hardening audit

Each window checked against the usual Electron hardening list. The cells name
the setting and where it is set; `security-electron.test.ts` asserts each of
them against fakes, and the two live tests run the research browser for real.

| Check | Main window | PDF window | Research browser page (and bar) |
| --- | --- | --- | --- |
| sandbox | `sandbox: true` (main.ts:203) | `sandbox: true` (ipc.ts:822) | `sandbox: true` (research-browser.ts:331; bar research-browser.ts:328) |
| contextIsolation | `contextIsolation: true` (main.ts:201) | `contextIsolation: true` (ipc.ts:823) | `contextIsolation: true` (research-browser.ts:331) |
| nodeIntegration | `nodeIntegration: false` (main.ts:202) | `nodeIntegration: false` (ipc.ts:824) | `nodeIntegration: false` (research-browser.ts:331) |
| webSecurity | `webSecurity: true` (main.ts:204), and `allowRunningInsecureContent: false` | `webSecurity: true` (ipc.ts:825) | not set, so Electron's default (on) |
| Navigation | `will-navigate` always prevented, http(s) handed to the system browser (main.ts:223); `<webview>` refused (main.ts:227) | `will-navigate` prevented (ipc.ts:829); loads one `data:` page | `will-navigate` (research-browser.ts:356), `will-redirect` (research-browser.ts:364) and `will-frame-navigate` (research-browser.ts:367) limited to public addresses (SR-16) |
| Window-open | denied; http(s) opened externally (main.ts:219) | denied (ipc.ts:828) | denied (research-browser.ts:349; bar research-browser.ts:336) |
| Permissions | every request refused (main.ts:212), every check answered no (main.ts:218, SR-18) | uses the default session, so the main window's two handlers apply (main.ts:212, main.ts:218) | requests refused (research-browser.ts:350), checks answered no (research-browser.ts:354), downloads cancelled (research-browser.ts:355) |
| CSP | `index.html:7`: `script-src 'self'`, `object-src 'none'`, `frame-src 'none'`; `connect-src` allows any loopback port (SR-24) | `default-src 'none'` with no `script-src`, so no script runs (ipc.ts:815, injected as a meta tag in each report) | none of its own: third-party pages bring their own; isolation comes from the sandbox, the separate `persist:research` profile and the proxy |
| DevTools | only when not packaged and `VITE_DEV_SERVER_URL` is set (main.ts:35, main.ts:308; SR-23); the menu adds the toggle only then | none: never opened, no menu | none: never opened; the window's menu is removed |
| WebRTC / UDP | no policy set (SR-26); camera and microphone requests are refused (main.ts:212) | not set; no script can run, see CSP | only proxied UDP, so none (research-browser.ts:348); remote `.local` candidates not resolved (research-browser.ts:233) (SR-21, SR-22) |

Positive controls outside the windows: the Electron fuses in
`electron-builder.yml` turn off `runAsNode`, `NODE_OPTIONS` and the
`--inspect` arguments, and turn on cookie encryption, ASAR integrity
validation and loading the app only from the ASAR, with no extra `file:`
privileges.

### Custom protocols

| Scheme | Where | Root | Containment |
| --- | --- | --- | --- |
| `forge-app:` (privileged at main.ts:87: standard, secure, fetch) | `main.ts:396` | `<appPath>/apps/desktop-renderer/dist` | `decodeURIComponent(pathname)` → `path.resolve` → `isPathWithin` + `isFile`. No realpath. The root is inside the read-only app bundle. |
| `forge-media:` | `main.ts:418` | `<userData>/media` | Strips the `forge-media://` prefix, decodes, resolves, then checks `isPathWithin` both lexically and on the realpath. |

### Preload bridge (`window.forge`)

`preload.cts` exposes 78 invoke wrappers. It also exposes `ping`, `platform`,
and 4 listeners: `shell:command`, `shell:focus`, `analysis:status` and
`gpu:progress`. The main process pushes 4 channels: `analysis:status`,
`gpu:progress`, `shell:command` and `shell:focus`. Every function passes its
arguments through unchanged, so all validation must happen in main. The
renderer's TypeScript types are not a boundary. One handler, `idea:parse-freetext`,
is registered but not exposed in preload. It is still reachable through the web
adapter's generic `/api/ipc/:name`.

### IPC channels (79)

Columns: **Args** are the renderer-controlled inputs. **Effect** is what main
does with them. **Risk** is the initial triage: `FS-W` file write, `FS-R` file
read, `EXEC` process, `NET` outbound request, `SECRET` credential touch, `DB`
SQLite only (parameterised). Line numbers are for `ipc.ts` unless noted.
`SECRET` is generated from source, not judged by hand: a row has it when the
handler, or any function it reaches through calls in its own file or through
imports, names a `SECRET_FIELDS` key (env.ts), redacts or merges keys
(`SECRET_FIELDS`, `SECRET_PLACEHOLDER`), or decrypts or encrypts a simulation
provider key (`revealLocalSecret`, `protectLocalSecret`). `loadConfig` and
`saveConfig` are not followed, because every setting read goes through them.
So an LLM call is `SECRET` (it sends an LLM key), and so is any handler that
reaches one. Where each key goes is listed under Secrets below.

| # | Channel | Line | Args | Effect | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | `shell:set-theme` | main.ts:384  | `theme: unknown` | Allow-listed to light/dark/system; writes the shell state file | FS-W (fixed name) |
| 2 | `project:list` | 1555  | none | List projects | DB |
| 3 | `project:create` | 1559  | `name` | Insert | DB |
| 4 | `project:delete` | 1563  | `projectId` | Delete | DB |
| 5 | `project:rename` | 1570  | `projectId, name` | Update | DB |
| 6 | `run:record` | 1577  | `projectId, status` | Insert | DB |
| 7 | `draft:get` | 1584  | `projectId` | Read | DB |
| 8 | `draft:save` | 1591  | `projectId, draft` | Upsert | DB |
| 9 | `idea:parse-freetext` | 1598  | `freetext` | LLM call (not in preload) | NET, SECRET |
| 10 | `parsed:get` | 1663  | `projectId` | Read | DB |
| 11 | `parsed:save` | 1670  | `projectId, parsed` | Upsert | DB |
| 12 | `settings:get` | 1677  | `projectId` | Read | DB |
| 13 | `settings:accept-disclaimer` | 1684  | `projectId` | Update | DB |
| 14 | `research:test` | 1951  | `query` | Web research run | NET, SECRET |
| 15 | `research:open` | 1973  | none | Shows the research browser | none |
| 16 | `research:browser` | 1976  | none | Browser kind | none |
| 17 | `labs:probe` | 1978  | none | Probes lab runtimes by running Python chosen by `guessPython(config.pythonPath)`. `pythonPath` is renderer-settable (SR-01). | EXEC (renderer-chosen `pythonPath`) |
| 18 | `gpu:detect` | 1989  | none | Runs `gpu_detect.py` with `config.pythonPath`, used as given (SR-01) | EXEC (renderer-chosen `pythonPath`) |
| 19 | `gpu:install` | 2003  | `options.packs[]` | Probes with `config.pythonPath` (`probePythonPath`, SR-01), then downloads `uv` and installs the packs | EXEC (renderer-chosen `pythonPath`), NET |
| 20 | `gpu:cancel` | 2036  | none | Abort | none |
| 21 | `gpu:weights-status` | 2041  | none | `boltz2WeightsStatus` → `runOneShot` starts Python: the managed runtime if installed, else `guessPython()` (the `FORGE_PYTHON` env var, guessed install paths, or `python3` from `PATH`) | EXEC, FS-R |
| 22 | `gpu:download-weights` | 2051  | none | `boltz2DownloadWeights` → `runOneShot`, same Python choice as #21 (managed runtime, else `FORGE_PYTHON` / install paths / `PATH`). It downloads about 8 GB of weights. | EXEC, NET, FS-W |
| 23 | `gpu:remove` | 2079  | none | Deletes the managed runtime | FS-W (rm) |
| 24 | `app:check-update` | 2086  | none | GitHub releases GET | NET |
| 25 | `config:get` | 2090  | none | Returns config with `redactConfigSecrets` | SECRET |
| 26 | `config:save` | 2096  | `config: AppConfig` | `normalizeConfig(mergeConfigSecrets)` → `saveConfig`. Includes the executable paths **`nanoBananaBin`** and **`pythonPath`** (kept as given, ipc.ts:1869), plus base URLs | SECRET, EXEC (indirect) |
| 27 | `codex:status` | 2131  | none | `getStatus()` starts the codex program (`--version`, then `app-server`). That program is the `CODEX_BIN` env var, else `codex` from `PATH`. | EXEC |
| 28 | `setup:detect` | 2134  | none | `detectConnections`: codex `getStatus()` (runs `CODEX_BIN` or `codex` from `PATH`), `which`/`where meridian` and `which`/`where claude` (both through `getClaudeSigninStatus`, claude-signin.ts:59, claude-signin.ts:60), and GETs to the local Ollama (127.0.0.1:11434) and LM Studio (:1234) ports. It also reads API-key env vars. | EXEC, NET |
| 29 | `claude:status` | 2142  | none | `getClaudeSigninStatus`: `spawnSync(which/where, ["meridian"])` and `spawnSync(which/where, ["claude"])` (claude-signin.ts:32, called at claude-signin.ts:59 and claude-signin.ts:60), checks whether `~/.claude/.credentials.json` exists, and GETs the local gateway's `/health` | EXEC, NET |
| 30 | `setup:connect` | 2147  | `{candidate, test, save}` | `testCandidate` sends one live LLM request. For kind `local`, the address is the renderer-supplied `candidate.baseUrl` (setup.ts:156, http(s) only). For kind `claude-signin`, `ensureClaudeGateway()` may spawn `meridian` (local addresses only). If `save` is set, it stores the provider, key and address. | NET, EXEC, SECRET |
| 31 | `codex:login` | 2186  | none | `shell.openExternal(login.authUrl)`. Before that, the URL is checked by `validateAuthUrl` (codex.ts:200; called at codex.ts:288), which requires `https:` and a chatgpt.com/openai.com host. Starts the codex program. | EXEC (openExternal, codex) |
| 32 | `codex:logout` | 2198  | none | `logout()` → `request()` → `ensureStarted()` (codex.ts:497) spawns the codex program (`CODEX_BIN` or `codex` from `PATH`), then `getStatus()` | EXEC |
| 33 | `simulation-providers:list` | 2205  | none | `redactSimulationProvider` | SECRET |
| 34 | `simulation-providers:save` | 2210  | `{id,name,baseUrl,apiKey}` | `normalizeHttpUrl`, key `protectLocalSecret` | SECRET, DB |
| 35 | `simulation-providers:delete` | 2232  | `{id}` | Delete | DB |
| 36 | `simulation:check-external` | 2242  | `{providerId}` | GET `<baseUrl>/health` to the stored provider (or the saved simulation address) with a key chosen by `simulationKeyFor` (ipc.ts:1921): the provider's own key, or the saved `simulationApiKey` only when the provider is the saved simulation address. Before SR-17 a provider with no key got the saved key, whatever its address. | NET, SECRET |
| 37 | `dialog:pick-export-destination` | 2268  | `{format}` | Native dialog; returns the chosen path to the renderer | none (but see #77, `report:export-bundle`, which writes to the destination this returns) |
| 38 | `report:list-bundles` | 2293  | `projectId` | Read | DB |
| 39 | `openai:list-models` | 2300  | none | GET api.openai.com with the key | NET, SECRET |
| 40 | `local:list-models` | 2351  | `rawBaseUrl` | Main-process GET to any http(s) URL | NET (SSRF) |
| 41 | `system:get-openscad` | 2386  | none | `spawnSync("openscad", ["--version"])` | EXEC (PATH lookup) |
| 42 | `system:get-gpu-info` | 2390  | none | `app.getGPUInfo` | none |
| 43 | `analysis:latest` | 2396  | `projectId` | Read | DB |
| 44 | `analysis:list` | 2403  | `projectId` | Read | DB |
| 45 | `analysis:get` | 2410  | `jobId` | Read | DB |
| 46 | `analysis:cancel` | 2417  | `jobId` | Abort, and appends a "cancellation requested" entry to the job log (`appendJobLog`) | DB |
| 47 | `evidence:list` | 2444  | `projectId` | Read | DB |
| 48 | `report:latest` | 2451  | `projectId` | Read | DB |
| 49 | `report:by-job` | 2458  | `jobId` | Read | DB |
| 50 | `media:list` | 2465  | `jobId` | Read | DB |
| 51 | `media:list-by-project` | 2472  | `projectId` | Read | DB |
| 52 | `media:load-model` | 2480  | `{filePath}` | Reads a `.obj`/`.stl` if `resolved.startsWith(userData)` | FS-R |
| 53 | `media:generate-image` | 2511  | `{projectId,jobId,prompt,label}` | Writes `media/concept-${jobId}-…`; may spawn `nanoBananaBin`; with the `local-sd-webui` provider, sends the prompt to the renderer-settable `imageBaseUrl` (ipc.ts:1510) | FS-W, EXEC, NET, SECRET |
| 54 | `media:save-video` | 2532  | `{projectId,jobId,label,mime,data}` | Writes renderer bytes to `media/simulation-${jobId}-….webm`, no size cap | FS-W |
| 55 | `simulation:generate-infographic` | 2571  | `{projectId,jobId,label}` | Writes `media/simulation-infographic-${jobId}-….svg` | FS-W |
| 56 | `simulation:export-bom` | 2583  | `{projectId,jobId,format}` | Writes `exports/bom-${jobId}-….csv/json` | FS-W |
| 57 | `simulation:generate-build-plan` | 2628  | `{projectId,jobId}` | LLM build plan | NET, DB, SECRET |
| 58 | `cad:generate-blueprint` | 3567  | `{projectId,jobId,label}` | LLM blueprint spec (`generateBlueprintSpecWithAI`), then writes `media/blueprint-${jobId}-….svg` | FS-W, NET, SECRET |
| 59 | `cad:export-stl` | 3838  | `{projectId,jobId,forceOpenScad}` | LLM SCAD (`generateScadWithAI`), then writes `exports/prototype-${jobId}.scad/.stl` and runs `spawnSync("openscad", ["-o", stl, scad])` | FS-W, EXEC, NET, SECRET |
| 60 | `cad:generate-preview` | 3899  | `{projectId,jobId,label}` | LLM SCAD (`generateScadWithAI`), writes `exports/preview-${jobId}.scad`, then OpenSCAD renders it to media (`spawnSync` at 3648) | FS-W, EXEC, NET, SECRET |
| 61 | `cad:check-trellis` | 3914  | none | GET to the trellis URL, with `trellisApiKey` as a Bearer token (ipc.ts:3927) | NET, SECRET |
| 62 | `cad:check-trellis-auth` | 3967  | none | POST to `${trellisBaseUrl}/auth-check` with `{hfToken: trellisHfToken}` in the JSON body (ipc.ts:3983), and `Authorization: Bearer <trellisApiKey>` when one is saved (ipc.ts:3981). The address is renderer-settable (SR-15). | NET, SECRET |
| 63 | `cad:generate-trellis` | 4015  | `{projectId,jobId,mediaId,label}` | POSTs to the trellis URL with `trellisHfToken` in the body (ipc.ts:3720) and `trellisApiKey` as a Bearer token (ipc.ts:3730), then writes the mesh and preview (base64 from the server). The token follows a changed `trellisBaseUrl` (SR-15) | FS-W, NET, SECRET |
| 64 | `analysis:export-pdf` | 4034  | `jobId` | Writes `Documents/Forge/<sanitised title>….pdf` | FS-W |
| 65 | `shell:show-export` | 4071  | `filePath` | `showItemInFolder`, limited to `Documents/Forge` and `userData/exports`, compared by real path so a link inside them that points elsewhere is refused (SR-19) | FS (reveal) |
| 66 | `report:export-exec-pdf` | 4099  | `jobId` | Writes `exports/executive/executive-${jobId}.pdf` (after the job lookup) | FS-W |
| 67 | `report:export-exec-reel` | 4111  | `jobId` | Writes a zip (report lookup first; uses `report.projectId`) | FS-W |
| 68 | `roadmap:generate-sop` | 4153  | `{projectId,jobId,label,summary,deliverable}` | LLM SOP | NET, DB, SECRET |
| 69 | `report:generate-assumption-map` | 4257  | `{projectId,jobId}` | LLM | NET, DB, SECRET |
| 70 | `experiments:list` | 4337  | `{projectId,jobId}` | Read | DB |
| 71 | `experiments:save` | 4348  | experiment fields | Upsert | DB |
| 72 | `decisions:list` | 4387  | `{projectId,jobId}` | Read | DB |
| 73 | `decisions:add` | 4398  | decision fields | Insert | DB |
| 74 | `report:export-pitch-pack` | 4424  | `jobId` | Writes `exports/pitch-pack/pitch-pack-${jobId}.pdf` | FS-W |
| 75 | `report:export-compliance-pack` | 4437  | `{projectId,jobId}` | Writes a zip (report lookup first) | FS-W |
| 76 | `report:export-rfq-pack` | 4449  | `{projectId,jobId,costOverrides}` | Writes a zip | FS-W |
| 77 | `report:export-bundle` | 4464  | `{projectId,jobId,format,destination,includePdf}` | Writes a zip or folder to the **renderer-supplied `destination`**; `projectId` goes into the file name | FS-W |
| 78 | `analysis:start` | 4491  | `projectId \| {projectId,forceReparse}` | Runs the pipeline (LLM, research browser, labs, optional auto-export) | NET, EXEC, FS-W, SECRET |
| 79 | `simulation:run` | 4616  | `{projectId}` | Runs the simulation (LLM or external engine; an external provider gets its key from `simulationKeyFor`, ipc.ts:4671, SR-17), then `generateBlueprintMedia` (4758), `generateCadPreviewMedia` (4785, OpenSCAD), `generateSimulationInfographicMedia` (4818) and `exportPrototypeStlInternal` (4848, OpenSCAD, .scad/.stl writes) | NET, EXEC, FS-W, DB, SECRET |

Since SR-12 was fixed, `main.ts` wraps `ipcMain.handle` before any handler is registered. Every channel, `main.ts`'s own and all of `ipc.ts`'s, answers only the top-level frame serving `forge-app://renderer` (or the loopback dev server in development). The web adapter does not use `main.ts` and keeps its own session and CSRF checks.

### Process execution and external launches

Every child process below inherits the main process's environment. The
renderer can change part of it: when the renderer-settable `forceIpv4` is on,
`config:get` and `config:save` append `--dns-result-order=ipv4first` to
`NODE_OPTIONS` (ipc.ts:1693) on every call, and each later child inherits it.

| Call site | Command | Who controls it |
| --- | --- | --- |
| ipc.ts:673, ipc.ts:3648, ipc.ts:3880 | `spawnSync("openscad", …)`: version probe, preview render, STL export | The name is fixed and found on `PATH`, with no shell. The arguments are app paths that include `jobId`. The SCAD source can be LLM-generated (`generateScadWithAI`). |
| research-browser.ts:552 | `spawn(<installed Chrome>, fixed flags)` | `findInstalledBrowser()`: `FORGE_BROWSER` first; then known names in every `PATH` directory on Linux; fixed install paths on macOS, and under `PROGRAMFILES`, `PROGRAMFILES(X86)` and `LOCALAPPDATA` on Windows |
| integrations/nanoBananaImage.ts:26 | `spawn(bin, [prompt, …, "-s", size, "-m", model, "--api-key", key])` | `bin` is `config.nanoBananaBin`, else the `NANO_BANANA_BIN` env var, else `nano-banana` from `PATH` (nanoBananaImage.ts:17, nanoBananaImage.ts:77). **`nanoBananaBin` can be set by the renderer through `config:save`**, and `prompt` through `media:generate-image` (SR-01). The renderer-settable `nanoBananaModel` (any string, `normalizeText`) is passed as the `-m` argument, and `nanoBananaSize` (allow-listed 512/1K/2K/4K) as `-s` (ipc.ts:1492, ipc.ts:1493). `geminiApiKey` goes on the command line as `--api-key` (SR-09). |
| integrations/claude-signin.ts:32 | `spawnSync(which/where, [command])` | Fixed finder; `command` is an app constant |
| integrations/claude-signin.ts:87 | `spawn("meridian", [])` | `meridian` from `PATH`. It runs with `shell: true` on Windows (claude-signin.ts:90). `MERIDIAN_PORT` is the port of the renderer-settable `meridianBaseUrl`; only http on a port from 1024 to 65535 is accepted, and the gateway is started on the port it is polled on (claude-signin.ts:83, SR-20). |
| integrations/codex.ts:123, integrations/codex.ts:133 | `spawn(executable, ["app-server", …])`, `execFile(executable, …)` | `executable` is the `CODEX_BIN` env var, else `codex` from `PATH` (codex.ts:232; the only constructor call passes no options). Both run with `shell: true` on Windows (codex.ts:126, codex.ts:136). |
| labs/lab-runner.ts:251 | `spawn(python, [runner])` | `guessPython()` (lab-runner.ts:182): **`config.pythonPath` (renderer-settable, SR-01)** if it exists; else the `FORGE_PYTHON` env var; else conda/Homebrew/system paths under `HOME` (or `USERPROFILE`/`LOCALAPPDATA` guesses on Windows); else `python3` (`python` on Windows) from `PATH`. The managed runtime's Python also runs: `probeLabs` runs it as well when one is installed (lab-runner.ts:382, lab-runner.ts:384), and `runOneShot` prefers it when a lab sets `preferManagedRuntime` and no `pythonPath` is set. The runner script directory can be overridden by the `FORGE_LAB_ROOT` env var. Reached from `labs:probe` (`probeLabs`, with `pythonPath`), and from `gpu:weights-status` and `gpu:download-weights` (`runOneShot`; managed runtime first, no `pythonPath`). Also reached from the analysis labs, which pass `config.pythonPath` at analysis-agents.ts:2180 (realworld labs) and analysis-agents.ts:2192 (`exploreCandidates`). |
| labs/gpu-runtime.ts:169 | the `exec` wrapper: `spawn(command, args)`, no shell | Used by the rows below |
| labs/gpu-runtime.ts:211 | `exec(python, [gpu_detect.py])` | `python` is **`config.pythonPath` used as given, with no existence check** (renderer-settable, SR-01), else `python3`/`python` from `PATH`. Reached from `gpu:detect` and from `gpu:install` (`probePythonPath`). |
| labs/gpu-runtime.ts:298, labs/gpu-runtime.ts:300, labs/gpu-runtime.ts:305 | `powershell Expand-Archive` (the archive and destination paths are interpolated into the command string) or `tar -xzf`, then `chmod 0755` on the extracted `uv` binary | `powershell` (Windows) and `tar` (elsewhere) are looked up on `PATH`, so whoever controls `PATH` chooses them. The `uv` archive is downloaded with `redirect: "follow"` and has no hash check before it is extracted and made executable |
| labs/gpu-runtime.ts:345, labs/gpu-runtime.ts:357, labs/gpu-runtime.ts:387, labs/gpu-runtime.ts:411, labs/gpu-runtime.ts:448 | `uv python install`, `uv venv`, `uv pip install` (torch and packs) | The `uv` binary downloaded above. Each pack maps to one of two fixed specs. The `extra_packages` installed at gpu-runtime.ts:411 come from the JSON printed by `gpu_detect.py`. That script runs under the renderer-chosen `pythonPath` (gpu-runtime.ts:331), so that program also chooses what gets pip-installed. The same JSON also supplies `torch_index_url` (gpu-runtime.ts:361), passed as `--index-url`, and `uv_torch_backend` (gpu-runtime.ts:374), passed as `--torch-backend`, to the `uv pip install` calls at gpu-runtime.ts:387, gpu-runtime.ts:411 and gpu-runtime.ts:448. So that program also chooses the package index the install trusts. |
| labs/gpu-runtime.ts:498 | `exec(python, ["-c", <torch matmul check>])` | The managed venv's python, created by the steps above |
| main.ts:113 | `shell.openExternal` | Only http(s), from window-open, navigation and the menu |
| ipc.ts:2190 | `shell.openExternal(login.authUrl)` | The URL comes from the codex subprocess. It is checked first by `validateAuthUrl` (codex.ts:200, called at codex.ts:288): `https:` only, and the host must be chatgpt.com/openai.com or a subdomain (SR-08, positive control). |
| ipc.ts:4095 | `shell.showItemInFolder` | Limited to export roots |

### File writes and copies

Every non-test call that writes, copies, renames, deletes or changes permissions
in `apps/desktop-main/src` and `apps/web/src`. `mkdirSync` is left out. Paths are
built with `path.join(<root>, \`…${jobId}…\`)`, and `path.join` normalises `..`,
so it does **not** keep a renderer-supplied ID inside the root.

**`ipc.ts`.** These are the sites a renderer can reach through IPC.

| Site | Root | Name pattern | Lookup gate before the write |
| --- | --- | --- | --- |
| ipc.ts:1253 | `exports/…` | compliance-pack zip | Report by `jobId` |
| ipc.ts:1322 | `exports/…` | RFQ-pack zip | Report by `jobId` |
| ipc.ts:1396, ipc.ts:1398, ipc.ts:1401, ipc.ts:1414 (copy), ipc.ts:1451 | **renderer `destination`** or `exports/bundles` | `report.json`, `roadmap-sops.json`, `report.pdf`, `media/*` copies; zip `bundle-${projectId}-…` | Report by `jobId` (`projectId` unchecked) |
| ipc.ts:1483, ipc.ts:1499, ipc.ts:1519, ipc.ts:1538 | `media/` | `concept-${jobId}-…` | **None** (falls back to the latest report by project) |
| ipc.ts:2557 | `media/` | `simulation-${jobId}-….webm` with renderer bytes | **None** |
| ipc.ts:2605, ipc.ts:2621 | `exports/` | `bom-${jobId}-….json/.csv` | Falls back to the latest report by project |
| ipc.ts:3609 | `media/` | `blueprint-${jobId}-….svg` | **None** |
| ipc.ts:3642 | `exports/` | `preview-${jobId}.scad` (`cad:generate-preview`; OpenSCAD then renders `media/preview-${jobId}-….png`) | **None** |
| ipc.ts:3764 | `exports/trellis/` | `trellis-${jobId}-….<ext>` mesh (`cad:generate-trellis`, base64 from the server) | **None** |
| ipc.ts:3784 | `media/` | `trellis-${jobId}-….<ext>` preview | **None** |
| ipc.ts:3826 | `media/` | `simulation-infographic-${jobId}-….svg` | Falls back to the latest report by project, like BOM. It throws only when there is no simulation data (ipc.ts:3809). |
| ipc.ts:3873, ipc.ts:3894 | `exports/` | `prototype-${jobId}.scad` / `.stl` (`cad:export-stl`) | **None** |
| ipc.ts:4060 | `Documents/Forge` | Sanitised title | Job lookup |
| ipc.ts:4107 | `exports/executive` | `executive-${jobId}.pdf` | The PDF builder throws on an unknown job |
| ipc.ts:4148 | `exports/executive-reel` | Uses `report.projectId` | Report lookup |
| ipc.ts:4432 | `exports/pitch-pack` | `pitch-pack-${jobId}.pdf` | The PDF builder throws on an unknown job |

**Other modules.** No renderer-chosen path reaches any of these.

| Site | What | Path |
| --- | --- | --- |
| env.ts:166, env.ts:167, env.ts:168 | Write the config to a temp file (0600), rename it over `config.json`, chmod 0600 | `<userData>/config.json` |
| env.ts:211 | chmod 0600 on load | `<userData>/config.json` |
| shell.ts:58 | Window and theme state | `<userData>/<STATE_FILE>` |
| db.ts:1247 | `new Database(dbPath)` creates or opens the SQLite file | `<userData>/forge.db` |
| db.ts:1256 | chmod 0600 on the db, `-wal` and `-shm` | `<userData>/forge.db*` |
| userdata-migration.ts:87 | `cpSync` from the pre-rename user-data directory | userData |
| userdata-migration.ts:170, userdata-migration.ts:171 | `rmSync` a stale target, then `renameSync` the legacy database into place | userData |
| labs/gpu-runtime.ts:291 | `createWriteStream` for the downloaded `uv` archive (`redirect: "follow"`) | managed runtime directory |
| labs/gpu-runtime.ts:298, labs/gpu-runtime.ts:300 | Extract the archive (PowerShell `Expand-Archive` with paths interpolated into the command string, or `tar -xzf`) | runtime `bin/` |
| labs/gpu-runtime.ts:302 | `rm` the archive | runtime directory |
| labs/gpu-runtime.ts:305 | `chmod 0755` on the extracted `uv` binary (not on Windows) | runtime `bin/uv` |
| labs/gpu-runtime.ts:568 | `writeFile` the runtime state JSON | `<userData>/…` state file |
| labs/gpu-runtime.ts:576 | `rm -r` the whole managed runtime (`gpu:remove`) | runtime directory |
| integrations/codex.ts:320, integrations/codex.ts:414 | `mkdtemp` `forge-codex-*`, then `rm -r` it | OS temp |
| integrations/nanoBananaImage.ts:78, integrations/nanoBananaImage.ts:121 | `mkdtemp` `forge-nb-*`, then `rm -r` it | OS temp |

### Secrets

| Store | Protection | Exposure to the renderer |
| --- | --- | --- |
| `config.json` (`SECRET_FIELDS`: anthropic, openai, omniroute, search, gemini, patent, simulation, trellis key and HF token) | `safeStorage` (values prefixed `safe:v1:`, env.ts:84) when available; file mode 0600, directory 0700 | `config:get` and `config:save` return `SECRET_PLACEHOLDER`. The placeholder round-trips through `mergeConfigSecrets`. When an address changes and no new key comes with it, only these keys are dropped (`staleKeyForChangedAddress`, ipc.ts:2121): `patentApiKey`, `simulationApiKey` and `trellisApiKey`. `omnirouteApiKey` is always dropped when its address changes. **`trellisHfToken` is not paired.** It follows any new `trellisBaseUrl` (SR-15). |
| `simulation_providers.api_key` (SQLite) | `protectLocalSecret` (same `safe:v1:` format) | `redactSimulationProvider`. A provider with no key of its own is sent the saved `simulationApiKey` only when it is the saved simulation address (`simulationKeyFor`, ipc.ts:1921, SR-17). |
| Web adapter | `safeStorage` shim: `isEncryptionAvailable() → false`, so **keys are stored in plaintext** | `/api/download?path=<userData>/config.json` is served to any authenticated session |
| Process arguments | The Gemini key is passed as `--api-key <key>` on the nano-banana command line | Visible in the process list to other local users |

**Where each stored key is sent.** Every line in source that puts a key on the
wire or on a command line, found by scanning and checked by the probe. "Fixed
address" means the destination is not a setting.

- `anthropicApiKey`: `x-api-key` header to `https://api.anthropic.com/v1`, fixed address (anthropic.ts:77 for calls, anthropic.ts:158 for the connection test). Used by analysis, the second-AI reviewer (llm.ts:120) and `simulation:run` (ipc.ts:4661).
- `openaiApiKey`: `Authorization: Bearer` to `https://api.openai.com/v1`, fixed address (openai.ts:236 for calls, openai.ts:514 for the connection test). Also `openai:list-models` to `https://api.openai.com/v1/models` (ipc.ts:2310), image generation through the same client (ipc.ts:1526), and `simulation:run` (ipc.ts:4663).
- `omnirouteApiKey`: `Authorization: Bearer` through the OpenAI client (openai.ts:236) to the renderer-settable `omnirouteBaseUrl`, default `http://127.0.0.1:20128/v1` (llm.ts:77). It is dropped whenever that address changes.
- `searchApiKey`: `Authorization: Bearer` to `https://api.tavily.com/search`, fixed address (research.ts:136).
- `geminiApiKey`: `--api-key <key>` on the command line of the nano-banana program (nanoBananaImage.ts:93, passed from ipc.ts:1491). That program is the renderer-settable `nanoBananaBin` (SR-01), so whoever chooses it receives the key, and the key is visible in the process list (SR-09).
- `patentApiKey`: `Authorization: Bearer` to `patentBaseUrl` (patentSearch.ts:94, passed from analysis-agents.ts:1369). Dropped when the address changes without a new key.
- `simulationApiKey`: `Authorization: Bearer` (simulationExternal.ts:144, simulationExternal.ts:203) and `?apiKey=<key>` in the WebSocket URL (simulationExternal.ts:66), to the saved `simulationBaseUrl` (simulation-manager.ts:1474), or to a provider's address only when it is that same server (`simulationKeyFor`, ipc.ts:1929, SR-17). In the query string it can end up in server and proxy logs. Dropped when the address changes without a new key.
- `trellisApiKey`: `Authorization: Bearer` to `trellisBaseUrl` from `cad:generate-trellis` (ipc.ts:3730), `cad:check-trellis` (ipc.ts:3927) and `cad:check-trellis-auth` (ipc.ts:3981). Dropped when the address changes without a new key.
- `trellisHfToken`: `hfToken` in the JSON body to `trellisBaseUrl` from `cad:generate-trellis` (ipc.ts:3720) and `cad:check-trellis-auth` (ipc.ts:3983). **Not dropped** when the address changes (SR-15).
- Simulation provider keys (`simulation_providers.api_key`): the same three places as `simulationApiKey` (simulationExternal.ts:66, simulationExternal.ts:144, simulationExternal.ts:203), to that provider's own `baseUrl`, chosen by `simulationKeyFor` (SR-17).

### Auto-update (`updates.ts`)

This is a notify-only check: one anonymous GET to
`api.github.com/repos/<owner>/<repo>/releases/latest`, with owner and repo taken
from `package.json`. It is **on by default (opt-out)**: `app:check-update` passes
`enabled: loadConfig().checkForUpdates !== false` (ipc.ts:2087), and
`normalizeConfig` stores the same default (ipc.ts:1865). It has a 6-second
timeout and returns `url` only when it starts with `https://github.com/`. Nothing
is downloaded or executed, so there is no signature-verification surface.

### Web adapter (`apps/web/src/server.ts`)

| Route | Auth | Notes |
| --- | --- | --- |
| `onRequest` hook | Host header must be a loopback name; security headers are set | It refuses to start unless `HOST` is loopback. Routes are classified by the matched pattern, so an encoded path cannot slip past. |
| `GET /api/session` | Launch key (`x-forge-launch`, from the URL fragment) or an existing cookie | Sets an `HttpOnly; SameSite=Strict` cookie and returns the CSRF token |
| `POST /api/ipc/:name` | Cookie + exact `Origin` + `application/json` + CSRF header | Generic dispatcher to **every** registered handler, including `idea:parse-freetext`. Body limit 50 MB. |
| `GET /api/events` | Cookie + `Sec-Fetch-Site: same-origin` | SSE broadcast to all clients |
| `GET /api/health` | Cookie + CSRF | |
| `GET /media/*`, `GET /media-abs?path=` | Cookie + `Sec-Fetch-Site: same-origin` | realpath containment to `MEDIA_ROOT` |
| `GET /api/download?path=&name=` | Cookie + CSRF | Roots: **userData, temp, downloads**. realpath containment. Serves `config.json` and `forge.db`. |
| Static and not-found | none | Renderer SPA only; `/api*` and `/media*` fall through to a 404 |
| `GET /` (fallback, server.ts:473) | **none** | Registered only when the renderer dist is missing. It returns a JSON "Renderer not built" message and exposes no data. |

### Dependencies (`npm audit`, 2026-12-16, Node v20.18.2)

`{"low":0,"moderate":30,"high":1,"critical":0,"total":31}`. The high is
`electron <=42.11.15`, which covers 8 advisories, including `openExternal`
permission attribution and SameSite cookies on windows opened from links. The
installed version is `^41.10.7`. The moderates are in the jest and
electron-builder tooling chain, plus `glob`, `minimatch`, `semver` (ReDoS) and
`temp`. `SECURITY.md` still says "30 advisories (1 high, 29 moderate)" and lists
only one Electron advisory, so it no longer matches.

## Findings

Severity of an Open finding is provisional until its `security-*.test.ts`
reproduces it. "Open" means it is scheduled for a later item of this review.
"Fixed" rows name the test that runs the attack and now sees it refused. Code
changed so far: the Electron hardening item (SR-12, SR-16, SR-18, SR-21, SR-22,
SR-23) in `main.ts`, `research-browser.ts` and `jest/import-meta-transform.cjs`; and SR-17, SR-19 and
SR-20 in `ipc.ts` and `integrations/claude-signin.ts`.

| ID | Severity | Area | Title | Status |
| --- | --- | --- | --- | --- |
| SR-01 | Critical | IPC / command execution | The renderer can choose which program the main process runs, through two config fields that `config:save` keeps as given. (1) `nanoBananaBin`: `media:generate-image` runs it with a renderer-chosen first argument (`prompt`). (2) `pythonPath`: `labs:probe`, `gpu:detect` (used as given, no existence check), `gpu:install` (`probePythonPath`) and the analysis labs (analysis-agents.ts:2180, via `analysis:start`) run it with a bundled script as the argument. `media:save-video` writes renderer bytes to a path it returns, so pointing `nanoBananaBin` at `/bin/sh` with that path as the prompt runs attacker content. Reproduced end to end through the real `ipc.ts` handlers by a review subagent. `config:save` set `nanoBananaBin` to `/bin/sh`. `media:save-video` wrote the payload and returned its path. `media:generate-image`, with that path as `prompt`, then ran it (`SR01 marker exists: true ran as the logged-in user`). The real `detectGpu` and `probeLabs` also ran a stand-in `pythonPath` binary. | Open (fix in a later item) |
| SR-02 | High | IPC / file write | `report:export-bundle` writes a zip, or creates a folder with `report.json`, `report.pdf` and copied media, at any renderer-supplied `destination`. Nothing ties it to the path the user picked in `dialog:pick-export-destination`. `projectId` also goes into the bundle file name unsanitised. | Open (fix in a later item) |
| SR-03 | High | IPC / path traversal | `jobId` (and `projectId`) are put into output file names without sanitising, and `path.join` resolves `..`. This lets a caller write outside `media/` and `exports/`. Worst case: `media:save-video` writes renderer-controlled bytes with no size limit and no job lookup. Also affected: `media:generate-image`, `simulation:export-bom`, `cad:export-stl` (`.scad`/`.stl`), `cad:generate-preview` (`exports/preview-${jobId}.scad`, written before OpenSCAD is checked), `cad:generate-trellis` (`exports/trellis/trellis-${jobId}-…` and `media/trellis-${jobId}-…`), `cad:generate-blueprint`, `simulation:generate-infographic`. | Open (fix in a later item) |
| SR-04 | Medium | Web adapter / secrets | The web build stores API keys in plaintext (the `safeStorage` shim cannot encrypt), and `/api/download` serves `userData/config.json` and `forge.db`. Any script with a session, such as renderer XSS, can read every key. | Open (fix in a later item) |
| SR-05 | Medium | IPC / file read | `media:load-model` checks containment with `startsWith(userData)` and does not resolve symlinks. Two inputs get past it: sibling directories whose names start with the userData path (e.g. `<userData>-x/model.obj`), and files behind a symlink that already sits inside userData (no IPC handler creates symlinks). Only `.obj` and ASCII `.stl` files are returned. | Open (fix in a later item) |
| SR-06 | Medium | Dependencies | `SECURITY.md`'s advisories table does not match `npm audit` (31 vs 30; Electron has 8 advisories, 1 listed; new `semver`, `glob` and `minimatch` entries). Electron 41 is inside the high advisory range. | Open (fix in a later item) |
| SR-07 | Low | IPC / network | `local:list-models` lets the renderer make main-process GETs to any http(s) URL, which bypasses the renderer CSP `connect-src`. It tries `<url>/v1/models` and `<url>/api/tags`, and returns the **model names** listed by the target server to the renderer. On failure, the error names each URL and its HTTP status. So this is a readable SSRF for any server that answers in either shape, and a status oracle for the rest. | Open (to be triaged) |
| SR-08 | Info | Command execution | `codex:login` does pass a subprocess-supplied URL to `shell.openExternal`, but `startChatGptLogin` checks it first with `validateAuthUrl` (codex.ts:200, called at codex.ts:288): `https:` only, host chatgpt.com/openai.com or a subdomain. The review subagent confirmed against the real class that `file:`, `javascript:` and other hosts are rejected. An earlier draft listed this as a Low finding by mistake. | Accepted (positive control) |
| SR-09 | Low | Secrets | The Gemini API key is passed on the nano-banana command line (`--api-key`), where other local users can see it in the process list. | Open (to be triaged) |
| SR-10 | Low | Command execution | `openscad` is resolved from `PATH` and runs LLM-generated SCAD. The SCAD can `include`/`import` local files into the output STL. There is no shell. | Open (to be triaged) |
| SR-11 | Low | File write | `simulation:export-bom` CSV does not neutralise formula cells (`=`, `+`, `-`, `@`) from model-generated material names. | Open (to be triaged) |
| SR-12 | Low | Electron hardening | No IPC handler checked who was calling. The preload bridge is exposed to whatever the main window shows, so a page the window ended up on, or a frame inside the app, could call every handler. **Reproduction:** invoke any channel with `senderFrame.url` set to `https://attacker.example/`, a `data:` or `file:` page, `forge-app://evil/`, a destroyed frame (`null`), or an iframe on `forge-app://renderer`. All were answered. **Fix:** `main.ts` wraps `ipcMain.handle` before any handler is registered and refuses a call unless it comes from the top-level frame serving `forge-app://renderer` (or the loopback dev-server origin). **Regression from the first version of this fix, now fixed:** to let Jest load `main.ts`, the fix replaced `import.meta.url` with a `new Function("return import.meta")` workaround. In the shipped ESM build that throws, so the module folder fell back to `process.cwd()`. The window was then given a preload path that does not exist, so `window.forge` never loaded and the app did nothing. Jest could not see this, because it runs `main.ts` as CommonJS. `main.ts` uses `import.meta.url` again, and `jest/import-meta-transform.cjs` rewrites it only for Jest. `security-preload-path.test.ts` builds the real ESM output, runs the compiled `main.js` from another working directory with Electron stubbed, and asserts the preload path exists. It failed (`<cwd>/preload.cjs`) before this change. | Fixed (`security-electron.test.ts` › IPC sender check (SR-12); `security-preload-path.test.ts`) |
| SR-13 | Info | IPC | `idea:parse-freetext` is registered but not exposed in preload. It is dead surface on desktop and live on the web adapter. | Open (to be triaged) |
| SR-14 | Info | Electron hardening | Main, PDF and research-browser contents are all sandboxed with context isolation, no node integration, denied permissions and window-open, and guarded navigation. `forge-media:` checks realpath containment. Auto-update is notify-only with an https://github.com URL pin. No issue found. Locked in by regression tests that run the attack payloads: navigation and window-open to `file:`, `javascript:`, `ms-msdt:`; permission requests; `<webview>`; `forge-app:` traversal; `forge-media:` traversal, sibling-prefix and symlink. | Accepted (positive control; regression-tested in `security-electron.test.ts` › main window, protocols, research browser) |
| SR-15 | Medium | Secrets / IPC | The renderer can redirect the stored `trellisHfToken` to a server of its choosing. `config:save` accepts any http(s) `trellisBaseUrl`. The address-change rule (ipc.ts:2121) drops `trellisApiKey` but not `trellisHfToken`. `cad:check-trellis-auth` then POSTs `{hfToken}` to `${trellisBaseUrl}/auth-check` (ipc.ts:3976), and `cad:generate-trellis` sends it in its request body (ipc.ts:3720). A compromised renderer, which can never read the key itself (it gets the placeholder), can therefore send the Hugging Face token to its own server. | Open (fix in a later item) |
| SR-16 | Medium | Electron hardening / research browser | The research browser could be steered at this computer and the local network after the first, checked, address. (1) **Desktop:** only `will-navigate` was guarded, and Electron reports a 30x redirect as `will-redirect` and an iframe load as `will-frame-navigate`. (2) **Address check:** it matched literal names only. `*.localhost` (which Chromium sends to loopback without DNS), trailing-dot `localhost.` / `box.local.`, `*.home.arpa` and carrier-grade NAT `100.64.0.0/10` all passed, and so did single-label names (`nas`, `intranet`), LAN suffixes (`.lan`, `.corp`, `.home`, `.localdomain`, `.intranet`, `.private`), multicast `224.0.0.0/4`, reserved `240.0.0.0/4` (with broadcast), `198.18.0.0/15` and `192.0.0.0/24`. (3) **Headless Chrome (web adapter):** after the first address there was no check at all. The first fix added CDP `Fetch` interception, but the fifth review showed against real Chrome that WebSockets (from the page and from a worker), SharedWorker requests and a speculation-rules prefetch never reach `Fetch`, and 8 private requests got through. **Reproduction:** fire `will-navigate` / `will-redirect` / `will-frame-navigate` with each private address; feed the Chrome loader `Fetch.requestPaused` events for private URLs; and open a hostile page in a real Chrome through the real loader that makes each kind of request to `127.0.0.1`, `foo.localhost` and `[::1]`. **Fix:** `isPublicWebAddress` strips trailing dots and refuses all of the names and ranges above (numeric, hex, octal and IPv6 spellings are normalised by the URL parser and tested). The desktop page guards all three navigation events. The headless Chrome sends every request through a filtering proxy in the main process (`--proxy-server`, `--proxy-bypass-list=<-loopback>`, `--webrtc-ip-handling-policy=disable_non_proxied_udp`, research-browser.ts:572), which refuses private names, resolves public ones itself, refuses any that resolve to a private IPv4 address, and connects only to the address it checked, so DNS rebinding is caught there too. `Fetch` interception stays as a second layer. **WebRTC:** the sixth review found that STUN and TURN still reached `127.0.0.1` and the LAN over UDP, which no HTTP proxy sees, because the `--force-webrtc-ip-handling-policy` switch first used is ignored by current Chrome (133). The live test now also listens on UDP: 26 STUN/TURN packets reached loopback and the LAN address before, and 0 after the switch was changed to `--webrtc-ip-handling-policy=disable_non_proxied_udp`, over three consecutive runs. The review's own WebRTC probe (`/tmp/sr-verify7/probes/rtc.probe.ts`) loads the page (419 characters) and now sees only the public requests. **Closed in the Electron hardening item:** the two UDP leaks, mDNS from a remote `<uuid>.local` candidate (224.0.0.251:5353, SR-21) and the desktop browser's STUN/TURN (SR-22), and the desktop subresource residual. The desktop page's session now goes through the same address-guard proxy (`session.setProxy`, research-browser.ts:269). `security-research-electron-live.test.ts` runs a real Electron through `browserReadPage`: an image, a `fetch()` and a WebSocket to 127.0.0.2 arrived before (3 requests) and none after, while the page text and its public image and `fetch()` still arrive. **Verified:** `security-research-chrome-live.test.ts` runs a real Chrome: 7 private requests (page and worker WebSockets, `[::1]` and `foo.localhost` WebSockets, SharedWorker fetch and WebSocket, speculation prefetch) before, 0 after, while the public page text, image, WebSocket and worker fetches still arrive. The review's own probe (`/tmp/sr-verify5/probe-chrome.mts`) also reports 0, but by itself that proves little: the proxy resolves names itself, so its `--host-resolver-rules` no longer loads the page. A copy that maps the names for the proxy's lookup as well loads the page (900 characters read) and also reports 0. The Chrome live test needs an installed Chrome or Chromium, and the Electron live test needs `xvfb-run` or a display; each fails, rather than skipping, without it. | Fixed (`security-electron.test.ts` › research browser (SR-16); `security-research-chrome.test.ts`; `security-research-chrome-live.test.ts`; `security-research-electron-live.test.ts`) |
| SR-17 | High | Secrets / IPC | The renderer could make the app send the saved `simulationApiKey` to a server of its choosing. `simulation-providers:save` accepts any http(s) `baseUrl` with no key. `simulation:check-external` (ipc.ts:2252) and `simulation:run` (ipc.ts:4671) then used `provider.apiKey ?? config.simulationApiKey`, so the key the person saved for their own simulation server went to the provider's address. **Reproduction:** save `simulationBaseUrl` with a key; save a provider at an attacker address with no key; call `simulation:check-external` with its id, and the attacker receives `Authorization: Bearer <saved key>`. Set it as `simulationExternalProviderId` and `simulation:run` hands the same key to the engine. **Fix:** `simulationKeyFor` (ipc.ts:1921) sends a provider its own key, and the saved key only when the provider is the saved simulation address. | Fixed (`security-ipc-handlers.test.ts` › simulation key (SR-17)) |
| SR-18 | Low | Electron hardening | Neither the main window's session nor the research session had a permission **check** handler. Electron asks it separately from the request handler, without a prompt (`navigator.permissions.query`, device labels from `enumerateDevices`), and with no handler it answers granted for many permissions. **Fix:** `setPermissionCheckHandler(() => false)` on both (main.ts:218, research-browser.ts:354). The report viewer's copy button still works: when `navigator.clipboard` is refused it falls back to `execCommand('copy')`. | Fixed (`security-electron.test.ts` › answers every permission check with no (SR-18); research browser › is sandboxed, isolated, … permissions and downloads refused) |
| SR-19 | Low | IPC / file system | `shell:show-export` checked containment on the path as written. A link inside `userData/exports` or `Documents/Forge` that pointed elsewhere passed, and the file manager was opened on its target. **Reproduction:** create `exports/x.pdf -> /some/other/file` and call `shell:show-export` with it. **Fix:** compare real paths of the file and both roots (ipc.ts:4073). | Fixed (`security-ipc-handlers.test.ts` › shell:show-export (SR-19)) |
| SR-20 | Low | Command execution | The renderer chose the port the app starts the Meridian gateway on. `meridianBaseUrl` is renderer-settable, and `ensureClaudeGateway` passed its port as `MERIDIAN_PORT`, so it accepted any port, including privileged ones and 0. An address with no port was polled on 80 while the gateway was started on 3456. **Reproduction:** `ensureClaudeGateway("http://127.0.0.1:22")` spawned `meridian` with `MERIDIAN_PORT=22`. **Fix:** only http on a port from 1024 to 65535 is accepted, and the gateway is started on the port it is polled on (claude-signin.ts:83). | Fixed (`security-claude-gateway.test.ts` › Claude gateway port (SR-20)) |
| SR-21 | Low | Research browser / network | Headless Chrome, and the desktop Electron browser too, sent UDP outside the proxy through mDNS. A hostile page that adds a remote ICE candidate whose address is `<uuid>.local` made the browser send a multicast DNS query for that name to 224.0.0.251:5353 on the LAN. Only UUID-shaped names are resolved and nothing is returned to the page, so it is a fixed-group, blind UDP send. **Timing caveat:** the query only arrives if the page stays open a few seconds after the candidate is added. A page read and closed at once sends nothing, which is why the first version of the test (one candidate, then close) passed before any fix. The tests therefore add the candidate six times, 500 ms apart, and keep the page open 8 s after reading it. **Reproduction:** through the real loader, open a page that completes an offer/answer between two `RTCPeerConnection`s and calls `addIceCandidate({candidate: "candidate:1 1 udp 2122260223 <uuid>.local 9 typ host", sdpMid: "0"})`, while listening on UDP 224.0.0.251:5353. Headless Chrome's query arrived on 2 of 2 runs, and Electron's on every run (2 queries a run). **Fix:** turn off the `WebRtcHideLocalIpsWithMdns` feature, which is what resolves remote `.local` candidates: `--disable-features=WebRtcHideLocalIpsWithMdns` for headless Chrome (research-browser.ts:578), and `app.commandLine.appendSwitch("disable-features", …)` for Electron (research-browser.ts:233), set when the module loads, before the app is ready. Electron needs its own switch: with it removed and the WebRTC policy kept, the Electron test fails again with 2 queries. Turning the feature off does not expose local addresses instead: with `disable_non_proxied_udp` no host candidates are gathered, and the Chrome test asserts that no ICE candidate shown to the page names 127.0.0.1 or the LAN address. Green on 3 consecutive runs of each live test. | Fixed (`security-research-chrome-live.test.ts` › sends no mDNS query to the LAN for a remote <uuid>.local ICE candidate (SR-21); `security-research-electron-live.test.ts` › sends no mDNS query to the LAN for a remote <uuid>.local ICE candidate (SR-21)) |
| SR-22 | Medium | Research browser / Electron hardening | The desktop (Electron) research browser had no WebRTC control and no subresource filter. A page's STUN/TURN went over UDP straight to loopback and the LAN, so a hostile page could send blind UDP to any private host and port (a LAN port probe), and its images, `fetch()` and WebSockets reached private addresses (the SR-16 residual). **Reproduction:** `security-research-electron-live.test.ts` compiles the app, starts the real Electron (under `xvfb-run` when installed) and calls `browserReadPage` on a hostile public page. The page creates `RTCPeerConnection`s with `stun:` and `turn:` servers on 127.0.0.1 and the LAN address, adds a `<uuid>.local` candidate, and loads an image, a `fetch()` and a WebSocket from 127.0.0.2. Before the fix: 24 STUN/TURN packets reached the UDP listeners on 127.0.0.1 and the LAN address, 2 mDNS queries arrived, and all 3 private requests arrived. **Fix:** the page sets `setWebRTCIPHandlingPolicy("disable_non_proxied_udp")` (research-browser.ts:348). Its session goes through the address-guard proxy (`session.setProxy` with `<-loopback>`, research-browser.ts:269) before the first load, in both `html()` and `show()`, and the proxy is closed with the browser. The mDNS part is SR-21. After: 0 packets, 0 queries and 0 private requests, while the page text and its public image and `fetch()` still arrive. Green on 3 consecutive runs. | Fixed (`security-research-electron-live.test.ts`; `security-electron.test.ts` › research browser › sends the page's session through the address-guard proxy and keeps WebRTC off UDP (SR-16, SR-22)) |
| SR-23 | Low | Electron hardening | A packaged app still honoured `VITE_DEV_SERVER_URL`. Anyone who can set the app's environment (a launcher, a shortcut, another program running as the user) could point the shipped app at a page they serve on loopback. The main window loaded it with the preload bridge, `isTrustedIpcSender` trusted its origin so the page could call every IPC handler, and DevTools opened. Such an attacker already runs as the user, hence Low, but the fuses already close the other environment routes (`NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE`), and this one stayed open. **Reproduction:** load `main.ts` with `app.isPackaged` true and `VITE_DEV_SERVER_URL=http://127.0.0.1:5173/`. The window loaded `http://127.0.0.1:5173/`, not `forge-app://renderer/index.html`, and an IPC call from that origin was answered. **Fix:** the variable is ignored when the app is packaged (main.ts:35). An unpackaged run still uses it, and the test checks that too. | Fixed (`security-electron.test.ts` › dev-server address in a packaged build (SR-23)) |
| SR-24 | Info | Electron hardening / CSP | The renderer CSP's `connect-src` allows `http://127.0.0.1:*`, `http://localhost:*` and the `ws:` equivalents (index.html:7), so script in the main window may reach any local port. This is needed for local model servers and the dev server, and only matters after a script injection, which `script-src 'self'` and `object-src 'none'` limit to the app's own bundle. **Reproduction:** in the renderer, `fetch("http://127.0.0.1:<any port>/")` is allowed by the policy; the same request to any other host is refused. **Fix:** none now. Narrowing it to the configured ports would mean building the CSP at runtime from settings. | Accepted (needed for local model servers; script injection is limited by `script-src 'self'`) |
| SR-25 | Info | Electron hardening | The PDF window does not set `javascript: false`. Not exploitable as it stands: report fields go through `escapeHtml`, and the window's CSP is `default-src 'none'` with no `script-src` (ipc.ts:815), so no script, inline or not, runs. The window is sandboxed, hidden, and its navigation and window-open are refused. **Reproduction:** read the window's `webPreferences` (ipc.ts:819): JavaScript is on, held off only by the CSP. **Fix:** none needed; `javascript: false` would be a second layer. | Accepted (the CSP already blocks every script) |
| SR-26 | Info | Electron hardening | The main window sets no WebRTC IP handling policy. The app's own renderer creates no `RTCPeerConnection` (none in `apps/desktop-renderer/src`), script injection is limited by `script-src 'self'`, and camera and microphone requests are refused (main.ts:212), so only injected script could use WebRTC there. Note: the optional audio pulse (`SimulationVisual.tsx:313`) asks for the microphone, is refused, and falls back. The comment at main.ts:217, "Forge's page needs none", is therefore not quite right. **Reproduction:** no `setWebRTCIPHandlingPolicy` call on the main window's contents (main.ts:183 onward). **Fix:** none now; set `disable_non_proxied_udp` there as well if a script injection is ever found. | Accepted (no WebRTC use in the app's page; injection limited by CSP) |
