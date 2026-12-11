# Launch checklist

For the owner. Work through it in order; later steps depend on earlier ones.
Related: [MONETIZATION.md](MONETIZATION.md).

## A. Decide and replace placeholders

The GitHub owner, repository name and contact addresses are **already set**:
`github.com/rbhavsar101/forge`, with `support@forge.membrs.ai` and
`security@forge.membrs.ai`. The personal address is deliberately not published
anywhere, so leave `package.json`'s `author` without an `email` field unless you
want yours public. What remains below is yours to decide.

```bash
npm run check:placeholders
```

It exits non-zero while anything below is unset and lists each one with its
file and line. It excludes the test fixtures under
`apps/desktop-main/src/__tests__/`, which contain placeholder strings on
purpose: those tests assert the app treats a template value as unconfigured
rather than as a real setting, so emptying them would remove the check.

No placeholder strings remain in the repository, so `check:placeholders`
currently exits zero. What is left is not a find-and-replace but work that
needs an account or a decision:

| What | Where | Note |
| --- | --- | --- |
| A checkout URL per tier | `site/index.html` | The Personal and Pro buttons are inert spans reading "Not yet on sale". A comment beside each holds the anchor to restore. They are deliberately not links to a placeholder host: such a link renders as a working button and fails at the click |
| `PURCHASE_URL` | `apps/desktop-main/src/licensing/constants.ts` | An empty string, which hides the in-app "buy a licence" button. Point it at a pricing page or storefront when one exists. Compiled into the app, so set it before tagging |
| A sponsor handle, if you want one | `.github/FUNDING.yml` | Entirely commented out, so no button shows. That is the intended state |

### Before taking payment

Open-sourcing the code needs none of this; selling the app does.

- [ ] A checkout flow that issues a licence key (see `docs/MONETIZATION.md`).
- [ ] `PURCHASE_URL` set, and the two landing-page buttons restored to anchors.
- [ ] A privacy notice and terms of sale, written and reviewed, ideally by a
      solicitor. The repository carries neither: earlier drafts were removed
      rather than published half-finished, and are in git history if you want a
      starting point (`git log --diff-filter=D -- docs/PRIVACY.md`).
- [ ] `npm run check:placeholders` still exits zero afterwards.
- [ ] `CHANGELOG.md` 0.3.0 section dated on release.
- [ ] A GitHub repository actually exists at `rbhavsar101/forge`. Until it does,
      the update checker finds nothing and `electron-builder` cannot publish;
      neither fails loudly, so it is easy to miss.
- [ ] The two role mailboxes receive mail. `SECURITY.md` promises a reply, and
      an address that bounces is worse than no address.

## B. Licence keys and store

- [ ] Vendor key pair exists; `node scripts/license.mjs pubkey` matches
      `apps/desktop-main/src/licensing/publicKey.ts`.
- [ ] Private key backed up offline. Confirm it is **not** in the repository:
      `find . -name "*.pem" -not -path "./node_modules/*"` returns nothing.
- [ ] Polar products and checkout links created
      ([MONETIZATION.md](MONETIZATION.md) section 3).
- [ ] `PURCHASE_URL` set.
- [ ] Test purchase made and refunded. Test key issued, pasted into
      **Settings → Licence**, and accepted by a packaged build.
- [ ] Free limit checked on a clean profile: three full analyses run, the
      fourth asks for a licence, demo mode still works, old reports still open.

## C. Scrub the repository before it becomes public

The first push publishes everything in the working tree. Check before
`git add`.

- [ ] No secrets in tracked files:

  ```bash
  grep -rnI -E "sk-[A-Za-z0-9_-]{20,}|sk-ant-|hf_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|BEGIN [A-Z ]*PRIVATE KEY" \
    --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=release --exclude-dir=.venv .
  ```

- [ ] No `.env` files other than `.env.example`; no `*.pem`, `*.p12`, `*.pfx`.
- [ ] No personal projects, real invention text or exported reports in the
      tree. Sample reports must be invented ideas or your own that you are
      happy to disclose.
- [ ] Remove stray files, for example `tools/trellis-adapter/exit`,
      `tools/trellis-adapter/^C` and `tools/trellis-adapter/.sh`.
- [ ] `apps/web/.env.example` describes settings the current code actually
      reads (it still mentions Postgres and NextAuth).
- [ ] Decide whether `docs/hackathon-demo.md` stays public.
- [ ] After `git add`, read `git status` and `git diff --cached --stat` line
      by line. Confirm `node_modules/`, `release/`, `dist/` and `.venv/` are
      absent.

