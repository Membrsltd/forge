# Forge UX review: create → analyse → read results → export

This review looks at the core loop of the browser build on `lily/team-1804353db-2`
from the point of view of a first-time, non-expert user. It lists 26 problems
(9 high, 12 medium, 5 low). After the renderer rounds, 12 are Fixed and 14 are Deferred; most of those
are not fixed or only partly fixed, as each row says. Screenshots of the same screens after the work are in
[`docs/ux-review/after/`](docs/ux-review/after/). The worst:
- **Export didn't work in the browser.** The PDF buttons on the result, the report and the workshop failed,
  and the JSON export was hard to find and held only the run log. These are now fixed (UX-20, UX-22, UX-23,
  UX-25): in the browser each PDF button opens the print window, and Data (JSON) sits next to it. The PDF
  packs, bundles and the lingering PDF error message stay Deferred (UX-21, UX-24, UX-26): the packs and
  bundles need the desktop app's PDF engine, and error messages stay until dismissed.
- **The result contradicts its own numbers** (UX-09, UX-10).
- **The report and workshop have dead ends and too many competing buttons** (UX-13, UX-15).

## Method

- **Build and setup.** Branch `lily/team-1804353db-2`, browser adapter started with
  `FORGE_WEB_LAUNCH_KEY=uxreview PORT=3000 npm run dev:web` on Node 22.22.2.
- **Fresh profile.** The server ran with `HOME` pointed at an empty folder, so the app saw a
  first run: no AI connected, no ideas, no saved settings.
- **Demo mode.** No AI was connected, so every run used demo mode (built-in sample results).
- **How the screens were driven.** Headless Chrome 133 at 1440×900, controlled over the DevTools
  protocol. Every screen was read as page text and captured as a screenshot.
- **Evidence.** 17 screenshots and raw notes are in [`docs/ux-review/before/`](docs/ux-review/before/NOTES.md).
  The IDs in brackets in each row, such as (H-4), point to the matching note.
- **Re-check.** A second, independent pass confirmed the walkthrough and the export, score and
  demo-dialog findings. It corrected one claim (UX-06: the log repeat count varies) and could
  not reproduce another, which is left out of this review (notes M-3). A third check found that
  one contradiction in UX-09 was only in the text notes, so `05c-results-buildable.png` was
  captured later from the same test profile to show it.
- **After pass.** The 17 screens in [`docs/ux-review/after/`](docs/ux-review/after/) were re-taken
  after the last renderer round (commit 611e5d8), the same way: the browser build with an empty
  profile, headless Chrome at 1440×900, demo mode, under the same file names as `before/`. Each row's
  status was checked against that run. `02-setup.png` was taken from Settings → Run guided setup, so
  it has a back link the first-run screen does not. After the UX-15 and UX-19 fixes,
  `05-results.png` and `07-workshop.png` were re-taken the same way, with a build plan made.
- **Extra after shots.** Demo runs finish too fast to see the progress screen running: frames
  captured back to back after "Start analysis" showed the brief, then one cross-fade frame, then
  "Analysis finished". That cross-fade frame is `04a-progress-transition.png`, so it is no longer a
  copy of `04-progress.png`. Where a problem sits in a closed fold or another tab, an extra shot
  shows it opened, alongside the 17 original names: `04c-progress-steps.png` (All steps),
  `04d-progress-log.png` (Activity log), `05d-results-targets.png` (the targets fold),
  `06b-report-exports.png` (Exports tab),
  `06c-report-not-generated.png` (before a build plan), `06d-report-internal-names.png`,
  `06e-report-after-plan.png` (after "Create build plan"). `03c-brief-detail.png`, `04-progress.png` and
  `04a-progress-transition.png` were re-taken in the same session, after the UX-04 fix.
