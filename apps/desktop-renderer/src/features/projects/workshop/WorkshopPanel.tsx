import React from "react";
import { Details } from "../../common/Details";
import { InfinityLoader } from "../../common/InfinityLoader";
import type { ApiConfig, ConceptImage, EvidenceSnapshot, JobSummary, ParsedIdea, Project, ReportSnapshot } from "../ProjectDetails";

export type WorkshopPanelProps = {
  activeConcept: ConceptImage;
  aiProviderLabel: "Offline demo" | "Codex" | "OpenAI API" | "Anthropic API" | "Meridian";
  aiReady: boolean;
  bomExporting: boolean;
  buildPackMessage: string | null;
  buildPackRunning: boolean;
  buildPlanGenerating: boolean;
  businessPackRunning: boolean;
  canRunAnalysis: boolean;
  canRunSimulation: boolean;
  canViewReport: boolean;
  complianceExporting: boolean;
  conceptError: string | null;
  conceptImages: ConceptImage[];
  conceptLoading: boolean;
  config: ApiConfig;
  configLoading: boolean;
  draftReady: boolean;
  evidence: EvidenceSnapshot[];
  evidenceCount: number;
  evidenceCredibility: { score: number; tier: "high" | "medium" | "low"; rationale: string; } | undefined;
  evidenceLoading: boolean;
  evidenceReady: boolean;
  evidenceTone: "high" | "medium" | "low";
  executiveExporting: boolean;
  executiveMode: boolean;
  executiveReelExporting: boolean;
  formatDate: (value: string | null) => string;
  gaugeStyle: React.CSSProperties;
  handleBusinessPack: () => Promise<void>;
  handleExecutiveExport: () => Promise<void>;
  handleExecutiveReelExport: () => Promise<void>;
  handleExportBom: (format: "csv" | "json") => Promise<void>;
  handleExportCompliancePack: () => Promise<void>;
  handleExportPitchPack: () => Promise<void>;
  handleExportRfqPack: () => Promise<void>;
  handleGenerateBuildPlan: () => Promise<void>;
  handlePrototypePack: () => Promise<void>;
  handleQuickExport: () => Promise<void>;
  handleRegenerateConcepts: () => Promise<void>;
  handleTrellisConvert: () => Promise<void>;
  imageProviderReady: boolean;
  jobs: JobSummary[];
  jobsLoading: boolean;
  latestEvidence: EvidenceSnapshot | null;
  nextStep: string;
  onRunAnalysis: (options: { forceReparse?: boolean | undefined; }) => void;
  onRunSimulation: () => void;
  onViewReport: (target: { projectId: string; jobId?: string | undefined; }) => void;
  openScadLabel: "3D modelling tool ready" | "3D modelling tool not found" | "Checking for the 3D modelling tool";
  openScadStatus: { available: boolean; version?: string | undefined; error?: string | undefined; } | null;
  openScadTitle: string;
  openScadTone: "is-ready" | "is-alert" | "is-muted";
  packBlueprintGenerating: boolean;
  packInfographicGenerating: boolean;
  packPreviewGenerating: boolean;
  packStlExporting: boolean;
  packTrellisConverting: boolean;
  parsedIdea: ParsedIdea | null;
  parsedLoading: boolean;
  pitchPackExporting: boolean;
  project: Project;
  readinessLabel: "All steps done" | "Most steps done" | "Steps remaining";
  report: ReportSnapshot | null;
  reportLoading: boolean;
  reportReady: boolean;
  rfqExporting: boolean;
  riskCount: number;
  riskTone: "high" | "medium" | "low";
  scoreBreakdown: { label: string; value: number; }[];
  scrollToSection: (id: string) => void;
  setActiveConceptId: React.Dispatch<React.SetStateAction<string | null>>;
  setFullscreenImage: React.Dispatch<React.SetStateAction<ConceptImage | null>>;
  setMeshViewerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  simulationConfidence: number | null;
  summarizeText: (text: string, maxSentences?: number) => string;
  topRisk: string;
  trellisConverting: boolean;
  trellisMesh: { path: string; label: string; } | null;
  trellisMessage: string | null;
  verdictLabel: string;
  verdictLine: string;
  verdictScore: number | null;
  verdictTone: "pending" | "yes" | "maybe" | "no";
  wordCount: (value: string) => number;
};