## D. Screenshots, demo and samples

- [x] App icon added (`build/icon.svg` is the source; `build/icon.png` and
      `build/icon.ico` are generated from it, and electron-builder makes the
      macOS `.icns` from the PNG). Replace the SVG and regenerate if you
      commission a proper logo.
- [ ] Four screenshots saved as `docs/screenshots/home.png`, `result.png`,
      `report.png`, `analysis.png`. Use the demo project or an invented idea.
      Same window size for all; about 1600 px wide.
- [ ] **Copy the same four PNGs into `site/screenshots/`.** The landing page
      loads `./screenshots/*.png`; GitHub Pages serves only the `site/`
      folder, so `../docs/screenshots/` would not resolve there.
- [ ] Record a 20–30 second demo GIF or MP4: type an idea → stages running →
      verdict → export. No narration needed. Keep it under about 8 MB so it
      loads in the README, and add it below the hero screenshot.
- [ ] Publish 3–5 sample reports (PDF) for clearly different invented ideas,
      for example a consumer gadget, a mechanical tool, and an
      energy or sensor device. Put them in `docs/samples/` or attach them to
      the release, and link them from the README and the landing page. Include
      at least one "Hold" or "No-go" so the tool is seen to say no.
- [ ] State on each sample which model produced it.

## E. First push

- [ ] Create the empty GitHub repository (no README, no licence).
- [ ] Locally:

  ```bash
  git init -b main
  git add .
  git status            # read it
  git commit -m "Forge 0.2.0: first public source-available release"
  git remote add origin git@github.com:rbhavsar101/forge.git
  git push -u origin main
  ```

- [ ] CI workflow is green on `main`.
- [ ] Repository settings: description, website URL, topics (`electron`,
      `local-first`, `hardware`, `prior-art`, `feasibility`,
      `source-available`). Do not add an `open-source` topic.
- [ ] Enable **private vulnerability reporting** (Settings → Code security).
- [ ] Enable Issues; enable Discussions only if you will answer them.
- [ ] Settings → Pages → Source: **GitHub Actions**. Run the "Pages"
      workflow and check the live site, including images and every link.
- [ ] Settings → Actions → General → Workflow permissions: allow read and
      write, so the release workflow can create a draft release.

## F. Code signing

Decide per platform. Signing secrets are optional: the release workflow
builds unsigned installers when they are absent.

**macOS** (recommended before launch)

