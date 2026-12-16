# Forge UX review: create → analyse → read results → export

Review of the browser build on `lily/team-1804353db-2`, done from the point of view of a
first-time, non-expert user in demo mode. Evidence (screenshots and raw notes) is in
[`docs/ux-review/before/`](docs/ux-review/before/NOTES.md); the IDs in brackets, such as
(H-4), point to the matching entry in those notes.

**Scope.** This pass covers the core loop: create a project, run the analysis, read the
results and report, and export. Setup, settings and the workshop are only included where they
sit on that path. The rest of their problems are listed at the end and stay in the notes for a later
pass.

**Symptoms.** Each problem has one main symptom:
- **lost**: the user can't tell where they are, what happens next, or how to finish.
- **too much text**: more words or numbers than the decision needs.
- **confusing label**: a word, name or number that means something different from what it says, or
  disagrees with another one.
- **cluttered layout**: too many things competing for attention, or space used badly.

**Severity.**
- **High**: blocks the task or seriously misleads.
- **Medium**: slows the user down or confuses them.
- **Low**: polish.

**Status.** Every item is `open`; nothing has been changed yet.

## Summary

| Stage | High | Medium | Low |
|---|---|---|---|
| Create a project | 1 | 2 | 1 |
| Run the analysis | 0 | 3 | 1 |
| Read results and report | 4 | 5 | 2 |
| Export | 3 | 1 | 1 |
| **Total** | **8** | **11** | **5** |

The worst problems: export doesn't work in the browser (UX-20, UX-21, UX-22), the result
shows numbers that contradict each other (UX-09, UX-10), and the report and workshop are
full of dead ends and equally loud buttons (UX-13, UX-15).

---

## 1. Create a project

| ID | Screen | Symptom | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|
| UX-01 | First launch → demo-mode dialog | lost | High | Choosing "Try demo mode first" opens "Before your first analysis" at once. Its button, "I understand — start analysis", starts analysing the built-in "Solar cold-chain monitor demo", an idea the user never created or chose, and lands them on its finished run. (H-3) | Show the disclaimer only when the user presses **Start analysis** on their own idea, and keep the button label honest ("I understand"). After choosing demo mode, land on the home page with the demo idea listed as an example the user can open. | open |
| UX-02 | First launch | lost | Medium | The first screen asks the user to pick an AI provider and billing model before saying what Forge does. Demo mode, the right path for a newcomer, is a secondary button with the same weight as "Skip for now". (H-1, M-2) | Start with one sentence on what Forge does and a primary **Try it with sample data** button. Put the provider choice second, under "Connect your own AI". | open |
| UX-03 | Home → "Check this idea" | confusing label | Medium | "Check this idea" doesn't check anything; it opens a review step, and the real start is a second button, "Start analysis". (M-6) | Rename it to **Next: review details** (or similar) so the two-step flow is expected. | open |
| UX-04 | Review your idea → Add detail | confusing label | Low | The placeholders are fixed cycling examples ("Commuter cyclists in cities…"), so they don't match the example the user picked, such as a herb planter. (L-4) | Use neutral placeholders, or ones that match the chosen example chip. | open |

## 2. Run the analysis

| ID | Screen | Symptom | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|
| UX-05 | Progress | lost | Medium | In demo mode a run takes about 20 ms, so the progress screen is never seen running and the user doesn't learn what a real run looks like or how long it takes. (M-7) | Pace demo runs (about 1 second per step) and show an estimated time for a real run ("usually 3–10 minutes with your AI"). | open |
| UX-06 | Progress → Activity log | confusing label | Medium | The live log repeats each entry, and how often varies: 2× on the demo project and 4× on the planter idea, even after a reload. The saved log has no duplicates. The user sees a log that looks broken. (M-8) | Remove the duplicates in the live log (it looks like the update listener is attached more than once) so it matches the saved log. | open |
| UX-07 | Progress → Activity log | confusing label | Medium | Log lines use internal names: "Started Parsing", "Novelty and FTO assessment", "Mock evidence generated", and "(mock mode)" next to "(demo mode)". (M-9) | Use the step names from the progress list ("Understanding your idea", …), replace "mock" with "demo" everywhere visible, and spell out FTO or drop it. | open |
| UX-08 | Progress | lost | Low | "Real-world simulations — Skipped" gives no reason; the reason is only in the log. (L-6) | Show the reason inline under the step: "Needs a connected AI. Demo mode skips it." | open |

## 3. Read results and report