/**
 * The workshop: the verdict, quick actions, exports and build assets, and the concept render.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const WorkshopPanel = ({
  activeConcept, aiProviderLabel, aiReady, bomExporting, buildPackMessage, buildPackRunning,
  buildPlanGenerating, businessPackRunning, canRunAnalysis, canRunSimulation, canViewReport,
  complianceExporting, conceptError, conceptImages, conceptLoading, config, configLoading,
  draftReady, evidence, evidenceCount, evidenceCredibility, evidenceLoading, evidenceReady,
  evidenceTone, executiveExporting, executiveMode, executiveReelExporting, formatDate, gaugeStyle,
  handleBusinessPack, handleExecutiveExport, handleExecutiveReelExport, handleExportBom,
  handleExportCompliancePack, handleExportPitchPack, handleExportRfqPack, handleGenerateBuildPlan,
  handlePrototypePack, handleQuickExport, handleRegenerateConcepts, handleTrellisConvert,
  imageProviderReady, jobs, jobsLoading, latestEvidence, nextStep, onRunAnalysis, onRunSimulation,
  onViewReport, openScadLabel, openScadStatus, openScadTitle, openScadTone, packBlueprintGenerating,
  packInfographicGenerating, packPreviewGenerating, packStlExporting, packTrellisConverting,
  parsedIdea, parsedLoading, pitchPackExporting, project, readinessLabel, report, reportLoading,
  reportReady, rfqExporting, riskCount, riskTone, scoreBreakdown, scrollToSection,
  setActiveConceptId, setFullscreenImage, setMeshViewerOpen, simulationConfidence, summarizeText,
  topRisk, trellisConverting, trellisMesh, trellisMessage, verdictLabel, verdictLine, verdictScore,
  verdictTone, wordCount,
}: WorkshopPanelProps) => (
    <div className="details__panel details__panel--workspace" id="section-workspace">
      <div className="details__workspace-header">
        <h2>Workshop</h2>
      </div>
      <div className="details__workspace-hero">
        <div className={`details__verdict details__verdict--${verdictTone}`}>
          <span>Feasibility verdict</span>
          <strong>{verdictLabel}</strong>
          <div className="details__verdict-score">
            <span>Score</span>
            <strong>{verdictScore !== null ? `${verdictScore}/100` : "--"}</strong>
          </div>
          {report && (
            <Details className="details__fold" label="Why this verdict" hint={`About ${wordCount(verdictLine)} words`}>
              <p>{verdictLine}</p>
            </Details>
          )}
          {!report && <p>{verdictLine}</p>}
          <div className="details__verdict-visuals">
            <div className={`details__gauge ${report ? "" : "is-empty"}`} style={gaugeStyle}>
              <div className="details__gauge-inner">
                <span>Overall</span>
                <strong>{verdictScore !== null ? verdictScore : "--"}</strong>
              </div>
            </div>
            {scoreBreakdown.length === 0 ? (
              <div className="details__bars details__bars--empty">
                Awaiting analysis for breakdown.
              </div>
            ) : (
              <div className="details__bars">
                {scoreBreakdown.map((item) => (
                  <div key={item.label} className="details__bar">
                    <div className="details__bar-label">
                      <span>{item.label}</span>
                      <strong>{item.value}</strong>
                    </div>
                    <div className="details__bar-track">
                      <div
                        className="details__bar-fill"
                        style={{ width: `${item.value}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="details__workspace-side">
          <div className="details__quick-actions">
            <div className="details__action-group" role="group" aria-labelledby="workshop-actions-analyse">
              <h3 className="details__action-heading" id="workshop-actions-analyse">
                Analyse
              </h3>
              <div className="details__action-row">
                <button
                  type="button"
                  className="primary"
                  onClick={() => onRunAnalysis({ forceReparse: false })}
                  disabled={!canRunAnalysis}
                >
                  Check feasibility
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => onRunAnalysis({ forceReparse: true })}
                  disabled={!canRunAnalysis}
                >
                  Redo with AI
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={onRunSimulation}
                  disabled={!canRunSimulation}
                >
                  Try a simulation
                </button>
              </div>
            </div>
            <div className="details__action-group" role="group" aria-labelledby="workshop-actions-plan">
              <h3 className="details__action-heading" id="workshop-actions-plan">
                Plan and report
              </h3>
              <div className="details__action-row">
                <button
                  type="button"
                  className="ghost"
                  onClick={handleGenerateBuildPlan}
                  disabled={!reportReady || buildPlanGenerating}
                >
                  {buildPlanGenerating ? "Preparing..." : "Create build plan"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={!canViewReport}
                  onClick={() => {
                    if (report) {
                      onViewReport({ projectId: report.projectId, jobId: report.jobId });
                    }
                  }}
                >
                  Open report
                </button>
              </div>
            </div>
          </div>
          <div id="section-build-pack">
          <Details
            className="details__fold"
            label="Exports and packs"
            hint="PDF reports, prototype and business packs, parts list"
          >
          <div className="details__build-pack">
            <div className="details__action-group" role="group" aria-labelledby="workshop-exports-reports">
              <h3 className="details__action-heading" id="workshop-exports-reports">
                Reports
              </h3>
              <div className="details__action-row">
              <button
                type="button"
                className="ghost"
                disabled={!canViewReport}
                onClick={handleQuickExport}
              >
                Export PDF
              </button>
              <button
                type="button"
                className="ghost"
                disabled={!canViewReport || executiveExporting}
                onClick={handleExecutiveExport}
              >
                {executiveExporting ? "Exporting..." : "Executive PDF"}
              </button>
              <button
                type="button"
                className="ghost"
                disabled={!canViewReport || executiveReelExporting}
                onClick={handleExecutiveReelExport}
                title="Executive reel bundle: the executive PDF and its images in one zip"
              >
                {executiveReelExporting ? "Exporting..." : "Executive brief with images (zip)"}
              </button>
              </div>
            </div>
            <div className="details__build-header">
              <div>
                <span className="details__kicker">Prototype pack</span>
                <h3>Build assets</h3>
              </div>
              <div className="details__build-badges">
                <span className={`details__chip ${openScadTone}`} title={openScadTitle}>{openScadLabel}</span>
                <span
                  className={`details__chip ${
                    reportReady ? "is-ready" : "is-alert"
                  }`}
                >
                  {reportReady ? "Report linked" : "Report needed"}
                </span>
              </div>
            </div>
            <p className="details__muted">
              Makes the drawing, 3D preview, 3D print file, parts list and
              results image in one go.
            </p>
            <div
              className="details__build-hint"
              title="Blueprint (SVG), 3D preview (PNG), STL export, BOM CSV/JSON, simulation infographic, RFQ pack, compliance pack."
            >
              Includes: drawing, 3D preview, 3D print file, parts list, results image, supplier quote pack, compliance pack.
            </div>
            <div className="details__build-actions">
              <button
                type="button"
                className="secondary"
                onClick={handlePrototypePack}
                disabled={!reportReady || buildPackRunning}
              >
                {buildPackRunning ? "Generating..." : "Prototype pack"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={handleBusinessPack}
                disabled={!reportReady || businessPackRunning}
              >
                {businessPackRunning ? "Building..." : "Business pack"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleGenerateBuildPlan}
                disabled={!reportReady || buildPlanGenerating}
              >
                {buildPlanGenerating ? "Building..." : "Build roadmap"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleExportPitchPack}
                disabled={!reportReady || pitchPackExporting}
              >
                {pitchPackExporting ? "Exporting..." : "Export pitch pack"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleExportCompliancePack}
                disabled={!reportReady || complianceExporting}
              >
                {complianceExporting ? "Exporting..." : "Export compliance pack"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleExportRfqPack}
                disabled={!reportReady || rfqExporting}
                title="Request for quotation (RFQ) pack"
              >
                {rfqExporting ? "Exporting..." : "Supplier quote pack"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => handleExportBom("csv")}
                disabled={!reportReady || bomExporting}
                title="Bill of materials (BOM) as CSV"
              >
                {bomExporting ? "Exporting..." : "Parts list (CSV)"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => handleExportBom("json")}
                disabled={!reportReady || bomExporting}
                title="Bill of materials (BOM) as JSON"
              >
                Parts list (JSON)
              </button>
            </div>
            <div className="details__build-status">
              <div
                className={`details__build-item ${
                  packBlueprintGenerating ? "is-active" : ""
                }`}
              >
                <span>Blueprint</span>
                <em>
                  {packBlueprintGenerating
                    ? "Generating..."
                    : reportReady
                      ? "Ready on request"
                      : "Awaiting report"}
                </em>
              </div>
              <div
                className={`details__build-item ${
                  packPreviewGenerating ? "is-active" : ""
                }`}
              >
                <span title="Rendered with OpenSCAD">3D preview</span>
                <em>
                  {packPreviewGenerating
                    ? "Generating..."
                    : openScadStatus?.available
                      ? "Ready on request"
                      : "3D modelling tool not found"}
                </em>
              </div>
              <div
                className={`details__build-item ${
                  packTrellisConverting ? "is-active" : ""
                }`}
              >
                <span title="Trellis mesh (image-to-3D)">AI 3D model</span>
                <em>
                  {packTrellisConverting
                    ? "Converting..."
                    : config.cadProvider === "trellis-2"
                      ? reportReady
                        ? "Ready on request"
                        : "Awaiting report"
                      : "Turned off in settings"}
                </em>
              </div>
              <div
                className={`details__build-item ${
                  packStlExporting ? "is-active" : ""
                }`}
              >
                <span title="STL export">3D print file</span>
                <em>
                  {packStlExporting
                    ? "Exporting..."
                    : reportReady
                      ? "Ready on request"
                      : "Awaiting report"}
                </em>
              </div>
              <div
                className={`details__build-item ${
                  packInfographicGenerating ? "is-active" : ""
                }`}
              >
                <span title="Simulation infographic">Results image</span>
                <em>
                  {packInfographicGenerating
                    ? "Generating..."
                    : reportReady
                      ? "Ready on request"
                      : "Awaiting report"}
                </em>
              </div>
            </div>
            {buildPackMessage && (
              <div className="details__build-message">{buildPackMessage}</div>
            )}
          </div>
          </Details>
          </div>
          <div className="details__concept">
            <div className="details__concept-header">
              <div>
                <span className="details__kicker">Concept image</span>
                <h3>AI concept render</h3>
              </div>
              <div className="details__concept-actions">
                <span className="details__concept-status">
                  {reportReady ? "Linked" : "Awaiting report"}
                </span>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleTrellisConvert}
                  disabled={
                    !reportReady ||
                    !activeConcept ||
                    trellisConverting ||
                    config.cadProvider !== "trellis-2" ||
                    !config.trellisBaseUrl.trim()
                  }
                >
                  {trellisConverting ? "Converting..." : "Convert to 3D"}
                </button>
                {trellisMesh && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setMeshViewerOpen(true)}
                  >
                    Open 3D
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  onClick={handleRegenerateConcepts}
                  disabled={!reportReady || conceptLoading || !imageProviderReady}
                >
                  {conceptLoading ? "Generating…" : "Generate 3 concept images"}
                </button>
              </div>
            </div>
            <div className="details__concept-body">
              {!reportReady ? (
                <p className="details__muted">Run analysis to generate a concept render.</p>
              ) : conceptLoading ? (
                <div className="details__loader">
                  <InfinityLoader label="Generating concept image" />
                </div>
              ) : activeConcept ? (
                <div className="details__concept-stack">
                  <figure className="details__concept-main">
                    <button
                      type="button"
                      className="details__concept-full"
                      onClick={() => setFullscreenImage(activeConcept)}
                      title="Open full screen"
                    >
                      <img src={activeConcept.src} alt={activeConcept.label} />
                    </button>
                    <figcaption>{activeConcept.label}</figcaption>
                  </figure>
                  {conceptImages.length > 1 && (
                    <div className="details__concept-thumbs">
                      {conceptImages.map((image) => (
                        <button
                          key={image.id}
                          type="button"
                          className={`details__concept-thumb ${
                            image.id === activeConcept.id ? "is-active" : ""
                          }`}
                          onClick={() => setActiveConceptId(image.id)}
                        >
                          <img src={image.src} alt={image.label} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : conceptError ? (
                <p className="details__error">{conceptError}</p>
              ) : (
                <p className="details__muted">Concept image not available yet.</p>
              )}
              {trellisMessage && (
                <div className="details__build-message">{trellisMessage}</div>
              )}
              {trellisMesh && (
                <div className="details__concept-model">
                  <div>
                    <span className="details__concept-model-label">3D mesh ready</span>
                    <p>{trellisMesh.label}</p>
                  </div>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setMeshViewerOpen(true)}
                  >
                    Open 3D viewer
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="details__broadcast">
        <div className="details__broadcast-header">
          <span className="details__kicker">At a glance</span>
          <div className="details__broadcast-actions">
            <button
              type="button"
              className="ghost"
              disabled={!canViewReport}
              onClick={() => {
                if (report) {
                  onViewReport({ projectId: report.projectId, jobId: report.jobId });
                }
              }}
            >
              Open report
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => scrollToSection("section-build-mode")}
            >
              Build plan
            </button>
          </div>
        </div>
        <Details
          className="details__fold"
          label="Decision, risk, evidence and readiness"
          hint={`${verdictLabel} · ${riskCount ? `${riskCount} risks` : "no risks flagged"}`}
        >
        <div className="details__snapshot-bar">
          <div className={`details__snapshot-card details__snapshot-card--${verdictTone}`}>
            <span>Decision</span>
            <strong>{verdictLabel}</strong>
            <p>{verdictLine}</p>
          </div>
          <div className={`details__snapshot-card details__snapshot-card--${riskTone}`}>
            <span>Top risk</span>
            <strong>{riskCount ? `${riskCount} risks` : "Clear"}</strong>
            <p>{summarizeText(topRisk, executiveMode ? 1 : 2)}</p>
          </div>
          <div className={`details__snapshot-card details__snapshot-card--${evidenceTone}`}>
            <span>Evidence</span>
            <strong>{evidenceCount || 0} hits</strong>
            <p>
              {evidenceCredibility
                ? `Credibility ${evidenceCredibility.score}/100 (${evidenceCredibility.tier}).`
                : "Run evidence scan to improve confidence."}
            </p>
          </div>
          <div className="details__snapshot-card details__snapshot-card--neutral">
            <span>Readiness</span>
            <strong>{readinessLabel}</strong>
            <p>
              {simulationConfidence !== null
                ? `Simulation confidence ${simulationConfidence}%.`
                : "Simulation not completed."}
            </p>
            <p>{summarizeText(nextStep, 1)}</p>
          </div>
        </div>
        </Details>
      </div>
      <div className="details__workspace-grid">
        <div className={`details__snapshot ${draftReady ? "is-ready" : "is-alert"}`}>
          <span>Idea</span>
          <strong>
            {parsedLoading
              ? "..."
              : parsedIdea?.title || (draftReady ? "Draft captured" : "Draft missing")}
          </strong>
          <em>
            {parsedIdea
              ? `Read ${formatDate(parsedIdea.updatedAt)}`
              : parsedLoading
                ? "Loading snapshot"
                : "Run idea wizard"}
          </em>
          <div className="details__snapshot-actions">
            <button type="button" className="ghost" onClick={() => scrollToSection("section-parsed")}>
              View
            </button>
          </div>
        </div>
        <div className={`details__snapshot ${reportReady ? "is-ready" : "is-alert"}`}>
          <span>Report</span>
          <strong>
            {reportLoading ? "..." : reportReady ? `${report?.payload.scorecard.overall}/100` : "Pending"}
          </strong>
          <em>
            {reportReady
              ? `Built ${new Date(report!.payload.generatedAt).toLocaleString()}`
              : reportLoading
                ? "Loading snapshot"
                : "Awaiting analysis"}
          </em>
          <div className="details__snapshot-actions">
            <button type="button" className="ghost" onClick={() => scrollToSection("section-report")}>
              View
            </button>
          </div>
        </div>
        <div className={`details__snapshot ${evidenceReady ? "is-ready" : "is-alert"}`}>
          <span>Sources</span>
          <strong>{evidenceLoading ? "..." : evidence.length}</strong>
          <em>
            {latestEvidence
              ? `Latest ${new Date(latestEvidence.createdAt).toLocaleString()}`
              : evidenceLoading
                ? "Loading snapshot"
                : "No snapshots"}
          </em>
          <div className="details__snapshot-actions">
            <button type="button" className="ghost" onClick={() => scrollToSection("section-evidence")}>
              View
            </button>
          </div>
        </div>
        <div className="details__snapshot is-ready">
          <span>Analyses run</span>
          <strong>{jobsLoading ? "..." : jobs.length}</strong>
          <em>
            {project.lastRunAt
              ? `Last run ${formatDate(project.lastRunAt)}`
              : jobsLoading
                ? "Loading snapshot"
                : "No runs yet"}
          </em>
          <div className="details__snapshot-actions">
            <button type="button" className="ghost" onClick={() => scrollToSection("section-runs")}>
              View
            </button>
          </div>
        </div>
        <div className={`details__snapshot ${aiReady ? "is-ready" : "is-alert"}`}>
          <span>AI settings</span>
          <strong>
            {configLoading ? "..." : config.useMockAgents ? "Mock" : aiReady ? "Linked" : "Offline"}
          </strong>
          <em>
            {config.useMockAgents
              ? "Offline mock agents enabled"
              : aiReady
                ? `${aiProviderLabel} ready`
                : configLoading
                  ? "Loading settings"
                  : "Open Settings to connect an AI"}
          </em>
          <div className="details__snapshot-actions">
            <button type="button" className="ghost" onClick={() => scrollToSection("section-config")}>
              View
            </button>
          </div>
        </div>
      </div>
    </div>
);
