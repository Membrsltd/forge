export {};

type CodexStatus = {
  installed: boolean;
  authenticated: boolean;
  authMethod: "none" | "chatgpt" | "apiKey" | "other";
  accountLabel?: string;
  planType?: string;
  version?: string;
  message: string;
};

/**
 * Licence / free-tier status from the main process. The raw licence key is never
 * sent to the renderer. Import with: import type { LicenseStatus } from "<path>/global";
 */
export type LicenseStatus = {
  tier: "free" | "personal" | "pro";
  /** True only when a verified paid licence is active. */
  valid: boolean;
  name: string | null;
  email: string | null;
  issuedAt: string | null;
  /** Update entitlement date (informational); the licence itself never expires. */
  updatesUntil: string | null;
  /** Completed real (non-demo) AI analyses. */
  freeAnalysesUsed: number;
  freeAnalysesLimit: number;
  /** Whether a real analysis may start now. Demo mode is always allowed. */
  canAnalyze: boolean;
  /** Store URL; empty string means hide the buy button. */
  purchaseUrl: string;
};

declare global {
  interface Window {
    feasibility?: {
      ping: () => string;
      getLicense: () => Promise<LicenseStatus>;
      /** Rejects with a plain-English Error; a failure never removes an active licence. */
      activateLicense: (key: string) => Promise<LicenseStatus>;
      removeLicense: () => Promise<LicenseStatus>;
      checkForUpdate?: () => Promise<{
        status: "disabled" | "unconfigured" | "error" | "current" | "available";
        current: string;
        latest?: string;
        url?: string;
      }>;
      getConfig: () => Promise<{
        llmProvider?: "meridian" | "anthropic" | "openai" | "codex";
        meridianBaseUrl?: string;
        meridianModel?: string;
        anthropicApiKey?: string;
        anthropicModel?: string;
        openaiApiKey?: string;
        openaiModel?: string;
        codexModel?: string;
        openaiImageModel?: string;
        useCheapestImageModel?: boolean;
        imageProvider?: "openai" | "local-sd-webui" | "mock";
        imageBaseUrl?: string;
        autoExportOnComplete?: boolean;
        checkForUpdates?: boolean;
        autoExportFormat?: "zip" | "folder";
        autoExportSkipPdfWhenHeadless?: boolean;
        forceIpv4?: boolean;
        patentApiKey?: string;
        patentBaseUrl?: string;
        useMockAgents?: boolean;
        simulationEngine?: "auto" | "openai" | "mock" | "external" | "disabled";
        simulationBaseUrl?: string;
        simulationApiKey?: string;
        simulationModel?: string;
        simulationSearchMode?: "bounded" | "extended";
        simulationTimeBudgetMinutes?: number;
        simulationViabilityThreshold?: number;
        simulationTimeoutMs?: number;
        simulationGuaranteeMode?: boolean;
        simulationAllowFallbackModel?: boolean;
        simulationProfile?: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
        simulationParameterFocus?: string;
        simulationParameterRanges?: string;
        simulationExternalProviderId?: string;
        trellisBaseUrl?: string;
        trellisApiKey?: string;
        trellisHfToken?: string;
        trellisModel?: string;
        trellisMode?: "auto" | "cpu" | "gpu";
        cadProvider?: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
      }>;
      getCodexStatus: () => Promise<CodexStatus>;
      detectConnections?: () => Promise<
        { id: string; label: string; detail: string; models?: string[]; baseUrl?: string }[]
      >;
      /** Ask a local AI server which models it has, so none need typing. */
      listLocalModels?: (baseUrl?: string) => Promise<string[]>;
      getClaudeSigninStatus?: () => Promise<{
        gatewayInstalled: boolean;
        claudeInstalled: boolean;
        signedIn: boolean | "unknown";
        running: boolean;
      }>;
      connectAi?: (payload: unknown) => Promise<{
        ok: boolean;
        saved?: boolean;
        ms?: number;
        reply?: string;
        message?: string;
        detail?: string;
      }>;
      startCodexLogin: () => Promise<{ started: true; authUrl: string }>;
      logoutCodex: () => Promise<CodexStatus>;
      getGpuInfo: () => Promise<{
        info?: {
          gpuDevice?: {
            vendorId?: number;
            deviceId?: number;
            vendorString?: string;
            deviceString?: string;
          }[];
        };
        features?: Record<string, string>;
      }>;
      getOpenScadStatus: () => Promise<{
        available: boolean;
        version?: string;
        error?: string;
      }>;
      saveConfig: (config: {
        llmProvider?: "meridian" | "anthropic" | "openai" | "codex";
        meridianBaseUrl?: string;
        meridianModel?: string;
        anthropicApiKey?: string;
        anthropicModel?: string;
        openaiApiKey?: string;
        openaiModel?: string;
        codexModel?: string;
        openaiImageModel?: string;
        useCheapestImageModel?: boolean;
        imageProvider?: "openai" | "local-sd-webui" | "mock";
        imageBaseUrl?: string;
        autoExportOnComplete?: boolean;
        checkForUpdates?: boolean;
        autoExportFormat?: "zip" | "folder";
        autoExportSkipPdfWhenHeadless?: boolean;
        forceIpv4?: boolean;
        patentApiKey?: string;
        patentBaseUrl?: string;
        useMockAgents?: boolean;
        simulationEngine?: "auto" | "openai" | "mock" | "external" | "disabled";
        simulationBaseUrl?: string;
        simulationApiKey?: string;
        simulationModel?: string;
        simulationSearchMode?: "bounded" | "extended";
        simulationTimeBudgetMinutes?: number;
        simulationViabilityThreshold?: number;
        simulationTimeoutMs?: number;
        simulationGuaranteeMode?: boolean;
        simulationAllowFallbackModel?: boolean;
        simulationProfile?: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
        simulationParameterFocus?: string;
        simulationParameterRanges?: string;
        simulationExternalProviderId?: string;
        trellisBaseUrl?: string;
        trellisApiKey?: string;
        trellisHfToken?: string;
        trellisModel?: string;
        trellisMode?: "auto" | "cpu" | "gpu";
        cadProvider?: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
      }) => Promise<{
        llmProvider?: "meridian" | "anthropic" | "openai" | "codex";
        meridianBaseUrl?: string;
        meridianModel?: string;
        anthropicApiKey?: string;
        anthropicModel?: string;
        openaiApiKey?: string;
        openaiModel?: string;
        codexModel?: string;
        openaiImageModel?: string;
        useCheapestImageModel?: boolean;
        imageProvider?: "openai" | "local-sd-webui" | "mock";
        imageBaseUrl?: string;
        autoExportOnComplete?: boolean;
        checkForUpdates?: boolean;
        autoExportFormat?: "zip" | "folder";
        autoExportSkipPdfWhenHeadless?: boolean;
        forceIpv4?: boolean;
        patentApiKey?: string;
        patentBaseUrl?: string;
        useMockAgents?: boolean;
        simulationEngine?: "auto" | "openai" | "mock" | "external" | "disabled";
        simulationBaseUrl?: string;
        simulationApiKey?: string;
        simulationModel?: string;
        simulationSearchMode?: "bounded" | "extended";
        simulationTimeBudgetMinutes?: number;
        simulationViabilityThreshold?: number;
        simulationTimeoutMs?: number;
        simulationGuaranteeMode?: boolean;
        simulationAllowFallbackModel?: boolean;
        simulationProfile?: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
        simulationParameterFocus?: string;
        simulationParameterRanges?: string;
        simulationExternalProviderId?: string;
        trellisBaseUrl?: string;
        trellisApiKey?: string;
        trellisHfToken?: string;
        trellisModel?: string;
        trellisMode?: "auto" | "cpu" | "gpu";
        cadProvider?: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
      }>;
      listOpenAiModels: () => Promise<string[]>;
      listSimulationProviders: () => Promise<
        {
          id: string;
          name: string;
          baseUrl: string;
          apiKeyConfigured: boolean;
          createdAt: string;
          updatedAt: string;
        }[]
      >;
      saveSimulationProvider: (payload: {
        id?: string;
        name?: string;
        baseUrl?: string;
        apiKey?: string;
      }) => Promise<{
        id: string;
        name: string;
        baseUrl: string;
        apiKeyConfigured: boolean;
        createdAt: string;
        updatedAt: string;
      }>;
      deleteSimulationProvider: (payload: { id: string }) => Promise<{ ok: boolean }>;
      listProjects: () => Promise<
        {
          id: string;
          name: string;
          createdAt: string;
          updatedAt: string;
          draftUpdatedAt: string | null;
          lastRunAt: string | null;
        }[]
      >;
      createProject: (name: string) => Promise<{
        id: string;
        name: string;
        createdAt: string;
        updatedAt: string;
        draftUpdatedAt: string | null;
        lastRunAt: string | null;
      }>;
      deleteProject: (projectId: string) => Promise<void>;
      renameProject: (projectId: string, name: string) => Promise<{
        id: string;
        name: string;
        createdAt: string;
        updatedAt: string;
        draftUpdatedAt: string | null;
        lastRunAt: string | null;
      }>;
      recordRun: (
        projectId: string,
        status: string
      ) => Promise<{
        id: string;
        projectId: string;
        startedAt: string;
        endedAt: string | null;
        status: string;
      }>;
      getParsedIdea: (
        projectId: string
      ) => Promise<{
        projectId: string;
        title: string;
        summary: string;
        constraints: string[];
        assumptions: string[];
        targetUsers: string[];
        environment: string[];
        risks: string[];
        updatedAt: string;
      } | null>;
      getProjectSettings: (projectId: string) => Promise<{
        projectId: string;
        disclaimerAcceptedAt: string | null;
      } | null>;
      acceptDisclaimer: (projectId: string) => Promise<{
        projectId: string;
        disclaimerAcceptedAt: string | null;
      }>;
      saveParsedIdea: (
        projectId: string,
        parsed: {
          title: string;
          summary: string;
          constraints: string[];
          assumptions: string[];
          targetUsers: string[];
          environment: string[];
          risks: string[];
        }
      ) => Promise<{
        projectId: string;
        title: string;
        summary: string;
        constraints: string[];
        assumptions: string[];
        targetUsers: string[];
        environment: string[];
        risks: string[];
        updatedAt: string;
      }>;
      startAnalysis: (
        payload: { projectId: string; forceReparse?: boolean } | string
      ) => Promise<{
        id: string;
        projectId: string;
        status: string;
        startedAt: string;
        endedAt: string | null;
        logs: {
          timestamp: string;
          stage: string;
          status: string;
          message: string;
        }[];
        stages: Record<string, string>;
      }>;
      runSimulation: (payload: { projectId: string }) => Promise<{
        id: string;
        projectId: string;
        status: string;
        startedAt: string;
        endedAt: string | null;
        logs: {
          timestamp: string;
          stage: string;
          status: string;
          message: string;
        }[];
        stages: Record<string, string>;
      }>;
      cancelAnalysis: (jobId: string) => Promise<{ status: string }>;
      listJobs: (projectId: string) => Promise<
        {
          id: string;
          projectId: string;
          status: string;
          startedAt: string;
          endedAt: string | null;
        }[]
      >;
      getJob: (jobId: string) => Promise<{
        id: string;
        projectId: string;
        status: string;
        startedAt: string;
        endedAt: string | null;
        logs: {
          timestamp: string;
          stage: string;
          status: string;
          message: string;
        }[];
        stages: Record<string, string>;
      } | null>;
      exportJobPdf: (jobId: string) => Promise<string>;
      /** Desktop only: reveal an exported file in the file manager. */
      showExport?: (filePath: string) => Promise<boolean>;
      exportPitchPack: (jobId: string) => Promise<string>;
      exportExecutivePdf: (jobId: string) => Promise<string>;
      exportExecutiveReel: (jobId: string) => Promise<string>;
      generateRoadmapSop: (payload: {
        projectId: string;
        jobId: string;
        label: string;
        summary?: string;
        deliverable?: string;
      }) => Promise<{
        steps: string[];
        deliverables?: string[];
        tools?: string[];
        marketActions?: string[];
        qaChecks?: string[];
      }>;
      generateAssumptionMap: (payload: { projectId: string; jobId: string }) => Promise<
        {
          assumption: string;
          impact: "low" | "medium" | "high";
          confidence: number;
          evidenceIds: string[];
          mitigation?: string;
        }[]
      >;
      listExperiments: (payload: { projectId: string; jobId?: string }) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          title: string;
          status: "planned" | "running" | "passed" | "failed";
          hypothesis?: string;
          approach?: string;
          successCriteria?: string;
          costEstimate?: number;
          outcome?: string;
          impact?: string;
          notes?: string;
          createdAt: string;
          updatedAt: string;
        }[]
      >;
      saveExperiment: (payload: {
        id: string;
        projectId: string;
        jobId: string;
        title: string;
        status: "planned" | "running" | "passed" | "failed";
        hypothesis?: string;
        approach?: string;
        successCriteria?: string;
        costEstimate?: number;
        outcome?: string;
        impact?: string;
        notes?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        title: string;
        status: "planned" | "running" | "passed" | "failed";
        hypothesis?: string;
        approach?: string;
        successCriteria?: string;
        costEstimate?: number;
        outcome?: string;
        impact?: string;
        notes?: string;
        createdAt: string;
        updatedAt: string;
      }>;
      listDecisions: (payload: { projectId: string; jobId?: string }) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          decision: string;
          owner?: string;
          status?: "approved" | "hold" | "rejected" | "needs-review";
          rationale?: string;
          createdAt: string;
        }[]
      >;
      addDecision: (payload: {
        projectId: string;
        jobId: string;
        decision: string;
        owner?: string;
        status?: "approved" | "hold" | "rejected" | "needs-review";
        rationale?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        decision: string;
        owner?: string;
        status?: "approved" | "hold" | "rejected" | "needs-review";
        rationale?: string;
        createdAt: string;
      }>;
      listEvidence: (projectId: string) => Promise<
        {
          id: string;
          projectId: string;
          createdAt: string;
          hits: {
            id: string;
            title: string;
            snippet: string;
            url?: string;
            score: number;
          }[];
        }[]
      >;
      getLatestReport: (projectId: string) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        createdAt: string;
        payload: {
          reportVersion: 1;
          generatedAt: string;
          summary: string;
          scorecard: {
            overall: number;
            technicalPlausibility: number;
            noveltyRisk: number;
            complexity: number;
            costRealism: number;
            assumptionImpact: number;
            rationale?: Record<string, string>;
          };
          assumptions: string[];
          risks: string[];
          evidence: {
            count: number;
            highlights: {
              id: string;
              title: string;
              snippet: string;
              url?: string;
              score: number;
            }[];
          };
          prototypePlan: string[];
          cad?: {
            summary: string;
            outputs: string[];
            primitive?: "box" | "cylinder" | "sphere" | "plate";
            dimensions?: {
              width: number;
              height: number;
              depth: number;
              unit: string;
            };
            engine?: string;
            engineLabel?: string;
            notes?: string[];
          };
          simulation?: {
            summary: string;
            findings: string[];
            confidence: number;
            engine?: string;
            engineLabel?: string;
            success?: boolean;
            recommendedPath?: string;
            validationPlan?: string[];
            parameterSweep?: string[];
            parameterSweepDetails?: {
              focus?: string;
              ranges?: {
                name: string;
                range: string;
              }[];
            };
            testMatrix?: {
              label: string;
              viability: number;
              status: "pass" | "hold" | "fail";
              notes?: string;
            }[];
            timeline?: {
              label: string;
              durationMs: number;
              status: "completed" | "failed";
              notes?: string;
            }[];
            scenarioHeatmap?: {
              rows: string[];
              cols: string[];
              values: number[][];
            };
            failureModes?: {
              title: string;
              severity: "low" | "medium" | "high";
              notes?: string;
            }[];
            realityGap?: {
              score: number;
              label: string;
              drivers: string[];
            };
            attempts?: {
              label: string;
              hypothesis: string;
              approach: string;
              viability: number;
              blockers: string[];
              nextSteps: string[];
            }[];
          };
          buildPlan?: string[];
          buildTimeline?: {
            label: string;
            durationWeeks?: number;
            critical?: boolean;
            deliverable?: string;
            dependsOn?: string[];
          }[];
          buildBudget?: {
            currency?: string;
            low?: number;
            medium?: number;
            high?: number;
            notes?: string[];
          };
          complianceChecklist?: string[];
          riskBurndown?: {
            stage: string;
            riskRemaining: number;
            note?: string;
          }[];
          supplierScout?: {
            category: string;
            leadTimeWeeks?: number;
            notes?: string;
            vendors?: string[];
          }[];
          executiveBrief?: {
            verdictSummary: string;
            fundingAsk?: {
              currency?: string;
              low?: number;
              high?: number;
            };
            riskMap?: {
              category: string;
              severity: "low" | "medium" | "high";
              note?: string;
            }[];
            slideDeck?: {
              title: string;
              bullets: string[];
            }[];
          };
          competitiveIntel?: {
            players: string[];
            differentiators: string[];
            priceBands: string[];
          };
          hiringPlan?: {
            phase: string;
            roles: string[];
            headcount: number;
          }[];
          budgetBurn?: {
            phase: string;
            monthlyBurn?: number;
            notes?: string;
          }[];
          scenarioAnalysis?: {
            bestCase: string;
            expectedCase: string;
            worstCase: string;
            sensitivities: string[];
          };
          goToMarket?: {
            positioning?: string;
            targetSegments?: string[];
            channels?: string[];
            launchPlan?: string[];
            marketingAssets?: string[];
            salesMotion?: string[];
            partnerships?: string[];
            successMetrics?: string[];
          };
          pricingStrategy?: {
            model?: string;
            tiers?: string[];
            rationale?: string;
            targetMargins?: string[];
          };
          revenueModel?: {
            streams?: string[];
            unitEconomics?: string[];
            breakEven?: string;
          };
          operationsPlan?: {
            manufacturing?: string[];
            qa?: string[];
            logistics?: string[];
            support?: string[];
          };
          assumptionMap?: {
            assumption: string;
            impact: "low" | "medium" | "high";
            confidence: number;
            evidenceIds: string[];
            mitigation?: string;
          }[];
          ipStrategy?: {
            summary: string;
            claimThemes: string[];
            filingPlan: string[];
            risks: string[];
          };
          constraintGates?: {
            gate: string;
            status: "pass" | "review" | "risk";
            note?: string;
          }[];
          evidenceCredibility?: {
            score: number;
            tier: "low" | "medium" | "high";
            rationale: string;
          };
          roadmapSops?: Record<
            string,
            {
              steps: string[];
              deliverables?: string[];
              tools?: string[];
              marketActions?: string[];
              qaChecks?: string[];
            }
          >;
        };
      } | null>;
      getReportByJob: (jobId: string) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        createdAt: string;
        payload: {
          reportVersion: 1;
          generatedAt: string;
          summary: string;
          scorecard: {
            overall: number;
            technicalPlausibility: number;
            noveltyRisk: number;
            complexity: number;
            costRealism: number;
            assumptionImpact: number;
            rationale?: Record<string, string>;
          };
          assumptions: string[];
          risks: string[];
          evidence: {
            count: number;
            highlights: {
              id: string;
              title: string;
              snippet: string;
              url?: string;
              score: number;
            }[];
          };
          prototypePlan: string[];
          cad?: {
            summary: string;
            outputs: string[];
            primitive?: "box" | "cylinder" | "sphere" | "plate";
            dimensions?: {
              width: number;
              height: number;
              depth: number;
              unit: string;
            };
          };
          simulation?: {
            summary: string;
            findings: string[];
            confidence: number;
            engine?: string;
            engineLabel?: string;
            success?: boolean;
            recommendedPath?: string;
            validationPlan?: string[];
            parameterSweep?: string[];
            parameterSweepDetails?: {
              focus?: string;
              ranges?: {
                name: string;
                range: string;
              }[];
            };
            testMatrix?: {
              label: string;
              viability: number;
              status: "pass" | "hold" | "fail";
              notes?: string;
            }[];
            timeline?: {
              label: string;
              durationMs: number;
              status: "completed" | "failed";
              notes?: string;
            }[];
            scenarioHeatmap?: {
              rows: string[];
              cols: string[];
              values: number[][];
            };
            failureModes?: {
              title: string;
              severity: "low" | "medium" | "high";
              notes?: string;
            }[];
            realityGap?: {
              score: number;
              label: string;
              drivers: string[];
            };
          };
          buildPlan?: string[];
          buildTimeline?: {
            label: string;
            durationWeeks?: number;
            critical?: boolean;
            deliverable?: string;
            dependsOn?: string[];
          }[];
          buildBudget?: {
            currency?: string;
            low?: number;
            medium?: number;
            high?: number;
            notes?: string[];
          };
          complianceChecklist?: string[];
          riskBurndown?: {
            stage: string;
            riskRemaining: number;
            note?: string;
          }[];
          supplierScout?: {
            category: string;
            leadTimeWeeks?: number;
            notes?: string;
            vendors?: string[];
          }[];
          executiveBrief?: {
            verdictSummary: string;
            fundingAsk?: {
              currency?: string;
              low?: number;
              high?: number;
            };
            riskMap?: {
              category: string;
              severity: "low" | "medium" | "high";
              note?: string;
            }[];
            slideDeck?: {
              title: string;
              bullets: string[];
            }[];
          };
          competitiveIntel?: {
            players: string[];
            differentiators: string[];
            priceBands: string[];
          };
          hiringPlan?: {
            phase: string;
            roles: string[];
            headcount: number;
          }[];
          budgetBurn?: {
            phase: string;
            monthlyBurn?: number;
            notes?: string;
          }[];
          scenarioAnalysis?: {
            bestCase: string;
            expectedCase: string;
            worstCase: string;
            sensitivities: string[];
          };
          goToMarket?: {
            positioning?: string;
            targetSegments?: string[];
            channels?: string[];
            launchPlan?: string[];
            marketingAssets?: string[];
            salesMotion?: string[];
            partnerships?: string[];
            successMetrics?: string[];
          };
          pricingStrategy?: {
            model?: string;
            tiers?: string[];
            rationale?: string;
            targetMargins?: string[];
          };
          revenueModel?: {
            streams?: string[];
            unitEconomics?: string[];
            breakEven?: string;
          };
          operationsPlan?: {
            manufacturing?: string[];
            qa?: string[];
            logistics?: string[];
            support?: string[];
          };
          assumptionMap?: {
            assumption: string;
            impact: "low" | "medium" | "high";
            confidence: number;
            evidenceIds: string[];
            mitigation?: string;
          }[];
          ipStrategy?: {
            summary: string;
            claimThemes: string[];
            filingPlan: string[];
            risks: string[];
          };
          constraintGates?: {
            gate: string;
            status: "pass" | "review" | "risk";
            note?: string;
          }[];
          evidenceCredibility?: {
            score: number;
            tier: "low" | "medium" | "high";
            rationale: string;
          };
          roadmapSops?: Record<
            string,
            {
              steps: string[];
              deliverables?: string[];
              tools?: string[];
              marketActions?: string[];
              qaChecks?: string[];
            }
          >;
        };
      } | null>;
      listReportMedia: (jobId: string) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          kind: "image" | "video" | "model";
          label: string;
          mime: string;
          filePath: string;
          createdAt: string;
        }[]
      >;
      generateSimulationInfographic: (payload: {
        projectId: string;
        jobId: string;
        label?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        kind: "image";
        label: string;
        mime: string;
        filePath: string;
        createdAt: string;
      }>;
      exportSimulationBom: (payload: {
        projectId: string;
        jobId: string;
        format?: "csv" | "json";
      }) => Promise<string>;
      generateBuildPlan: (payload: {
        projectId: string;
        jobId: string;
      }) => Promise<string[]>;
      listProjectMedia: (projectId: string) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          kind: "image" | "video" | "model";
          label: string;
          mime: string;
          filePath: string;
          createdAt: string;
        }[]
      >;
      generateBlueprint: (payload: {
        projectId: string;
        jobId: string;
        label?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        kind: "image";
        label: string;
        mime: string;
        filePath: string;
        createdAt: string;
      }>;
      generateCadPreview: (payload: {
        projectId: string;
        jobId: string;
        label?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        kind: "image";
        label: string;
        mime: string;
        filePath: string;
        createdAt: string;
      }>;
      generateTrellisMesh: (payload: {
        projectId: string;
        jobId: string;
        mediaId?: string;
        label?: string;
      }) => Promise<{
        meshPath: string;
        previewId?: string;
      }>;
      exportPrototypeStl: (payload: {
        projectId: string;
        jobId: string;
        forceOpenScad?: boolean;
      }) => Promise<{
        stlPath: string;
        scadPath?: string;
        openScad?: string;
      }>;
      generateReportImage: (payload: {
        projectId: string;
        jobId: string;
        prompt?: string;
        label?: string;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        kind: "image" | "video";
        label: string;
        mime: string;
        filePath: string;
        createdAt: string;
      }>;
      loadModel: (payload: { filePath: string }) => Promise<{
        format: string;
        data: string;
      }>;
      exportReportBundle: (payload: {
        projectId: string;
        jobId: string;
        format?: "zip" | "folder";
        destination?: string;
        includePdf?: boolean;
      }) => Promise<{
        bundlePath: string;
        format: "zip" | "folder";
      }>;
      exportCompliancePack: (payload: { projectId: string; jobId: string }) => Promise<string>;
      exportRfqPack: (payload: {
        projectId: string;
        jobId: string;
        costOverrides?: Record<string, number>;
      }) => Promise<string>;
      checkTrellis: () => Promise<{
        ok: boolean;
        status?: number;
        message?: string;
      }>;
      checkTrellisAuth: () => Promise<{
        ok: boolean;
        status?: number;
        message?: string;
        details?: string;
      }>;
      checkExternalSimulation: (payload?: { providerId?: string }) => Promise<{
        ok: boolean;
        status?: number;
        message?: string;
      }>;
      pickExportDestination: (payload: { format?: "zip" | "folder" }) => Promise<string | null>;
      listReportBundles: (projectId: string) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          format: "zip" | "folder";
          filePath: string;
          createdAt: string;
        }[]
      >;
      saveReportVideo: (payload: {
        projectId: string;
        jobId: string;
        label?: string;
        mime?: string;
        data: ArrayBuffer;
      }) => Promise<{
        id: string;
        projectId: string;
        jobId: string;
        kind: "image" | "video";
        label: string;
        mime: string;
        filePath: string;
        createdAt: string;
      }>;
      getLatestJob: (projectId: string) => Promise<{
        id: string;
        projectId: string;
        status: string;
        startedAt: string;
        endedAt: string | null;
        logs: {
          timestamp: string;
          stage: string;
          status: string;
          message: string;
        }[];
        stages: Record<string, string>;
      } | null>;
      onAnalysisStatus: (callback: (payload: unknown) => void) => () => void;
      getDraft: (
        projectId: string
      ) => Promise<{
        id: string;
        projectId: string;
        title: string;
        summary: string;
        description: string;
        constraints: string;
        assumptions: string;
        targetUsers: string;
        environment: string;
        updatedAt: string;
      } | null>;
      saveDraft: (
        projectId: string,
        draft: {
          title: string;
          summary: string;
          description: string;
          constraints: string;
          assumptions: string;
          targetUsers: string;
          environment: string;
        }
      ) => Promise<{
        id: string;
        projectId: string;
        title: string;
        summary: string;
        description: string;
        constraints: string;
        assumptions: string;
        targetUsers: string;
        environment: string;
        updatedAt: string;
      }>;
    };
  }
}
