# Privacy notice (template)

> **TEMPLATE — OWNER MUST REVIEW BEFORE PUBLISHING.**
> This document is a starting draft, not legal advice. It has not been
> reviewed by a lawyer. Have a solicitor check it against UK GDPR, the Data
> Protection Act 2018 and the rules of any other country you sell into before
> you rely on it. Replace every placeholder in `CAPITALS` or `[brackets]`, and
> re-check every statement against the shipped app each time it changes.
>
> Placeholders: `[LEGAL NAME OR TRADING NAME]`, `[BUSINESS ADDRESS]`,
> `support@YOUR_DOMAIN`, `[EFFECTIVE DATE]`, `[MERCHANT OF RECORD]`.

**Effective date:** [EFFECTIVE DATE]
**Who we are:** FeasibilityAI is provided by [LEGAL NAME OR TRADING NAME],
[BUSINESS ADDRESS] ("we", "us"). Contact: `support@YOUR_DOMAIN`.

## Summary

- FeasibilityAI is a desktop application. Your projects and reports are stored
  on your own computer.
- We do not run a server that receives your ideas. We cannot see them.
- The app has no telemetry, analytics or crash reporting.
- The app sends your idea text only to the AI provider and other services that
  you choose and configure.
- Payments are handled by our merchant of record. We never see your card
  details.

## Important warning for inventors

If your invention has not yet been filed as a patent application, be careful
about where you send its details.

- When you run an AI analysis, the text of your idea is sent to the AI
  provider you selected. Depending on that provider's terms and how your
  account is configured, this **may count as disclosure to a third party**,
  and public or non-confidential disclosure before filing can damage or
  destroy patent rights in many countries.
- Consumer chat accounts may allow the provider to use your content to train
  models unless you switch that off.
- **Prefer** an API or business account whose terms keep your inputs
  confidential and do not use them for training, **or** run a local model on
  your own machine so nothing leaves it.
- Demo mode sends nothing anywhere.
- We are not your patent attorney and this is not legal advice. If
  patentability matters to you, speak to a registered patent attorney before
  entering an unfiled invention into any AI service.

## Data stored on your device

The app stores the following locally, in its user-data folder:

| Data | Where |
| --- | --- |
| Projects, drafts, evidence, reports, run logs | A local SQLite database file |
| Generated images, 3D models and exports | The app's media folder, or the folder you choose when exporting |
| Settings and provider API keys | A local configuration file readable only by your user account. Keys are encrypted using your operating system's secure storage where it is available |
| Licence key, and the count of free analyses used | The same local configuration and database |

We have no access to this data. Deleting the app's user-data folder deletes
it. Backing it up is your responsibility.

## Data that leaves your device

The app makes outbound connections only as follows:

| Recipient | What is sent | When |
| --- | --- | --- |
| The AI provider you select (for example OpenAI or Anthropic), or a local model gateway on your own machine | Your idea text, the structured brief, and analysis prompts | When you run an analysis or use an AI-assisted feature |
| A patent search service you configure | A summary of your idea, used as the search query | Only if you enter a patent search API key and address |
| Wikipedia and Crossref (free online research) | Up to three short search phrases the AI writes about your idea (for example "bicycle tyre pressure sensor"). Never the full idea text. They see your IP address, as with any web request | Whenever Online research is not set to "Off" |
| Search engines and the pages they list (built-in web search) | Short search phrases are typed into DuckDuckGo (and, only if that fails, Qwant, Brave Search, Mojeek or Bing) by the app's own research browser, which then opens up to about eight of the listed pages to read them. The idea text itself is never sent. The research browser has its own separate profile, so it never shares cookies or logins with your normal browser, and it cannot download files, open pop-ups, use your camera, microphone or location, or open addresses on your own computer or network. Those sites see your IP address, as with any visit. In the desktop app it is a hidden window of the app; in the browser version it is a windowless copy of Chrome, Edge or Chromium already installed on your computer | When Online research is set to "Built-in web search", which is the setting the app starts with. Switch it to "Off" in Settings → AI connection to stop all lookups |
| Tavily (tavily.com), a web search service | The same short search phrases, with your own Tavily key | Only if you set Online research to "Web search with a key" and save a Tavily key |
| PubChem (pubchem.ncbi.nlm.nih.gov), a US National Institutes of Health chemistry database | The names of up to five chemical compounds your idea depends on (for example "ibuprofen"). Nothing else about the idea. | Only when Online research is on and the idea names specific compounds |
| ChEMBL (ebi.ac.uk), the European Bioinformatics Institute's bioactivity database | The name of a compound the idea depends on. Nothing else. | Only when the new "Real-world simulations" step runs |
| ClinicalTrials.gov (clinicaltrials.gov), the US National Library of Medicine trial registry | The name of a compound and the short name of a condition (for example "ibuprofen" + "migraine"). Nothing else. | Only when the new "Real-world simulations" step runs |
| Open Targets (platform.opentargets.org), the EMBL-EBI / Wellcome / GSK target-disease database | The short name of a disease or condition (for example "migraine"). Nothing else. | Only when the new "Real-world simulations" step runs |
| openFDA (open.fda.gov), the US Food and Drug Administration's open data service | The name of a compound the idea depends on. Nothing else. | Only when the real-world simulations step runs for a drug idea |
| UniProt (rest.uniprot.org), the EMBL-EBI / SIB / PIR protein database | A protein or gene name the idea depends on. Nothing else. | Only when the real-world simulations step runs for a drug or biology idea |
| CrossRef (api.crossref.org), the non-profit scholarly citation registry | A short research phrase the AI writes. Nothing else. | Only when the real-world simulations step runs |
| arXiv (export.arxiv.org), Cornell University's physics/computer-science preprint server | A short research phrase the AI writes. Nothing else. | Only when the real-world simulations step runs |
| EuropePMC (ebi.ac.uk/europepmc), the EMBL-EBI life-sciences literature service | A short research phrase the AI writes. Nothing else. | Only when the real-world simulations step runs |
| World Bank (api.worldbank.org), open development data | A three-letter country code (for example "GBR") and a public indicator code (for example "SP.POP.TOTL"). Nothing else. | Only when the real-world simulations step runs for a business idea |
| SEC EDGAR (efts.sec.gov), the US Securities and Exchange Commission's filings database | A short named term the AI writes (for example "coffee shop SaaS"). Nothing else. | Only when the real-world simulations step runs for a business idea |
| GitHub search API (api.github.com/search/repositories) | A short term the AI writes. No account or sign-in; GitHub sees your IP address, as with any web request. | Only when the real-world simulations step runs for a business or software idea |
| A second AI provider (OpenAI or Anthropic) | The idea summary, the analysis so far and source snippets, for the critical review | Only if you tick "Use a second AI company as the sceptical reviewer" and have saved a key for that provider |
| An image generation service you configure | Image prompts derived from your idea | Only if you enable AI concept images |
| A 3D generation or external simulation service you configure | Prompts, images or parameters for that feature | Only if you configure one |
| GitHub (api.github.com) | An anonymous request for the latest release number of this app. No account, licence, idea or usage data is included; GitHub sees your IP address, as with any web request | Once each time the app starts, unless you switch off "Tell me when a new version is available" in Settings → Privacy & data. Updates are never downloaded or installed automatically |