- [ ] Join the Apple Developer Program ($99 per year).
- [ ] Create a "Developer ID Application" certificate; export it as `.p12`.
- [ ] Add repository secrets: `MAC_CSC_LINK` (base64 of the `.p12`),
      `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
      `APPLE_TEAM_ID`.
- [ ] On a tagged build, confirm the DMG opens on a clean Mac with no
      Gatekeeper warning (signed **and** notarised).
- [ ] If you ship unsigned instead, say so in the release notes and document
      the workaround: right-click → Open, or
      `xattr -dr com.apple.quarantine /Applications/Forge.app`.
      Expect a large share of Mac users to give up at that point.

**Windows** (pragmatic plan: unsigned at first)

- [ ] Ship unsigned. Keep the SmartScreen instructions in the README and on
      the landing page: **More info → Run anyway**.
- [ ] Publish SHA-256 checksums of the installers in the release notes.
- [ ] After first sales, buy an OV code-signing certificate (roughly
      $130–510 per year). Azure's low-cost signing service is not available
      to UK individuals. Certificates are now issued on hardware tokens or
      cloud HSMs, so check that the one you buy can sign from CI before you
      pay; if it can export a `.pfx`, set `WIN_CSC_LINK` and
      `WIN_CSC_KEY_PASSWORD`, otherwise sign on your own machine.
- [ ] SmartScreen reputation builds with downloads even when signed with an
      OV certificate, so warnings can persist for a while.

**Linux**

- [ ] AppImage needs no signing. Publish its checksum.

## G. Create the release

- [ ] `package.json` version is `0.2.0` and matches the changelog.
- [ ] Tag and push:

  ```bash
  git tag v0.2.0
  git push origin v0.2.0
  ```

- [ ] The "Release" workflow builds Windows, macOS and Linux and creates a
      **draft** GitHub Release with the installers.
- [ ] Download each installer and test on a clean machine or VM: install,
      run demo mode, run one real analysis, export a PDF, enter a licence key.
- [ ] Write the release notes: what it is, signing status per platform,
      checksums, known limits. Then publish the draft.
- [ ] Check that `…/releases/latest` in the README and site resolves.

## H. Launch week

Post in one place at a time, a day or two apart, so you can answer comments
and fix what the first audience finds.

### Day 1: Show HN

- [ ] Post on a weekday morning, US Eastern time. Link to the repository.
- [ ] Title:

  > Show HN: Local-first feasibility and prior-art checks for hardware ideas (source-available)

- [ ] First comment, posted by you straight away (edit to be true on the day):

  > Hi HN, I'm Rahul. I built Forge because I kept wanting a quick,
  > honest first pass on hardware ideas before paying for a patent search or
  > ordering parts, and I didn't want to paste an unfiled idea into a hosted
  > tool.
  >
  > It's an Electron desktop app. You describe an idea; it runs a staged
  > analysis (technical feasibility, novelty screening, scoring, risks,
  > prototype plan, BOM, a rough CAD/STL, scenario exploration) and gives a
  > go / hold / no-go with the reasoning, exportable as a PDF. Everything is
  > stored in local SQLite. There's no account and no telemetry. The only
  > network calls are to the AI provider you configure: Codex sign-in, an
  > OpenAI or Anthropic API key, or a local OpenAI-compatible gateway. Demo
  > mode runs offline with mock output.
  >
  > Things it is not: a patent search, legal advice, or validated simulation.
  > The "simulation" stage is model-driven scenario exploration unless you
  > plug in an external engine, and prior-art grounding needs a patent search
  > API key you supply; otherwise the novelty stage is the model's own
  > reasoning and the report says so. Small local models give weaker results.
  >
  > Licence: source-available under FSL-1.1-MIT (converts to MIT after two
  > years), not open source. Free tier is 3 full analyses plus unlimited demo
  > mode; after that it's a one-time £39/£129, no subscription since you bring
  > your own model. You can also build it from source for your own use. The
  > standalone agent skill in the repo is MIT.
  >
  > Windows builds aren't code-signed yet, so you'll see SmartScreen.
  >
  > I'd most like feedback on where the analysis is wrong or overconfident,
  > and on what a hardware engineer would want in the report that isn't there.

- [ ] Stay online for several hours. Answer every question plainly. Concede
      valid criticism. Do not ask anyone to upvote.
- [ ] Expect the licence to be challenged. Answer once, factually: it is
      source-available, here is why, here is the MIT conversion date.

### Day 2–3: Reddit

Each subreddit has its own self-promotion rules, and many ban or restrict
it. **Read the rules and the wiki of each one, and message the moderators if
unsure, before posting.** Write a separate post for each; do not cross-post
the same text.

- [ ] Candidates to evaluate: r/SideProject, r/hwstartups, r/inventors,
      r/AskEngineers (likely questions only), r/3Dprinting, r/Entrepreneur,
      r/selfhosted and r/LocalLLaMA (lead with the local-model path).
- [ ] Lead with something useful to that community: a sample report, a
      teardown of one analysis, what the local-model results look like. Put
      the link second.
- [ ] Disclose that you are the author.

### Day 4–5: Product Hunt

- [ ] Prepare: tagline (60 characters or fewer), description, 4–6 gallery
      images, the demo GIF, a first comment similar to the HN one, and a
      maker profile.
- [ ] Schedule the launch for 00:01 Pacific time.
- [ ] Be available that day to answer comments.
- [ ] Do not offer incentives for votes.

### All week: the MIT skill as top of funnel

- [ ] `skills/feasibility-rnd` works without the app and is MIT licensed.
      Share it where agent skills are listed and discussed, with a short
      example of its output.
- [ ] Check that the skill's own documentation links back to the repository
      ("For the full desktop workflow with reports, BOM and CAD, see
      Forge"). Add that line if it is missing.
- [ ] Write one short post: "How I structure a feasibility decision: evidence,
      assumption, inference", based on
      `skills/feasibility-rnd/references/decision-framework.md`.

### Also

- [ ] One longer write-up on your own site or blog: why local-first matters
      for unfiled inventions, with a sample report.
- [ ] Reply to every support email within a day during launch week.
- [ ] Fix and ship a point release quickly if launch feedback finds a real
      bug. Tag `v0.2.1`; the workflow does the rest.

## I. After launch

- [ ] Record the numbers listed in [MONETIZATION.md](MONETIZATION.md)
      section 8 at the end of week one, then weekly.
- [ ] Add the questions you were asked most to the README and the site FAQ.
- [ ] Buy the Windows certificate once sales cover it.
- [ ] Review the price only after you have enough checkout visits to judge.