| ID | Screen | Symptom | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|
| UX-09 | Result | confusing label | High | The page shows numbers that contradict each other: "Buildable 72/100" vs "Can it be built? 52/100", an overall score of 75 next to "How much was actually checked? 26/100", and "Medium confidence". The user can't tell which number to trust. (H-4) | Pick one number per question and say where it comes from. Give the second calculation a different name ("Simulation pass rate 45%") or show it only in the expanded detail. Say plainly that a low "checked" score lowers confidence. | open |
| UX-10 | Result | confusing label | High | The demo targets ignore what the user typed. The idea says "under £25… a year on one coin cell"; the result says the app chose "under £15, six months on one charge" "because the idea does not give one", and names "monitors" for a planter. (H-5) | In demo mode, either build the sample targets from the limits in the brief, or say so up front: "Sample targets, not taken from your description". Never say "the idea does not give one" when it does. | open |
| UX-11 | Result | too much text | Medium | The scoring breakdown shows raw internals: "requirement satisfaction 20.3 / 45", "adjacent prior art judgement −10 / 0", "labs that returned a result judgement 0 / 40", "1 limit(s)", "Go from 78 · Hold from 55". (M-10) | Lead with the plain answer per question (one line each). Move the sub-scores into a collapsed "How this was calculated" section, and write "1 limit", not "1 limit(s)". | open |
| UX-12 | Result | cluttered layout | Medium | The page is about 3,300 px tall in two columns; the left column ends early and leaves a large empty area beside the long "Numerical tests" column. (M-11) | Use one reading column in priority order: verdict, what to settle first, risks, then the detail. Or balance the columns so the long panel spans the full width. | open |
| UX-13 | Full report | lost | High | Four sections are dead ends: "Executive brief / Competitive intelligence / Scenario analysis / Hiring plan & burn — Generate a build roadmap to see …", with no button to do that here. "Hiring plan & burn" is irrelevant for a small product idea. (H-6) | Hide sections that have no data. Where the data can be generated, put the action in the empty state ("Create build roadmap" button). Show business-only sections only when they apply. | open |
| UX-14 | Full report | confusing label | Medium | There are three confidence figures: "Medium" (result), "64%" (report decision) and "52%" (next action). The report says "Scenario check 52/100" while the result says the scenario check *raised* the score by 3. (M-13) | Use one confidence value, in one format (word plus percentage), everywhere, and label the scenario number as what it is. | open |
| UX-15 | Prototype workshop | cluttered layout | High | The page is about 8,700 px tall with around 20 equally weighted buttons at the top (Check feasibility, Redo with AI, Try a simulation, Create build plan, Executive PDF, Executive reel bundle, Business pack, RFQ pack, …) and no clear next step. It says "Build roadmap generated." while six panels below still say "Generate a build roadmap to …". (H-7, H-9) | Keep one primary action (the next step for this idea) and group the rest under "More". Fold the advanced panels by default. Fix the status so "generated" and the panels agree. | open |
| UX-16 | Full report | cluttered layout | Medium | The same next step ("Define the minimum viable prototype (MVP) scope for …") appears three times on one screen, and "Top risk" appears twice. (M-14) | Show each fact once in the summary cards; remove the copies in the overview. | open |
| UX-17 | Full report | lost | Medium | The report has no demo-mode banner, unlike the result page, so a sample can be read or shared as a real assessment. (M-15) | Reuse the result page's amber "sample result" banner on the report and in every export. | open |
| UX-18 | Result, report | confusing label | Low | Internal names leak: "last run with Mock (offline)", "Engine: Primitive", "ID: mock-self-watering-planter-…", "Technology readiness Level 3 of 9" with no explanation. (M-12, L-7, L-9) | Replace with user words ("sample run", "simple box model") and add a one-line tooltip for readiness level. | open |
| UX-19 | Result | confusing label | Low | The "Analysed" time moved from 6:12 PM to 6:13 PM between visits with no re-run (cause not checked). (L-8) | Show the run's finish time, not a time that changes on later reads or saves. | open |

## 4. Export

| ID | Screen | Symptom | Severity | Problem | Fix | Status |
|---|---|---|---|---|---|---|
| UX-20 | Result → Export PDF | lost | High | The main Export PDF button fails in the browser with "PDF export needs the desktop app. In the browser version, open the full report and print it instead." The button is offered anyway. (H-12) | In the browser build, make the button open the report's print view (`window.print()` with a print stylesheet) instead of failing, or hide it and offer **Print / Save as PDF**. | open |
| UX-21 | Full report → Export PDF | lost | High | The report's Export PDF fails with only "Unable to export PDF.": no reason, no way forward. The message stays on screen after the user moves to another page. (H-12, L-12a) | Same fix as UX-20. Any remaining error should say what happened and what to do, and clear itself when the user leaves the page. | open |
| UX-22 | Workshop → Run history → View logs → Export JSON | lost | High | JSON export is only reachable from the workshop's run history (about 8,000 px down, behind "View logs"). The file has only `id, projectId, status, startedAt, endedAt, logs, stages`: no verdict, scores, risks or report. It's named `run-<uuid>.json`. (H-10, H-11) | Put one **Export** menu on the result page with "PDF report" and "Data (JSON)". The JSON should hold the brief, verdict, scores, risks, next steps and sources. Name files after the idea and date. | open |
| UX-23 | Run logs → Export PDF | confusing label | Medium | This Export PDF does download, but the file is a 2-page technical log (UUIDs, ISO timestamps, stage codes, "(mock mode)") with no verdict or findings. The toast says "PDF exported as run-<uuid>.pdf" without saying where. (M-18) | Label it **Download run log (PDF)** so it isn't mistaken for the report, and say where the file went ("Saved to Downloads"). | open |
| UX-24 | Full report → Exports tab | lost | Low | The tab says "Export bundles — No bundles exported yet."; the Zip/Folder bundle choice only appears after "Show all detail", and "Choose export folder" has no meaning in a browser. (L-9, L-11) | Always show the bundle export control on this tab. Hide "Choose export folder" in the browser build. | open |