- **Last renderer round.** After the UX-06, 08, 10, 18, 20, 21 and 24 fixes, `04-progress.png`,
  `04c-progress-steps.png`, `04d-progress-log.png`, `05-results.png`, `05c-results-buildable.png`,
  `05d-results-targets.png`, `06-report.png` and `06b-report-exports.png` were re-taken the same way.
  `08b-export-pdf-browser.png` is now page 1 of the PDF the browser prints from the result (made with
  Chrome's print engine and rendered to an image), since the button no longer fails. The earlier
  `07c-workshop-export-error.png` was removed: the report's PDF error it showed no longer happens in
  the browser.
- **Review fixes.** The review of 9835623 found three after shots taken before the fixes they illustrate.
  `05b-results-scores.png`, `06e-report-after-plan.png` and `07b-workshop-advanced.png` were re-taken
  from the current build, with no message on screen, and `07c-workshop-print.png` was added for UX-25.
  The text read from every after screenshot (tesseract, at double size so corner messages are read) is
  in `docs/ux-review/after/ocr/`, one file per image headed by the image's sha256, made by
  `docs/ux-review/ocr-after.sh`. A renderer test checks that no screenshot shows the old "threshold
  the app chose" wording or "Unable to export PDF.", and reads the images again when tesseract is
  installed.
- **Second review fixes.** The review of d67dda4 found `08-export.png` and `04a-progress-transition.png`
  out of date. `08-export.png` was re-taken from the current build; `04a-progress-transition.png` is now
  the one cross-fade frame a burst capture of a new run caught (the log already reads 24 entries).
  `05-results.png` and `06-report.png` were re-taken in the same session so that UX-19 can cite their
  times (run finished 7:43 PM, newer report 7:44 PM), and `07d-workshop-pdf-packs.png` was added for
  UX-26. The OCR now reads the images in grey, which also reads white text on teal buttons; it still
  finds the old wording in the stale images from git. It does not read the small line on the selected
  (dark) "Run log (PDF)" card, so the UX-23 test checks the labels and the hint instead. A renderer test
  checks that the problem counts and the introduction match the rows.
- **Research.** The design principles draw on published guidance on five topics: progressive
  disclosure, summary first (inverted pyramid), visual hierarchy, plain language (GOV.UK) and
  dashboards and data presentation. Usability heuristics and platform guidelines fill the gaps.
- **Sources.** Every principle below was checked against the full source page, not a search
  excerpt. NN/g and Apple pages were fetched in full. The Material 3 pages only render with
  JavaScript, so they were rendered in headless Chrome and read from the result.

**How problems are rated**

| Field | Values |
|---|---|
| Symptom | **lost**: the user can't tell where they are, what happens next, or how to finish · **too much text**: more words or numbers than the decision needs · **confusing label**: a word, name or number that means something other than what it says, or disagrees with another one · **cluttered layout**: too many things competing for attention, or space used badly |
| Severity | **High**: blocks the task or seriously misleads · **Medium**: slows the user down or confuses them · **Low**: polish |
| Status | `Fixed: <what changed>` (the problem is gone in the after screenshots) or `Deferred: <concrete reason>` (left as it is); every row links a screenshot in `docs/ux-review/after/`; every item was `open` at the start |

## Journeys

The four steps of the core loop, as a first-time user meets them.

| # | Journey | Steps the user takes | Screenshots | Problems |
|---|---|---|---|---|
| J1 | Create a project | First launch → "Try demo mode first" → first-run dialog → "What do you want to invent?" → example chip → "Check this idea" → "Review your idea" → "Add detail" | 01-home, 02-setup, 03-create, 03b-brief, 03c-brief-detail | UX-01 to UX-04 |
| J2 | Run the analysis | "Start analysis" → progress screen (11 steps) → Activity log | 04a-progress-transition, 04-progress | UX-05 to UX-08 |
| J3 | Read results | "See the full result" → result page → Full report → Prototype workshop | 05-results, 05b-results-scores, 06-report, 07-workshop | UX-09 to UX-19 |
| J4 | Export | Result "Export PDF" → Report "Export PDF" → Workshop → Run history → View logs → Export JSON / PDF | 08-export, 08b-export-pdf-browser | UX-20 to UX-26 |

**Out of scope for this pass.** These are off the core path; they are in the notes and will be reviewed separately:
- Terminal install steps in setup (H-2).
- Two "Look again" controls (M-4).
- Provider names that differ between setup, settings and the workshop (M-16, M-19, M-20).
- Expert GPU and lab-pack options under Settings → "AI connection" (H-13, M-21).
- The workshop's empty state styled as a red error (M-17).

## Problems

| Journey | High | Medium | Low |
|---|---|---|---|
| J1 Create a project | 1 | 2 | 1 |
| J2 Run the analysis | 0 | 3 | 1 |
| J3 Read results | 4 | 5 | 2 |
| J4 Export | 4 | 2 | 1 |
| **Total** | **9** | **12** | **5** |

### J1. Create a project

| ID | Screen | Symptom | Evidence | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|---|
| UX-01 | First launch → demo-mode dialog | lost | docs/ux-review/before/01-home.png (the "Try demo mode first" button; the dialog itself was not saved as a screenshot, only read as page text) | High | Choosing "Try demo mode first" opens "Before your first analysis" at once. Its button, "I understand — start analysis", starts analysing the built-in "Solar cold-chain monitor demo", an idea the user never created or chose, and lands them on its finished run. (H-3) | Show the disclaimer only when the user presses **Start analysis** on their own idea, and label its button "I understand". After choosing demo mode, land on the home page with the demo idea listed as an example the user can open. | Deferred: choosing demo mode still opens "Before your first analysis" with "I understand — start analysis" at once, and starts analysing the built-in demo idea (the "Try demo mode first" button is on [after/01-home.png](docs/ux-review/after/01-home.png)). Fixing it changes what a newcomer lands on first, so it belongs in one redesign of the first-run path together with UX-02, not in a renderer patch on its own. |
| UX-02 | First launch | lost | docs/ux-review/before/01-home.png | Medium | The first screen asks the user to pick an AI provider and billing model before saying what Forge does. Demo mode, the right path for a newcomer, is a secondary button with the same weight as "Skip for now". (H-1, M-2) | Start with one sentence on what Forge does and one primary **Try it with sample data** button. Put the provider choice second, under "Connect your own AI". | Deferred: the first screen still asks for an AI before saying what Forge does, and demo mode is still a secondary button ([after/01-home.png](docs/ux-review/after/01-home.png), [after/02-setup.png](docs/ux-review/after/02-setup.png)). Making demo mode the primary action today would send more newcomers into UX-01's immediate analysis, so it waits for UX-01's fix; the two need one redesign of the first-run screen. |
| UX-03 | Home → "Check this idea" | confusing label | docs/ux-review/before/03-create.png, docs/ux-review/before/03b-brief.png | Medium | "Check this idea" doesn't check anything; it opens a review step, and the real start is a second button, "Start analysis". (M-6) | Rename it to **Next: review details** so the two-step flow is expected. | Fixed: the label stays "Check this idea", and the line under it now says "Next: you review the details, then start the check. It usually takes 3–8 minutes." ([after/03-create.png](docs/ux-review/after/03-create.png)). |
| UX-04 | Review your idea → Add detail | confusing label | docs/ux-review/before/03c-brief-detail.png | Low | The placeholders don't match the example the user picked ("Commuter cyclists in cities…" for a herb planter). (L-4) | Use neutral placeholders, or ones that match the chosen example chip. | Fixed: the four optional fields now use neutral examples that fit any idea ("e.g. Who would use it, and who would pay for it", "e.g. Indoors or outdoors, heat and cold, damp, knocks", "e.g. A cost to make, a size or weight, how long it must last. One per line.", "e.g. That a part is good enough, or that people will pay the price") ([after/03c-brief-detail.png](docs/ux-review/after/03c-brief-detail.png)). |

Deferred (item 7):

| ID | Screen | Status | Reason |
|---|---|---|---|
| Item 7 | Review your idea (IdeaBrief and the idea wizard) | Deferred | Item 7 asked for fewer competing calls to action. This screen keeps the same count as at e26bd9b: 4 in every state, with one primary ("Start analysis", or "Connect an AI" when no AI is set up). It still meets "one clear primary action" and "plain labels and help text". The count stays as it is because the wizard needs its steps. |

### J2. Run the analysis

| ID | Screen | Symptom | Evidence | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|---|
| UX-05 | Progress | lost | docs/ux-review/before/04a-progress-transition.png | Medium | In demo mode a run takes about 20 ms, so the progress screen is never seen running (the screenshot only caught a cross-fade). The user doesn't learn what a real run looks like or how long it takes. (M-7) | Pace demo runs (about 1 second per step) and show an estimated time for a real run ("usually 3–10 minutes with your AI"). | Deferred: home now says a real check usually takes 3–8 minutes, but demo runs still finish at once. A frame-by-frame capture of a new run caught only one cross-fade frame between the brief and "Analysis finished", in which the progress page is already done and its log already holds all 24 entries ([after/04a-progress-transition.png](docs/ux-review/after/04a-progress-transition.png)), so the running screen is never seen in demo mode. Pacing demo runs means changing the demo agents in apps/desktop-main, which these rounds keep unchanged. |
| UX-06 | Progress → Activity log | confusing label | docs/ux-review/before/04-progress.png ("48 entries" for 24 events; the expanded list was read as page text) | Medium | The live log repeats each entry, and how often varies: 2× on the demo project and 4× on the planter idea, even after a reload. The saved log has no duplicates, so the log looks broken. (M-8) | Remove the duplicates in the live log (it looks like the update listener is attached more than once) so it matches the saved log. | Fixed: the live log now shows each line once: 24 entries for 24 events, matching the saved run log. The browser build could hand the progress page the started job with its lines and then the same lines again as live events; the page now skips a line it already has ([after/04d-progress-log.png](docs/ux-review/after/04d-progress-log.png)). |
| UX-07 | Progress → Activity log | confusing label | docs/ux-review/before/08-export.png (the same log lines in Run logs) | Medium | Log lines use internal names: "Started Parsing", "Novelty and FTO assessment", "Mock evidence generated", and "(mock mode)" next to "(demo mode)". (M-9) | Use the step names from the progress list ("Understanding your idea", …), replace "mock" with "demo" everywhere visible, and spell out FTO or drop it. | Deferred: log lines still say "Started Parsing", "Mock evidence generated" and "(mock mode)" ([after/04d-progress-log.png](docs/ux-review/after/04d-progress-log.png)). The text is written by the pipeline in apps/desktop-main and saved in the run log; rewording it only on screen would make the screen disagree with the exported run log, so it waits for a change there. The log is now behind a closed "Activity log" fold ([after/04-progress.png](docs/ux-review/after/04-progress.png)). |
| UX-08 | Progress | lost | docs/ux-review/before/04-progress.png | Low | "Real-world simulations — Skipped" gives no reason; the reason is only in the log. (L-6) | Show the reason under the step: "Needs a connected AI. Demo mode skips it." | Fixed: a skipped step now says why, from its own log line: "Real-world simulations — Skipped — Real-world simulations are not run in demo or offline mode (they need an AI connection)." ([after/04c-progress-steps.png](docs/ux-review/after/04c-progress-steps.png)). |

### J3. Read results

| ID | Screen | Symptom | Evidence | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|---|
| UX-09 | Result | confusing label | docs/ux-review/before/05c-results-buildable.png ("Buildable 72/100" and "Can it be built? 52/100" in one frame, plus "26/100"), docs/ux-review/before/05-results.png | High | The page shows numbers that contradict each other: "Buildable 72/100" vs "Can it be built? 52/100", an overall score of 75 next to "How much was actually checked? 26/100", and "Medium confidence". The user can't tell which number to trust. (H-4) | Pick one number per question and say where it comes from. Give the second calculation a different name ("Simulation pass rate 45%") or show it only in the expanded detail. Say plainly when a low "checked" score lowers confidence. | Fixed: the top of the result shows one number per question (Overall score 75, Buildable 72, "Sources checked: Samples only"); the 52/100 and 26/100 figures now appear only inside the closed "Each target, what limits it, and the model" fold ([after/05-results.png](docs/ux-review/after/05-results.png) shows the top; [after/05d-results-targets.png](docs/ux-review/after/05d-results-targets.png) shows the fold open, with "Can it be built? 52/100"). |
| UX-10 | Result | confusing label | docs/ux-review/before/05-results.png | High | The demo targets ignore what the user typed. The idea says "under £25… a year on one coin cell"; the result says the app chose "under £15, six months on one charge" "because the idea does not give one", and mentions "monitors" for a planter. (H-5) | In demo mode, either build the sample targets from the limits in the brief, or say so up front: "Sample targets, not taken from your description". Never say "the idea does not give one" when it does. | Deferred: partly fixed. In demo mode the result no longer says the app chose a threshold "because the idea does not give one"; it says "These are sample targets from demo mode, not taken from your description. Connect an AI to check your own limits." ([after/05d-results-targets.png](docs/ux-review/after/05d-results-targets.png)). The sample targets themselves ("Unit cost stays under £15", "six months on one charge") and the "Similar monitors are already on sale" line, one of the objections under "Critical review" → "Objections and rulings", are built-in demo data written by apps/desktop-main, which these rounds keep unchanged. |
| UX-11 | Result | too much text | docs/ux-review/before/05b-results-scores.png | Medium | The scoring breakdown shows raw internals: "requirement satisfaction 20.3 / 45", "adjacent prior art judgement −10 / 0", "labs that returned a result judgement 0 / 40", "1 limit(s)", "Go from 78 · Hold from 55". (M-10) | Lead with one plain answer per question (one line each). Move the sub-scores into a collapsed "How this was calculated" section, and write "1 limit", not "1 limit(s)". | Deferred: partly fixed. each score leads with a plain line ("Buildable 72/100 · Fair") and the sub-scores are in closed folds ([after/05b-results-scores.png](docs/ux-review/after/05b-results-scores.png)). "1 limit(s)" remains because it is sample text from apps/desktop-main; "Go from 78 · Hold from 55" under the overall score is kept on purpose: it is the only line on the result that says where the Go and Hold bands start, and the workshop writes the bands the same way (ProjectResult.tsx:340, ProjectDetails.tsx:1045). |
| UX-12 | Result | cluttered layout | docs/ux-review/before/05b-results-scores.png | Medium | The page is about 3,300 px tall in two columns. The left column ends early and leaves a large empty area beside the long "Numerical tests" column. (M-11) | Use one reading column in priority order: verdict, what to settle first, risks, then the detail. Or let the long panel span the full width. | Fixed: the result is one reading column in priority order (verdict, settle this first, scores, tests, review, risks), about 2,650 px tall instead of 3,300 ([after/05-results.png](docs/ux-review/after/05-results.png)). |
| UX-13 | Full report | lost | docs/ux-review/before/06-report.png (the dead-end sections are further down the page; they were read as page text) | High | Four sections are dead ends: "Executive brief / Competitive intelligence / Scenario analysis / Hiring plan & burn — Generate a build roadmap to see …", with no button to do that here. "Hiring plan & burn" is irrelevant for a small product idea. (H-6) | Hide sections that have no data. Where the data can be generated, put the action in the empty state (a "Create build roadmap" button). Show business-only sections only when they apply. | Deferred: partly fixed. until a build plan exists, the four sections (Executive brief, Competitive intelligence, Scenario analysis, Hiring plan & burn) are folded and say "Not generated yet", with no button on the report to make one ([after/06c-report-not-generated.png](docs/ux-review/after/06c-report-not-generated.png)). Opening the workshop now makes a plan by itself, and the report then fills all four ([after/06e-report-after-plan.png](docs/ux-review/after/06e-report-after-plan.png)), so the dead end lasts only until the workshop is first opened. A button in the empty sections, and hiding "Hiring plan & burn" for ideas that are not businesses, were left for a later round. |
| UX-14 | Full report | confusing label | docs/ux-review/before/06-report.png | Medium | There are three confidence figures: "Medium" (result), "64%" (report decision) and "52%" (next action). The report says "Scenario check 52/100" while the result says the scenario check *raised* the score by 3. (M-13) | Use one confidence value, in one format (a word plus a percentage), everywhere, and label the scenario number as what it is. | Deferred: the result says "Medium confidence" and the report says "64%" ([after/05-results.png](docs/ux-review/after/05-results.png), [after/06-report.png](docs/ux-review/after/06-report.png)). Using one value everywhere means deciding which of the report's confidence figures is the real one, a scoring decision outside these UX rounds. |
| UX-15 | Prototype workshop | cluttered layout | docs/ux-review/before/07-workshop.png, docs/ux-review/before/07b-workshop-advanced.png ("Build roadmap generated." and the "Generate a build roadmap to …" panels are further down; they were read as page text) | High | The page is about 8,700 px tall with around 20 action buttons near the top (Check feasibility, Redo with AI, Try a simulation, Create build plan, Executive PDF, Executive reel bundle, Business pack, RFQ pack, …). The only filled button is "Check feasibility", which re-runs a check the user has just finished, and the shaded "Prototype pack" and "Business pack" compete with it, so the next step for this idea is not the one that stands out. It says "Build roadmap generated." while six panels below still say "Generate a build roadmap to …". (H-7, H-9) | Keep one primary action (the next step for this idea) and group the rest under "More". Fold the advanced panels by default. Fix the status so "generated" and the panels agree. | Deferred: partly fixed. the roadmap contradiction is fixed. After "Create build plan", the workshop and the full report reload the run's newest report, and the report opened from the workshop shows all four plan sections filled ("Executive brief: Funding ask and 3 slides", "Hiring plan & burn: 3 phases of hiring, monthly burn") with no "Not generated yet" left ([after/06e-report-after-plan.png](docs/ux-review/after/06e-report-after-plan.png); before a plan: [after/06c-report-not-generated.png](docs/ux-review/after/06c-report-not-generated.png)). The workshop is about 3,800 px instead of 8,700, with exports and tools grouped ([after/07-workshop.png](docs/ux-review/after/07-workshop.png)), but four filled buttons are still visible ("Go to the build plan", "Check feasibility", "Save name" under "Rename project", "Open full report"): which one is the next step depends on where the idea is, and that rule was left for a later round. |
| UX-16 | Full report | cluttered layout | docs/ux-review/before/06-report.png | Medium | The same next step ("Define the minimum viable prototype (MVP) scope for …") appears three times on one screen, and "Top risk" appears twice. (M-14) | Show each fact once in the summary cards; remove the copies in the overview. | Fixed: the next step appears once on the report ("Do this next") and "Top risk" is no longer repeated in the visible text ([after/06-report.png](docs/ux-review/after/06-report.png)). |
| UX-17 | Full report | lost | docs/ux-review/before/06-report.png (no banner) vs docs/ux-review/before/05-results.png (banner) | Medium | The report has no demo-mode banner, unlike the result page, so a sample can be read or shared as a real assessment. (M-15) | Reuse the result page's amber "sample result" banner on the report and in every export. | Deferred: the report still has no demo-mode banner; only the verdict line says "Sample verdict from demo mode" ([after/06-report.png](docs/ux-review/after/06-report.png)). The fix asks for the banner on the report and in every export; the PDF and bundle exports are built in apps/desktop-main, so a banner on the page alone would leave the exports unmarked. |
| UX-18 | Result, report | confusing label | docs/ux-review/before/08-export.png ("ID: mock-self-watering-planter-…"), docs/ux-review/before/06-report.png | Low | Internal names leak: "last run with Mock (offline)", "Engine: Primitive", "ID: mock-self-watering-planter-…", and "Technology readiness Level 3 of 9 — proof of concept" with nothing on what the scale means. (M-12, L-7, L-9) | Replace with the user's words ("sample run", "simple box model") and add a one-line explanation of readiness level. | Deferred: partly fixed. "Level 3 of 9 — proof of concept" now has the line "The scale runs from 1 (an idea on paper) to 9 (proven in real use)." under it ([after/05c-results-buildable.png](docs/ux-review/after/05c-results-buildable.png)). "last run with Mock (offline)" (same screenshot) and "Primitive model, 2 files" on the report ([after/06d-report-internal-names.png](docs/ux-review/after/06d-report-internal-names.png)) remain: the provider name and the 3D engine name are written into the saved data by apps/desktop-main (simulation-manager.ts, pipeline.ts), so renaming them consistently means changing them there. |
| UX-19 | Result | confusing label | docs/ux-review/before/05-results.png ("6:12 PM") vs docs/ux-review/before/08b-export-pdf-browser.png ("6:13 PM") | Low | The "Analysed" time moved from 6:12 PM to 6:13 PM between visits with no re-run (cause not checked). (L-8) | Show the run's finish time, not a time that changes on later reads or saves. | Fixed: "Analysed" now shows when the run finished, not when a report was last saved. In the browser check the run ended at 7:43 PM and opening the workshop saved a newer report at 7:44 PM; the result still says "Analysed Dec 17, 2026, 7:43 PM" ([after/05-results.png](docs/ux-review/after/05-results.png)), while the full report shows the newer report, "Generated Dec 17, 2026, 7:44 PM" ([after/06-report.png](docs/ux-review/after/06-report.png)). |

Known limitation (item 4): a saved report with no overall or technical reason can lead with the idea title ("Feasibility assessment of …") or "Score N/100." as its one-line takeaway.

### J4. Export

| ID | Screen | Symptom | Evidence | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|---|
| UX-20 | Result → Export PDF | lost | docs/ux-review/before/08b-export-pdf-browser.png | High | The main Export PDF button fails in the browser with "PDF export needs the desktop app. In the browser version, open the full report and print it instead." The button is offered anyway. (H-12) | In the browser build, make the button open the report's print view (`window.print()` with a print stylesheet) instead of failing, or replace it with **Print / Save as PDF**. | Fixed: in the browser the result's button is now "Print / Save as PDF". It opens the browser's print window with every fold opened, and the print styles leave out the sidebar, buttons and messages, so the whole result prints as a clean PDF (7 pages for the sample; page 1 is [after/08b-export-pdf-browser.png](docs/ux-review/after/08b-export-pdf-browser.png), from the printed PDF; the button is on [after/05-results.png](docs/ux-review/after/05-results.png)). The desktop app keeps Export PDF. |
| UX-21 | Full report → Export PDF | lost | docs/ux-review/before/06-report.png (the button; the error was read as page text, not saved as a screenshot) | High | The report's Export PDF fails with only "Unable to export PDF.": no reason, no way forward. The message stays on screen after the user moves to another page. (H-12, L-12a) | Same fix as UX-20. Any remaining error should say what happened and what to do, and clear itself when the user leaves the page. | Deferred: partly fixed. In the browser the report's button is now "Print / Save as PDF" too, so it no longer fails there ([after/06-report.png](docs/ux-review/after/06-report.png)). In the desktop app a failure now says "Couldn't create the PDF. Try again; to keep the result meanwhile, use Data (JSON), next to Export PDF at the top of the report." instead of only "Unable to export PDF.". The message still stays when the user moves to another page: error messages stay until dismissed on purpose (src/lib/toast.ts) so that a failure cannot be missed, and clearing them on leaving a page would undo that. |
| UX-22 | Workshop → Run history → View logs → Export JSON | lost | docs/ux-review/before/08-export.png | High | JSON export is only reachable from the workshop's run history, about 8,000 px down and behind "View logs". The file has only `id, projectId, status, startedAt, endedAt, logs, stages`: no verdict, scores, risks or report. It's named `run-<uuid>.json`. (H-10, H-11) | Put one **Export** menu on the result page with "PDF report" and "Data (JSON)". The JSON should hold the brief, verdict, scores, risks, next steps and sources. Name files after the idea and date. | Fixed: the result page and the full report both have "Data (JSON)" next to Export PDF ("Print / Save as PDF" in the browser). The file holds the idea brief as the user saved it (description, target users, where it is used, limits, open questions; if no brief was saved, the idea as Forge understood it), then the verdict with its reasoning, scores, risks, assumptions, next steps and sources. It is named after the idea and date (e.g. self-watering-planter-for-apartment-herbs-2026-12-17.json; in the browser check its description matched the brief word for word). The workshop's per-run file is labelled "Run data (JSON)", says it holds the run's steps and messages, and points to the result's exports ([after/08-export.png](docs/ux-review/after/08-export.png), [after/06-report.png](docs/ux-review/after/06-report.png)). |
| UX-23 | Run logs → Export PDF | confusing label | docs/ux-review/before/08-export.png | Medium | This Export PDF does download, but the file is a 2-page technical log (UUIDs, ISO timestamps, stage codes, "(mock mode)") with no verdict or findings. The confirmation says "PDF exported as run-<uuid>.pdf" without saying where. (M-18) | Label it **Download run log (PDF)** so it isn't mistaken for the report, and say where the file went ("Saved to Downloads"). | Fixed: the run export now reads "Run log (PDF)" with "Steps and messages from this run, ready to share" under it ([after/08-export.png](docs/ux-review/after/08-export.png)), and the message says where the file went: "Saved run-….pdf to your browser's Downloads folder." in the browser (checked in Chrome). The desktop app says "Choose where to save run-….pdf in the window that opens." (not checked in the desktop app). |
| UX-24 | Full report → Exports tab | lost | docs/ux-review/before/06-report.png ("Choose export folder" and the Exports tab) | Low | The tab says "Export bundles — No bundles exported yet."; the Zip/Folder bundle choice only appears after "Show all detail", and "Choose export folder" means nothing in a browser. (L-9, L-11) | Always show the bundle export control on this tab. Hide "Choose export folder" in the browser build. | Deferred: partly fixed. "Choose export folder" is hidden in the browser, where it cannot choose a folder. The Exports tab no longer says only "No bundles exported yet.": in the desktop app it has a "Show bundle options" button that switches to all detail and opens More exports at the bundle control; in the browser it says "Bundles hold PDFs, which only the desktop app can make. In the browser, use Print / Save as PDF or Data (JSON) at the top of the report." ([after/06b-report-exports.png](docs/ux-review/after/06b-report-exports.png)). The control itself is not repeated on the tab, because the report keeps one control per export (the exportAndNav test checks every export handler is wired once). In the browser, Export bundle under More exports still fails, because a bundle's PDFs come from the desktop app's PDF engine; it now says "Bundles hold PDFs, which only the desktop app can make. In the browser, use Print / Save as PDF or Data (JSON) at the top of the report." instead of the browser adapter's "Open the full report and print it from your browser instead", which was shown to someone already on the full report. |
| UX-25 | Workshop → Export PDF | lost | None in before/: found by the review of 9835623, which pressed Export PDF under "Exports and packs" → Reports in the workshop, in the browser | High | The workshop's own Export PDF fails in the browser with only "Unable to export PDF.": the UX-20 and UX-21 problem at a third place. | Same fix as UX-20: in the browser, print through the same helper. | Fixed: in the browser the button reads "Print / Save as PDF" and opens the print window through the same helper as the result and the report, with every fold opened while printing and closed again after; for the sample it printed 20 pages with no error. It prints the page it is on, the workshop; the report prints from its own button. The desktop app keeps Export PDF ([after/07c-workshop-print.png](docs/ux-review/after/07c-workshop-print.png)). |
| UX-26 | Full report and workshop → PDF packs | lost | None in before/: found by the review of d67dda4, which pressed each pack in the browser | Medium | In the browser, Executive PDF, Executive brief with images (zip), Pitch pack, Compliance pack and the workshop's Business pack fail: with only "Unable to export …", with the browser adapter's "Open the full report and print it" (shown to someone already there), or, for the report's Compliance pack, with a message in another tab. | In the browser, say at once that the pack needs the desktop app and what to use instead. | Deferred: partly fixed. In the browser each of these now says at once, for example, "The pitch pack needs the desktop app, which makes its PDFs. In the browser, use Print / Save as PDF or Data (JSON) instead." ([after/07d-workshop-pdf-packs.png](docs/ux-review/after/07d-workshop-pdf-packs.png)); checked on the report and the workshop in Chrome. The packs still cannot be made in the browser: Executive PDF, Executive brief with images, Pitch pack and Compliance pack are made by apps/desktop-main through renderPdf (ipc.ts:818), which calls Electron's printToPDF (ipc.ts:832), and the browser adapter's printToPDF rejects (apps/web/src/shims/electron.ts:121); calling each export in the browser returned that error. Business pack includes the Compliance pack. Making them in the browser means changing apps/desktop-main or apps/web, which these rounds keep unchanged. The desktop app still makes them as before (not checked in the desktop app). |

## Design principles

The fixes above follow nine principles. Each one is backed by the source in brackets (numbered as in
[Sources](#sources)):

| Principle | Means in Forge | Problems |
|---|---|---|
| **Answer first, detail on request** [S1, S2] | Verdict and one plain answer per question at the top; sub-scores, logs and advanced tools behind a "How this was calculated" or "More" control, at most two levels deep. | UX-09, UX-11, UX-12, UX-15, UX-22, UX-24 |
| **One primary action per screen** [S4, S5, S3] | A single high-emphasis button for the next step (demo mode on first launch, the next action in the workshop, one Export menu on the result page); everything else visibly secondary. | UX-02, UX-15, UX-16, UX-22 |
| **Each number says what it means, and there is one number per question** [S14, S15, S13] | Like a dashboard, the result communicates the critical answer first and isn't an expansive view of every calculation. Each score heading states its message ("Buildable: fair, 72/100"), not just a label. One question gets one number; supporting figures sit in labelled detail. Where a share of trials matters, it can be put in everyday terms ("about 9 in 20 trials met every target"). | UX-09, UX-11, UX-12, UX-14 |
| **Plain English, with any technical term explained** [S12, S13, S10] | Everyday words, short sentences, the most important information first. Keep a technical term only when it is needed and explain it the first time (readiness level, prototype). Spell out abbreviations such as FTO on first use. Write percentages one way, with a % sign. | UX-07, UX-11, UX-14, UX-18 |
| **Say what the system is doing** [S9] | Show when a run is in progress and how long it takes, why a step was skipped, where a file was saved, whether a result is a sample, and the real time of a run. | UX-05, UX-06, UX-08, UX-10, UX-17, UX-19, UX-23 |
| **One word and one number for one thing** [S6] | "Demo", never "mock"; one confidence value in one format; two different exports never share a label. | UX-07, UX-09, UX-14, UX-23 |
| **Users' words, not ours** [S10] | No "Parsing", "FTO", "Primitive", "judgement −10 / 0" or IDs; labels say what happens next ("Next: review details"); examples match the idea. | UX-03, UX-04, UX-07, UX-11, UX-18 |
| **Errors and empty states lead somewhere** [S7, S8] | An error says what happened and what to do, near where it happened. An empty section shows the button that fills it, or is hidden. | UX-13, UX-20, UX-21, UX-24, UX-25, UX-26 |
| **Explain at the moment it matters** [S11] | Show the disclaimer when the user starts their own analysis, not before they have done anything. | UX-01, UX-02 |

## Sources

Each page below was opened in full; the line under it summarises only what the page itself
says. The problems it supports are listed after.

1. **[S1] Nielsen Norman Group, "Progressive Disclosure"** (Jakob Nielsen, 2006):
   https://www.nngroup.com/articles/progressive-disclosure/
   - Defers advanced or rarely used features to a secondary screen, which makes apps easier to learn
     and less error-prone: "Initially, show users only a few of the most important options."
   - Designs that go beyond two disclosure levels "typically have low usability".
   - **Supports:** UX-11 (sub-scores behind "How this was calculated"), UX-15 (one primary action,
     the rest under "More"), UX-22 (export three levels deep in the workshop), UX-24.
2. **[S2] Nielsen Norman Group, "Inverted Pyramid: Writing for Comprehension"** (Amy Schade, 2018):
   https://www.nngroup.com/articles/inverted-pyramid/
   - "Start content with the most important piece of information", which may be the conclusion, so
     readers who stop at any point still get the main point. It starts from the premise that
     users don't read carefully online.
   - **Supports:** UX-09 and UX-11 (one plain answer per question before any breakdown), UX-12 (one
     column in priority order).
3. **[S3] Nielsen Norman Group, "Visual Hierarchy in UX: Definition"** (Kelley Gordon, 2021):
   https://www.nngroup.com/articles/visual-hierarchy-ux-definition/
   - Hierarchy comes from colour and contrast, scale and grouping.
   - An element with more space around it gets more attention, while a group with many elements
     divides attention among them.
   - On scale: "Limit how many elements are big to a maximum of 2".
   - On contrast, in a separate section: "If everything is contrasted, then nothing stands out."
   - **Supports:** UX-12 (empty column next to a crowded one), UX-15 (about 20 buttons, with the filled
     one and the shaded packs competing),
     UX-16 (repeated facts competing).
4. **[S4] Material Design 3, "All buttons"**: https://m3.material.io/components/all-buttons
   - Choose a button by the level of emphasis it provides: "Each screen should contain a single
     prominent button for the primary action."
   - **Supports:** UX-02 (demo mode should be the primary action, not equal to "Skip for now"), UX-15 (no
     single primary action in the workshop), UX-22 (one Export menu as the result page's action).
5. **[S5] Material Design 3, "Buttons — guidelines"**: https://m3.material.io/components/buttons/guidelines
   - Use filled buttons for the most important actions. Buttons "shouldn’t be overused. Too many
     buttons on a screen can disrupt the visual hierarchy."
   - **Supports:** UX-15 (about 20 buttons at the top of the workshop), UX-16.
6. **[S6] Nielsen Norman Group, "Maintain Consistency and Adhere to Standards (Usability Heuristic #4)"**
   (Rachel Krause, 2021): https://www.nngroup.com/articles/consistency-and-standards/
   - "Users should not have to wonder whether different words, situations, or actions mean the same
     thing."
   - **Supports:** UX-07 ("mock" vs "demo"), UX-09 and UX-14 (several numbers for the same question),
     UX-23 (two "Export PDF" buttons that produce very different files).
7. **[S7] Nielsen Norman Group, "Error-Message Guidelines"** (Tim Neusesser & Evan Sunwall, 2023):
   https://www.nngroup.com/articles/error-message-guidelines/
   - Errors must be noticeable and use human-readable language without jargon. "Merely stating the
     problem is also not enough; offer some potential remedies."
   - "Display the error message close to the error's source." (The page does not cover when to clear
     an error.)
   - **Supports:** UX-20 and UX-21 ("Unable to export PDF." gives no cause and no remedy, and it stays on
     another page, away from the button that caused it).
8. **[S8] Nielsen Norman Group, "Designing Empty States in Complex Applications: 3 Guidelines"**
   (Kate Kaplan, 2021): https://www.nngroup.com/articles/empty-state-interface-design/
   - Empty states can communicate system status, offer learning cues, and "Provide direct pathways
     (i.e., links) to getting started with key tasks".
   - **Supports:** UX-13 ("Generate a build roadmap to see …" with no button), UX-24 ("No bundles
     exported yet" with the control hidden).
9. **[S9] Nielsen Norman Group, "Visibility of System Status (Usability Heuristic #1)"**
   (Aurora Harley, 2018): https://www.nngroup.com/articles/visibility-system-status/
   - Systems should keep users informed about what is going on, through appropriate feedback within
     reasonable time.
   - "Sites and apps should clearly communicate to users what the system's state is".
   - **Supports:** UX-05 (a run is never seen in progress), UX-06 (a log that misreports what happened),
     UX-08 (a skipped step with no reason), UX-10 (says the idea gave no targets when it did),
     UX-17 (the report hides that it is a sample), UX-19 (a run time that changes), UX-23 (no word on
     where the file went).
10. **[S10] Nielsen Norman Group, "Match Between the System and the Real World (Usability Heuristic #2)"**
    (Anna Kaley, 2018): https://www.nngroup.com/articles/match-system-real-world/
    - "Systems should speak the users' language with familiar words, phrases, and concepts rather than
      system-oriented terms."
    - "Never assume that users will understand an abbreviation or acronym at first read."
    - **Supports:** UX-03 ("Check this idea" for a step that only reviews), UX-04 (examples unrelated to the
      user's idea), UX-07 ("Parsing", "FTO"), UX-11, UX-18 ("Primitive", "mock-…" IDs).
11. **[S11] Apple Human Interface Guidelines, "Onboarding"**:
    https://developer.apple.com/design/human-interface-guidelines/onboarding (read from the page's
    `.md` version, because the HTML page renders only its title without JavaScript)
    - "Ideally, people can understand your app or game simply by experiencing it, but if onboarding
      is necessary, design a flow that's fast, fun, and optional."
    - "When you have instructional content that refers to a specific area of the interface, display
      these instructions near that area."
    - **Supports:** UX-01 (the disclaimer appears before the user does anything and starts a run they didn't
      ask for; show it at **Start analysis** instead), UX-02.
12. **[S12] GOV.UK, "A to Z style guide"** (Government Digital Service):
    https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/style-guides/a-to-z-style-guide/
    - "All content on GOV.UK should be written in plain English."
    - "Use technical terms where you need to. They’re not jargon." and "The first time you use an
      abbreviation on a page, explain it in full."
    - "Use a % sign for percentages: 50%." (The page's "per cent" entry gives the spelling when the
      word is written out.)
    - **Supports:** UX-07 ("FTO" never spelled out), UX-11 ("1 limit(s)", "judgement −10 / 0"),
      UX-14 (confidence written as "Medium", "64%" and "52%"), UX-18 (technical terms such as
      "Technology readiness Level 3 of 9" with only "proof of concept" to explain the scale).
13. **[S13] GOV.UK, "GOV.UK content principles: conventions and research background"**
    (Government Digital Service, 2013):
    https://www.gov.uk/government/publications/govuk-content-principles-conventions-and-research-background/govuk-content-principles-conventions-and-research-background
    - Plain English is "a set of principles for writing clearly" that helps "both low-literacy and
      high-literacy readers"; it advises short sentences and paragraphs.
    - "The first two paragraphs must state the most important information." Most people "don’t read
      web pages word by word; they scan the page".
    - "Writing 7 out of 10 people rather than 70% can be helpful in some contexts".
    - **Supports:** UX-09 (the answer is buried among competing numbers), UX-11 (raw sub-scores
      before any plain statement), UX-12 (the most important information isn't first in reading
      order), UX-14 (percentages with no plain meaning).
14. **[S14] Nielsen Norman Group, "Dashboards: Making Charts and Graphs Easier to Understand"**
    (Page Laubheimer, 2017): https://www.nngroup.com/articles/dashboards-preattentive/
    - "Dashboards are focused on a single task: communicating critical information", and "dashboards
      are not intended as expansive views of complex data".
    - People compare lengths and 2D positions accurately, so put the most important information in
      linear charts and graphs; "color should not be used to communicate information about
      quantitative values or magnitude".
    - **Supports:** UX-09 (several scores for one question instead of one critical answer), UX-11 (an
      expansive breakdown shown before the answer), UX-12 (the long breakdown column dominates the
      page), UX-14 (three confidence figures competing).
15. **[S15] Government Analysis Function, "Data visualisation: charts"** (Analysis Function Central
    Team, ONS, 2022): https://analysisfunction.civilservice.gov.uk/policy-store/data-visualisation-charts/
    - "The headline title should communicate the headline message of the chart." It also asks: "Am I
      trying to communicate too many messages within one chart?"
    - "All axes, series, sectors and bars used in charts should be clearly labelled so it is clear
      what the graph is showing." and "keep charts as simple as possible"; "a chart is there to tell a
      story not to provide high levels of detail and precision."
    - **Supports:** UX-09 (score headings like "Buildable" and "Can it be built?" that don't state a
      message), UX-11 (labels such as "judgement −10 / 0" that don't say what they show), UX-12 (one
      panel trying to carry many messages), UX-14 (one figure per message).

A fifth page, the Analysis Function's "Top tips for designing dashboards"
(`analysisfunction.civilservice.gov.uk/policy-store/top-tips-for-designing-dashboards/`), returned 404
when fetched and is not used.