If you choose Claude sign-in, the app talks only to the Meridian helper on your own computer (127.0.0.1); that helper sends your idea to Anthropic using your Claude Code sign-in. The app never reads or stores the sign-in itself.

The research browser is part of FeasibilityAI. It does not connect to, read from or share anything with any other browser on your computer. In the desktop app it shows its window while it works, so you can see which pages are read; you can switch that off in Settings → AI connection.

Guided setup looks for AI that is already on your computer. It only checks this computer (the local addresses Ollama and LM Studio use, your existing ChatGPT and Claude Code sign-ins, and whether an API key is set in your environment) and contacts no outside service. Testing a connection you choose sends one short message ("Reply with the single word: ready") to that AI and nothing else.

These third parties are independent controllers of whatever you send them.
Their own privacy policies and terms apply. We have no contract with them on
your behalf and no control over how they handle your content.

When you sign in with the Codex CLI, sign-in and credential storage are
handled by that tool. FeasibilityAI reads only a summary of the account status
(such as the account label and plan type) to show you that you are connected.

## Data we do receive

We only receive personal data when you deal with us directly:

| Situation | Data | Purpose and lawful basis |
| --- | --- | --- |
| You buy a licence | Name, email address, country, order details and licence tier, passed to us by [MERCHANT OF RECORD]. We do not receive full card details | To issue and support your licence (performance of a contract); to keep tax and accounting records (legal obligation) |
| You email support | Your email address and whatever you include | To answer you (legitimate interests) |
| You use the public GitHub repository | Whatever you post publicly, under GitHub's own privacy terms | To run the project (legitimate interests) |
| You visit the website | [DESCRIBE: GitHub Pages serves the site and may log IP addresses; the page itself sets no cookies and loads no third-party scripts. Update this if you add analytics.] | — |

Your licence key contains your name and email address, encoded and signed, so
that it can be verified offline. Anyone you give the key to can read them.

## Payments

Purchases are processed by [MERCHANT OF RECORD], who acts as the seller of
record, collects payment and handles VAT or sales tax. Their privacy policy
governs payment data: [LINK].

## Retention

- Order and licence records: kept for as long as the licence is supported and
  for the period tax law requires ([CONFIRM PERIOD WITH ACCOUNTANT — commonly
  around six years in the UK]).
- Support emails: [e.g. up to 24 months after the conversation ends].

## Your rights

Under UK GDPR (and EU GDPR where it applies) you can ask for access to,
correction of, or deletion of the personal data we hold about you, object to
or restrict its use, and ask for a portable copy. Email
`support@YOUR_DOMAIN`. You can also complain to the Information
Commissioner's Office (ico.org.uk) or your local data protection authority.

We cannot action requests about data held only on your computer or by your AI
provider, because we do not have it.

## International transfers

[DESCRIBE: where your email provider and merchant of record store data, and
the transfer safeguards relied on.]

## Children

FeasibilityAI is not directed at children under 16 and we do not knowingly
collect their data.

## Changes

We will update this notice when the app's data handling changes and record
the change in the changelog. The effective date above shows the latest
version.