---

## Outside this pass (kept in the notes)

These are from the same walkthrough but sit off the core path. They will be reviewed separately:
- Terminal install steps in setup (H-2).
- Duplicate "Look again" controls (M-4).
- Provider names that differ between setup, settings and the workshop (M-16, M-19, M-20).
- Expert GPU and lab-pack options under the Settings "AI connection" tab (H-13, M-21).
- Workshop empty state styled as a red error (M-17).
- Setup's "— done" vs "Nothing found yet" (M-3, not reproduced; re-check before fixing).

## Sources

Each source was looked up for this review. The problems it supports are listed after it.

1. **Nielsen Norman Group, "Progressive Disclosure"** (Jakob Nielsen):
   https://www.nngroup.com/articles/progressive-disclosure/
   - Says to show the few most important options first and defer advanced or rarely used ones to a
     secondary screen, which makes apps easier to learn and less error-prone.
   - Warns against more than two levels of disclosure.
   - **Supports:** UX-11 (fold the sub-scores into "How this was calculated"), UX-15 (one primary action,
     the rest under "More"), UX-24.
2. **Nielsen Norman Group, "Inverted Pyramid: Writing for Comprehension"**:
   https://www.nngroup.com/articles/inverted-pyramid/
   - Says to put the most important information, the conclusion, first, so readers who stop
     early still get the main point; users don't read carefully online.
   - **Supports:** UX-09 and UX-11 (one plain answer per question before any breakdown), UX-12 (one
     column in priority order: verdict, then what to settle, then the detail).
3. **Nielsen Norman Group, "Visual Hierarchy in UX: Definition"**:
   https://www.nngroup.com/articles/visual-hierarchy-ux-definition/
   - Says that elements with more space around them get more attention, and crowded groups split it.
   - **Supports:** UX-12 (empty column next to a crowded one), UX-15 (about 20 buttons of equal weight),
     UX-16 (repeated facts competing).
4. **Material Design 3, "All buttons"** and **"Buttons — guidelines"**:
   https://m3.material.io/components/all-buttons ·
   https://m3.material.io/components/buttons/guidelines
   - Says to choose button types by emphasis, with one prominent high-emphasis button per screen
     for the primary action.
   - **Supports:** UX-02 (demo mode should be the primary action, not equal to "Skip for now"), UX-15 (no
     single primary action in the workshop).
5. **Nielsen Norman Group, "Error-Message Guidelines"** (Neusesser & Sunwall):
   https://www.nngroup.com/articles/error-message-guidelines/
   - Says error messages should be visible, written in human-readable language, describe the problem
     precisely, and offer constructive advice.
   - **Supports:** UX-20 and UX-21 ("Unable to export PDF." gives no cause and no next step; the
     message stays on screen on the wrong page).
6. **Nielsen Norman Group, "Maintain Consistency and Adhere to Standards (Usability Heuristic #4)"**:
   https://www.nngroup.com/articles/consistency-and-standards/
   - Says users shouldn't have to wonder whether different words, situations or actions mean the
     same thing.
   - **Supports:** UX-07 ("mock" vs "demo"), UX-09 and UX-14 (several different numbers for the same
     question), UX-23 (two "Export PDF" buttons that produce very different files).
7. **Nielsen Norman Group, "Designing Empty States in Complex Applications: 3 Guidelines"**
   (Kate Kaplan): https://www.nngroup.com/articles/empty-state-interface-design/
   - Says empty states should show system status, teach what the feature does, and offer a direct path
     to the action.
   - **Supports:** UX-13 and UX-15 ("Generate a build roadmap to see …" with no button), UX-24 ("No
     bundles exported yet" with the control hidden).
8. **Apple Human Interface Guidelines, "Onboarding"**:
   https://developer.apple.com/design/human-interface-guidelines/onboarding
   - Says the best app needs no explanation. If onboarding is needed, it should be fast, fun and
     optional, and help should appear near the part of the interface it is about.
   - **Supports:** UX-01 (the disclaimer appears before the user does anything and starts a run
     they didn't ask for; show it at the moment of **Start analysis** instead), UX-02.
