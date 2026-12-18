// Renderer IPC contract declarations. Paired explorer variation/redesign shapes
// are verified against main-process types by:
// apps/desktop-main/src/__tests__/renderer-contract.test.ts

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

declare global {
  interface Window {
    forge?: {
      /** "darwin", "win32" or "linux" in the desktop app; absent in the browser version. */
      platform?: string;
      setNativeTheme?: (theme: "system" | "light" | "dark") => Promise<void>;
      onShellCommand?: (callback: (command: string) => void) => () => void;
      onWindowFocus?: (callback: (focused: boolean) => void) => () => void;
      ping: () => string;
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
        imageProvider?: "openai" | "local-sd-webui" | "grok" | "mock";
        grokAuth?: "cli" | "api-key";
        grokApiKey?: string;
        grokBin?: string;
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
        imageProvider?: "openai" | "local-sd-webui" | "grok" | "mock";
        grokAuth?: "cli" | "api-key";
        grokApiKey?: string;
        grokBin?: string;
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
        imageProvider?: "openai" | "local-sd-webui" | "grok" | "mock";
        grokAuth?: "cli" | "api-key";
        grokApiKey?: string;
        grokBin?: string;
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
          labResults?: {
            explorer?: ForgeExplorerReport;
            [key: string]: unknown;
          };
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
          labResults?: {
            explorer?: ForgeExplorerReport;
            [key: string]: unknown;
          };
        };
      } | null>;
      listReportMedia: (jobId: string) => Promise<
        {
          id: string;
          projectId: string;
          jobId: string;
          kind: "image" | "video" | "model" | "document";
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
          kind: "image" | "video" | "model" | "document";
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
      /** Saves prototype .gltf and .glb; in the web build, the downloaded file names. */
      exportGltf: (payload: {
        projectId: string;
        jobId: string;
      }) => Promise<{ gltfPath: string; glbPath: string }>;
      exportBlueprintSvg: (payload: {
        projectId: string;
        jobId: string;
      }) => Promise<{ svgPath: string }>;
      exportBlueprintPdf: (payload: {
        projectId: string;
        jobId: string;
      }) => Promise<{ pdfPath: string }>;
      /** Turntable .glb plus the build-sequence .svg. */
      exportAnimation: (payload: {
        projectId: string;
        jobId: string;
      }) => Promise<{ glbPath: string; svgPath: string }>;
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
      generateReportVideo: (payload: {
        projectId: string;
        jobId: string;
        prompt?: string;
        label?: string;
        durationS?: number;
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
      startSimLab: (payload: {
        projectId: string;
        jobId: string;
        preset?: "quick" | "standard" | "overnight";
      }) => Promise<unknown>;
      pauseSimLab: (runId: string) => Promise<unknown>;
      resumeSimLab: (runId: string) => Promise<unknown>;
      stopSimLab: (runId: string) => Promise<unknown>;
      getSimLab: (runId: string) => Promise<unknown>;
      listSimLabs: (projectId: string) => Promise<unknown[]>;
      /** Returns an unsubscribe function. */
      onSimLabStatus: (callback: (payload: unknown) => void) => () => void;
      getGrokStatus: () => Promise<{
        auth: "cli" | "api-key";
        cliFound: boolean;
        cliWhere?: "windows" | "wsl" | "system";
        cliVersion?: string;
        signedInAs?: string;
        apiKeySaved: boolean;
        ready: boolean;
        problem?: string;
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

  /**
   * The IPC channel behind each CAD export on window.forge, as handled in
   * ipc.ts and exposed by preload.cts. web-shim.ts is typechecked against it;
   * export-ipc-contract.test.ts checks all four files agree.
   */
  interface ForgeCadExportChannels {
    exportPrototypeStl: "cad:export-stl";
    exportGltf: "cad:export-gltf";
    exportBlueprintSvg: "cad:export-blueprint-svg";
    exportBlueprintPdf: "cad:export-blueprint-pdf";
    exportAnimation: "cad:export-animation";
  }
}

declare global {

  /**
   * The shapes the autonomous explorer sends across IPC.
   *
   * These mirror `LabResults["explorer"]` in apps/desktop-main/src/db.ts. The
   * renderer reads the analysis payload as `any`, so until now every field of a
   * candidate was untyped here and a renamed field would have failed silently at
   * runtime rather than at build time. Declaring the parts this view depends on
   * means the compiler checks them.
   */
  interface ForgeMeasurement {
    key: string;
    label: string;
    value: string;
  }

  interface ForgeCandidateCoverage {
    measured: { label: string; detail?: string }[];
    missing: string[];
    notApplicable: string[];
    completeness: number;
    depth: "thorough" | "partial" | "thin";
  }

  interface ForgeExplorerCandidate {
    id: string;
    round: number;
    /** The single parent of a refinement. */
    parentId?: string;
    /** How it came about. Absent on records saved before this was tracked. */
    origin?: "proposed" | "refined" | "crossover";
    /** Both parents of a crossover. A crossover has no single parent. */
    parentIds?: string[];
    /** What a crossover took from each parent, in the same order. */
    inherited?: string[];
    title: string;
    rationale: string;
    domain: string;
    score: number;
    outcomes: string[];
    realNumbers?: Record<string, unknown>;
    failures?: string[];
    novel?: boolean;
    smiles?: string;
    tested?: ForgeCandidateCoverage;
  }

  interface ForgeBuildRouteDesignChange {
    stage: "repair" | "hardening";
    subsystem?: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    why: string;
  }

  interface ForgeBuildRouteCostEstimate {
    usd: number | null;
    note?: string;
  }

  interface ForgeBuildRouteTimeEstimate {
    days: number | null;
    note?: string;
  }

  interface ForgeBuildRouteStep {
    order: number;
    action: string;
    successCriterion: string;
    /** Measurements from the run that this step rests on. Verified, not claimed. */
    grounding: ForgeMeasurement[];
    /** What the step takes on trust because nothing in the run measured it. */
    assumptions: string[];
    costEstimate?: ForgeBuildRouteCostEstimate;
    timeEstimate?: ForgeBuildRouteTimeEstimate;
  }

  /**
   * Mirrors db.ts:LabResults["explorer"]["buildRoute"]["constraints"]. The five
   * slots are written inline rather than as named aliases because
   * renderer-contract.test.ts compares a union of object types by the name the
   * checker prints for it, so an alias here would read as a mismatch against
   * db.ts's inline declaration however identical its shape.
   */
  interface ForgeTypedConstraints {
    money:
      | { status: "unstated" }
      | { status: "stated"; maxAmount: number; currency: "USD" | "GBP" | "EUR"; maxUsd: number; sources: string[] };
    time: { status: "unstated" } | { status: "stated"; maxDays: number; display: string; sources: string[] };
    equipment:
      | { status: "unstated" }
      | { status: "stated"; available: string[]; unavailable: string[]; restricted: boolean; sources: string[] };
    skills:
      | { status: "unstated" }
      | { status: "stated"; available: string[]; lacking: string[]; restricted: boolean; sources: string[] };
    jurisdiction:
      | { status: "unstated" }
      | { status: "stated"; regions: string[]; rules: string[]; restricted: boolean; sources: string[] };
    /** Stated constraints that did not fit one of the five typed slots. */
    other: string[];
    stated: ("money" | "time" | "equipment" | "skills" | "jurisdiction")[];
    unstated: ("money" | "time" | "equipment" | "skills" | "jurisdiction")[];
  }
  interface ForgeBuildRoute {
    candidateId: string;
    candidateTitle: string;
    /** Nobody has made this, so every figure in the route is predicted. */
    prediction: boolean;
    steps: ForgeBuildRouteStep[];
    measured: ForgeMeasurement[];
    unmeasured: string[];
    designChanges?: ForgeBuildRouteDesignChange[];
    designNote?: string;
    knownBreaks?: string[];
    verdict?: "walkable" | "walkable-with-gaps" | "blocked";
    /**
     * The stated constraints the route was checked against. Mirrors
     * labs/constraints.ts:TypedConstraints, as db.ts declares it; the
     * Simulator Lab reads the money cap, and renderer-contract.test.ts keeps
     * the two declarations in step.
     */
    constraints?: ForgeTypedConstraints;
    blockingConstraint?: string;
    constraintGaps?: string[];
    totalEstimatedCostUsd?: number | null;
    totalEstimatedTimeDays?: number | null;
    error?: string;
  }

  interface ForgeVariationCondition {
    key: string;
    label: string;
    kind: "load" | "tolerance" | "temperature" | "material" | "supply" | "repeat";
    basis: string;
  }

  interface ForgeVariationDelta {
    key: string;
    label: string;
    baseline: number;
    varied: number;
    changePct: number;
    /** Whether this figure broke by the lab's own standard; null means the tool draws no pass/fail line (not a pass). */
    broke: boolean | null;
    standard: string;
  }

  interface ForgeVariationOutcome {
    condition: ForgeVariationCondition;
    measured: Record<string, number | string>;
    deltas: ForgeVariationDelta[];
    verdict: "holds" | "degrades" | "breaks" | "not-run";
    note?: string;
    /** Subsystem that produced this outcome when a candidate spans multiple parts. */
    subsystem?: string;
  }

  interface ForgeVariationNotModelled {
    key: string;
    label: string;
    why: string;
  }

  interface ForgeVariationUntested {
    subsystem: string;
    why: string;
  }

  interface ForgeVariationReport {
    candidateId: string;
    candidateTitle: string;
    domain?: string;
    baseline: Record<string, number | string>;
    outcomes: ForgeVariationOutcome[];
    notModelled: ForgeVariationNotModelled[];
    survived: string[];
    broke: { label: string; underConditions: string[]; subsystem?: string }[];
    /**
     * Mirrors db.ts: each subsystem measured, with how much it measured and
     * why it did not. The contract guard does not compare this field, so the
     * string[] it carried went unnoticed against the records runVariations
     * actually emits.
     */
    subsystems?: { key: string; label: string; measured: number; error?: string }[];
    untested?: ForgeVariationUntested[];
    error?: string;
  }

  interface ForgeRedesignAttempt {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
    regressed: string[];
    verdict: "kept" | "rejected" | "not-run";
    note?: string;
  }

  interface ForgeRedesignKept {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
    /** What the change broke that had held. Empty is the point of keeping it. */
    regressed: string[];
  }

  interface ForgeRedesignNoLever {
    domain: string;
    why: string;
  }

  interface ForgeRedesignReport {
    candidateId: string;
    candidateTitle: string;
    domain?: string;
    /** False when nothing broke, so there was nothing to redesign for. */
    attempted: boolean;
    attempts: ForgeRedesignAttempt[];
    kept?: ForgeRedesignKept;
    noLever?: ForgeRedesignNoLever;
    error?: string;
  }

  interface ForgeRedesignPathStep {
    /** 1 for the first change, 2 for the one applied on top of it. */
    order?: number;
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
  }

  /**
   * Mirrors what the main process actually stores (see LabResults.explorer
   * .redesignPath in apps/desktop-main/src/db.ts). This file is hand-written,
   * so tsc cannot check it against the producer: an earlier version declared
   * `survivesAll` and `remaining`, neither of which is ever emitted, and the
   * panel rendered an empty state for every real run without any build error.
   */
  interface ForgeRedesignPath {
    candidateId?: string;
    candidateTitle?: string;
    attempted?: boolean;
    steps: ForgeRedesignPathStep[];
    breaksAtStart?: number;
    breaksAtEnd?: number;
    /** True when the chain reached a design that breaks under no condition. */
    saved?: boolean;
    /** Figures still breaking when the chain stopped, and under what. */
    stillBreaking?: { label: string; underConditions: string[] }[];
    stoppedBecause: string;
    noLever?: { domain: string; why: string };
    error?: string;
  }

  interface ForgeMarginAxisResult {
    axis: string;
    label: string;
    subsystem: string;
    variable: string;
    direction: "up" | "down";
    basis: string;
    nominalVerdict: string;
    nominalValue?: number;
    flipFactor?: number;
    flipValue?: number;
    flipVerdict?: string;
    headroomPct?: number;
    /** How far the sweep went when nothing flipped; not a claim of no limit. */
    searchedTo?: number;
    labCalls: number;
    noLine?: string;
    error?: string;
  }

  interface ForgeMarginCombinedFault {
    axes: string[];
    label: string;
    fractionOfEachMargin: number;
    factors: number[];
    verdict: string;
    failedTogether: boolean;
    note: string;
    error?: string;
  }

  interface ForgeMarginReport {
    candidateId: string;
    candidateTitle: string;
    attempted: boolean;
    margins: ForgeMarginAxisResult[];
    combined: ForgeMarginCombinedFault[];
    stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
    notReached?: string[];
    noAxes?: { domain: string; why: string };
    error?: string;
  }

  interface ForgeStressMixAxisRange {
    axis: string;
    label: string;
    variable: string;
    direction: "up" | "down";
    minFactor: number;
    maxFactor: number;
    worstFactor: number;
    basis: string;
  }

  interface ForgeStressMixCorner {
    factors: Record<string, number>;
    verdict: string;
    held: boolean;
    note?: string;
    error?: string;
  }

  interface ForgeStressMixSample {
    seed: number;
    trials: number;
    held: number;
    broke: number;
    notRun?: number;
    share: number;
    wilsonLow: number;
    wilsonHigh: number;
    label: string;
  }

  interface ForgeStressMixSubsystem {
    subsystem: string;
    label: string;
    nominalVerdict: string;
    axes: ForgeStressMixAxisRange[];
    corner?: ForgeStressMixCorner;
    sample?: ForgeStressMixSample;
    labCalls: number;
    noLine?: string;
    error?: string;
  }

  interface ForgeStressMixReport {
    candidateId: string;
    candidateTitle: string;
    attempted: boolean;
    subsystems: ForgeStressMixSubsystem[];
    stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
    notReached?: string[];
    noAxes?: { domain: string; why: string };
    error?: string;
  }

  interface ForgeHardeningNoLever {
    domain: string;
    why: string;
  }

  interface ForgeHardeningAttempt {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    corner?: ForgeStressMixCorner;
    sample?: ForgeStressMixSample;
    verdict: "kept" | "rejected" | "not-run";
    reason: string;
    intervalsOverlap?: boolean;
    labCalls?: number;
    note?: string;
    error?: string;
  }

  interface ForgeHardeningKept {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    corner: ForgeStressMixCorner;
    sample?: ForgeStressMixSample;
    reason: string;
  }

  interface ForgeHardeningSubsystem {
    subsystem: string;
    label: string;
    trigger: string;
    beforeCorner: ForgeStressMixCorner;
    beforeSample?: ForgeStressMixSample;
    afterCorner?: ForgeStressMixCorner;
    afterSample?: ForgeStressMixSample;
    attempts: ForgeHardeningAttempt[];
    kept?: ForgeHardeningKept;
    labCalls: number;
    noLever?: ForgeHardeningNoLever;
    error?: string;
  }

  interface ForgeHardeningReport {
    candidateId: string;
    candidateTitle: string;
    attempted: boolean;
    subsystems: ForgeHardeningSubsystem[];
    stoppedBecause: "complete" | "budget" | "cancelled" | "nothing-to-harden" | "no-lever";
    notReached?: string[];
    noLever?: ForgeHardeningNoLever;
    error?: string;
  }

  interface ForgeSecondarySurvival {
    domain: string;
    candidateId?: string;
    candidateTitle?: string;
    variation?: ForgeVariationReport;
    redesign?: ForgeRedesignReport;
    redesignPath?: ForgeRedesignPath;
    margin?: ForgeMarginReport;
    stressMix?: ForgeStressMixReport;
    hardening?: ForgeHardeningReport;
    /**
     * True when this discipline was never stressed. `skippedBecause` says
     * which of the two causes it was; without it the panel reported the budget
     * for a run the user had cancelled.
     *
     * Declared as `skipped?: string` on lily/swarm-00050106a-3, which nothing
     * emits: analysis-agents.ts sets this boolean, and the panel was sniffing
     * /time|budget|cancel/ over the absent string to recover it.
     */
    skippedForTime?: boolean;
    /** Which cause left it unmeasured: the wall clock, or a cancelled run. */
    skippedBecause?: "budget" | "cancelled";
    /** Set when the repair stage itself was skipped, with the cause. */
    repairSkippedForTime?: "redesign" | "redesignPath";
    repairSkippedBecause?: "budget" | "cancelled";
  }

  interface ForgeExplorerReport {
    rounds: number;
    attempted: number;
    message: string;
    topCandidateId?: string;
    candidates: ForgeExplorerCandidate[];
    buildRoute?: ForgeBuildRoute;
    variation?: ForgeVariationReport;
    redesign?: ForgeRedesignReport;
    redesignPath?: ForgeRedesignPath;
    margin?: ForgeMarginReport;
    stressMix?: ForgeStressMixReport;
    hardening?: ForgeHardeningReport;
    stoppedEarly?: {
      reason: "budget" | "cancelled";
      elapsedMs: number;
      budgetMs?: number;
      completedRounds: number;
      plannedRounds: number;
      skippedCandidates: number;
    };
    secondary?: {
      domain: string;
      attempted: number;
      topCandidateId?: string;
      candidates: ForgeExplorerCandidate[];
    }[];
    secondarySurvival?: ForgeSecondarySurvival[];
  }

}
