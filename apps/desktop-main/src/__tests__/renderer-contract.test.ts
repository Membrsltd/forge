import { resolve } from "node:path";
import ts from "typescript";

const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..");
const GLOBAL_DTS = resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "global.d.ts");
const VARIATION_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "variation.ts");
const REDESIGN_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign.ts");
const REDESIGN_PATH_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign-path.ts");
const DB_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "db.ts");

const ALL_FILES = [GLOBAL_DTS, VARIATION_TS, REDESIGN_TS, REDESIGN_PATH_TS, DB_TS];

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  esModuleInterop: true,
  types: ["node"],
};

type ContractContext = {
  program: ts.Program;
  checker: ts.TypeChecker;
};

const createContractProgram = (overrides?: Record<string, string>): ContractContext => {
  const normalizedOverrides = new Map<string, string>();
  if (overrides) {
    for (const [filePath, content] of Object.entries(overrides)) {
      normalizedOverrides.set(resolve(filePath), content);
    }
  }

  const baseHost = ts.createCompilerHost(COMPILER_OPTIONS);
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists: (fileName) => {
      const normalized = resolve(fileName);
      return normalizedOverrides.has(normalized) || baseHost.fileExists(fileName);
    },
    readFile: (fileName) => {
      const normalized = resolve(fileName);
      if (normalizedOverrides.has(normalized)) {
        return normalizedOverrides.get(normalized);
      }
      return baseHost.readFile(fileName);
    },
    getSourceFile: (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
      const normalized = resolve(fileName);
      const overrideContent = normalizedOverrides.get(normalized);
      if (overrideContent !== undefined) {
        return ts.createSourceFile(fileName, overrideContent, languageVersionOrOptions);
      }
      return baseHost.getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
    },
  };

  const program = ts.createProgram(ALL_FILES, COMPILER_OPTIONS, host);
  for (const filePath of ALL_FILES) {
    if (!program.getSourceFile(filePath)) {
      throw new Error(`Failed to load source file into TypeScript program: ${filePath}`);
    }
  }
  return { program, checker: program.getTypeChecker() };
};

const findDeclaredType = (ctx: ContractContext, filePath: string, name: string): ts.Type => {
  const sourceFile = ctx.program.getSourceFile(filePath);
  if (!sourceFile) {
    throw new Error(`Source file not found in program: ${filePath}`);
  }

  let matched: ts.InterfaceDeclaration | ts.TypeAliasDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (matched) return;
    if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name.text === name) {
      matched = node;
      return;
    }
    if (ts.isSourceFile(node) || ts.isModuleDeclaration(node) || ts.isModuleBlock(node)) {
      ts.forEachChild(node, visit);
    }
  };

  visit(sourceFile);
  if (!matched) {
    throw new Error(`Declared type "${name}" not found in ${filePath}`);
  }
  return ctx.checker.getTypeAtLocation(matched);
};

const stripNullish = (type: ts.Type): ts.Type => {
  if (!type.isUnion()) return type;
  const nonNullish = type.types.filter(
    (member) => (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0
  );
  if (nonNullish.length === 1) return nonNullish[0];
  return type;
};

const includesUndefined = (type: ts.Type): boolean => {
  if ((type.flags & ts.TypeFlags.Undefined) !== 0) return true;
  if (!type.isUnion()) return false;
  return type.types.some((member) => (member.flags & ts.TypeFlags.Undefined) !== 0);
};

const getPropType = (checker: ts.TypeChecker, type: ts.Type, propName: string): ts.Type => {
  const sym = stripNullish(type).getProperty(propName);
  if (!sym) {
    throw new Error(`Property "${propName}" not found on type "${checker.typeToString(type)}"`);
  }
  return checker.getTypeOfSymbol(sym);
};

const getArrayElementType = (checker: ts.TypeChecker, type: ts.Type): ts.Type => {
  const unwrapped = stripNullish(type);
  if (!checker.isArrayType(unwrapped)) {
    throw new Error(`Expected array type, got "${checker.typeToString(type)}"`);
  }
  const elementType =
    checker.getIndexTypeOfType(unwrapped, ts.IndexKind.Number) ??
    checker.getTypeArguments(unwrapped as ts.TypeReference)[0];
  if (!elementType) {
    throw new Error(`Unable to determine element type for array "${checker.typeToString(type)}"`);
  }
  return elementType;
};

const isPlainObjectType = (checker: ts.TypeChecker, type: ts.Type): boolean =>
  (type.flags & ts.TypeFlags.Object) !== 0 &&
  !checker.isArrayType(type) &&
  !checker.isTupleType(type) &&
  checker.getPropertiesOfType(type).length > 0;

/**
 * `labs/variation.ts:VariationReport` and `labs/redesign.ts:RedesignReport` both
 * declare `domain: LabResults["domain"]`, and `apps/desktop-renderer/src/features/projects/demoProject.ts`
 * (lines 32 and 154) supplies `domain: "business"` on both fixtures. `db.ts`
 * omits `domain` on `LabResults["explorer"]["variation"]` and
 * `LabResults["explorer"]["redesign"]`, so only optional `domain?` is allowed
 * as a known omission on those two `db.ts` checks.
 */
const KNOWN_DB_OPTIONAL_OMISSIONS: ReadonlySet<string> = new Set([
  "ForgeVariationReport.domain",
  "ForgeRedesignReport.domain",
]);

/**
 * Verifies that every property declared on `rendererType` exists on `mainType`
 * and is never stricter in optionality (a required renderer field must be
 * required in main), recursing into nested objects and array element types.
 */
const checkContract = (
  checker: ts.TypeChecker,
  rendererType: ts.Type,
  mainType: ts.Type,
  path: string,
  rendererLabel: string,
  mainLabel: string,
  knownOptionalOmissions: ReadonlySet<string> = new Set(),
  visited = new Set<string>()
): string[] => {
  const r = stripNullish(rendererType);
  const m = stripNullish(mainType);

  const rId = (r as unknown as { id?: number }).id;
  const mId = (m as unknown as { id?: number }).id;
  const visitKey = rId !== undefined && mId !== undefined ? `${rId}:${mId}` : undefined;
  if (visitKey) {
    if (visited.has(visitKey)) return [];
    visited.add(visitKey);
  }

  try {
    if (checker.isArrayType(r)) {
      if (!checker.isArrayType(m)) {
        return [`${path}: renderer declares an array (${rendererLabel}) but main (${mainLabel}) is not an array`];
      }
      return checkContract(
        checker,
        getArrayElementType(checker, r),
        getArrayElementType(checker, m),
        `${path}[]`,
        rendererLabel,
        mainLabel,
        knownOptionalOmissions,
        visited
      );
    }

    if (!isPlainObjectType(checker, r)) {
      return [];
    }

    if (!isPlainObjectType(checker, m)) {
      return [`${path}: renderer declares an object (${rendererLabel}) but main (${mainLabel}) is not an object`];
    }

    const errors: string[] = [];
    for (const rProp of checker.getPropertiesOfType(r)) {
      const propName = rProp.getName();
      const propPath = `${path}.${propName}`;
      const rOptional = (rProp.flags & ts.SymbolFlags.Optional) !== 0;
      const mProp = m.getProperty(propName);
      if (!mProp) {
        if (rOptional && knownOptionalOmissions.has(propPath)) {
          continue;
        }
        errors.push(`${propPath}: declared in ${rendererLabel} but missing from ${mainLabel}`);
        continue;
      }

      const mOptional = (mProp.flags & ts.SymbolFlags.Optional) !== 0;
      const rPropType = checker.getTypeOfSymbol(rProp);
      const mPropType = checker.getTypeOfSymbol(mProp);

      if (!rOptional && mOptional) {
        errors.push(`${propPath}: required in ${rendererLabel} but optional in ${mainLabel}`);
      } else if (!rOptional && includesUndefined(mPropType) && !includesUndefined(rPropType)) {
        errors.push(
          `${propPath}: required non-undefined in ${rendererLabel} but may be undefined in ${mainLabel}`
        );
      }

      errors.push(
        ...checkContract(
          checker,
          rPropType,
          mPropType,
          propPath,
          rendererLabel,
          mainLabel,
          knownOptionalOmissions,
          visited
        )
      );
    }

    return errors;
  } finally {
    if (visitKey) {
      visited.delete(visitKey);
    }
  }
};

describe("renderer-main TypeScript contract guard", () => {
  const ctx = createContractProgram();
  const { checker } = ctx;

  const labResultsType = findDeclaredType(ctx, DB_TS, "LabResults");
  const dbExplorerType = getPropType(checker, labResultsType, "explorer");
  const dbVariationType = getPropType(checker, dbExplorerType, "variation");
  const dbRedesignType = getPropType(checker, dbExplorerType, "redesign");
  const dbRedesignPathType = getPropType(checker, dbExplorerType, "redesignPath");

  describe("variation types", () => {
    const pairs: {
      rendererName: string;
      mainName: string;
      mainType: ts.Type;
      dbLabel: string;
      dbType: ts.Type;
      dbOmissions?: ReadonlySet<string>;
    }[] = [
      {
        rendererName: "ForgeVariationCondition",
        mainName: "Condition",
        mainType: findDeclaredType(ctx, VARIATION_TS, "Condition"),
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]["outcomes"][]["condition"]',
        dbType: getPropType(
          checker,
          getArrayElementType(checker, getPropType(checker, dbVariationType, "outcomes")),
          "condition"
        ),
      },
      {
        rendererName: "ForgeVariationDelta",
        mainName: "Delta",
        mainType: findDeclaredType(ctx, VARIATION_TS, "Delta"),
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]["outcomes"][]["deltas"][]',
        dbType: getArrayElementType(
          checker,
          getPropType(checker, getArrayElementType(checker, getPropType(checker, dbVariationType, "outcomes")), "deltas")
        ),
      },
      {
        rendererName: "ForgeVariationOutcome",
        mainName: "VariationOutcome",
        mainType: findDeclaredType(ctx, VARIATION_TS, "VariationOutcome"),
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]["outcomes"][]',
        dbType: getArrayElementType(checker, getPropType(checker, dbVariationType, "outcomes")),
      },
      {
        rendererName: "ForgeVariationNotModelled",
        mainName: "NotModelled",
        mainType: findDeclaredType(ctx, VARIATION_TS, "NotModelled"),
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]["notModelled"][]',
        dbType: getArrayElementType(checker, getPropType(checker, dbVariationType, "notModelled")),
      },
      {
        rendererName: "ForgeVariationReport",
        mainName: "VariationReport",
        mainType: findDeclaredType(ctx, VARIATION_TS, "VariationReport"),
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]',
        dbType: dbVariationType,
        dbOmissions: KNOWN_DB_OPTIONAL_OMISSIONS,
      },
    ];

    it.each(pairs)("$rendererName matches labs/variation.ts:$mainName and db.ts", ({
      rendererName,
      mainName,
      mainType,
      dbLabel,
      dbType,
      dbOmissions,
    }) => {
      const rendererType = findDeclaredType(ctx, GLOBAL_DTS, rendererName);
      expect(
        checkContract(checker, rendererType, mainType, rendererName, `global.d.ts:${rendererName}`, `labs/variation.ts:${mainName}`)
      ).toEqual([]);
      expect(
        checkContract(
          checker,
          rendererType,
          dbType,
          rendererName,
          `global.d.ts:${rendererName}`,
          dbLabel,
          dbOmissions
        )
      ).toEqual([]);
    });
  });

  describe("redesign types", () => {
    const redesignReportType = findDeclaredType(ctx, REDESIGN_TS, "RedesignReport");
    const pairs: {
      rendererName: string;
      mainLabel: string;
      mainType: ts.Type;
      dbLabel: string;
      dbType: ts.Type;
      dbOmissions?: ReadonlySet<string>;
    }[] = [
      {
        rendererName: "ForgeRedesignAttempt",
        mainLabel: "labs/redesign.ts:RedesignAttempt",
        mainType: findDeclaredType(ctx, REDESIGN_TS, "RedesignAttempt"),
        dbLabel: 'db.ts:LabResults["explorer"]["redesign"]["attempts"][]',
        dbType: getArrayElementType(checker, getPropType(checker, dbRedesignType, "attempts")),
      },
      {
        rendererName: "ForgeRedesignKept",
        mainLabel: 'labs/redesign.ts:RedesignReport["kept"]',
        mainType: getPropType(checker, redesignReportType, "kept"),
        dbLabel: 'db.ts:LabResults["explorer"]["redesign"]["kept"]',
        dbType: getPropType(checker, dbRedesignType, "kept"),
      },
      {
        rendererName: "ForgeRedesignNoLever",
        mainLabel: "labs/redesign.ts:NoLever",
        mainType: findDeclaredType(ctx, REDESIGN_TS, "NoLever"),
        dbLabel: 'db.ts:LabResults["explorer"]["redesign"]["noLever"]',
        dbType: getPropType(checker, dbRedesignType, "noLever"),
      },
      {
        rendererName: "ForgeRedesignReport",
        mainLabel: "labs/redesign.ts:RedesignReport",
        mainType: redesignReportType,
        dbLabel: 'db.ts:LabResults["explorer"]["redesign"]',
        dbType: dbRedesignType,
        dbOmissions: KNOWN_DB_OPTIONAL_OMISSIONS,
      },
    ];

    it.each(pairs)("$rendererName matches $mainLabel and db.ts", ({
      rendererName,
      mainLabel,
      mainType,
      dbLabel,
      dbType,
      dbOmissions,
    }) => {
      const rendererType = findDeclaredType(ctx, GLOBAL_DTS, rendererName);
      expect(
        checkContract(checker, rendererType, mainType, rendererName, `global.d.ts:${rendererName}`, mainLabel)
      ).toEqual([]);
      expect(
        checkContract(
          checker,
          rendererType,
          dbType,
          rendererName,
          `global.d.ts:${rendererName}`,
          dbLabel,
          dbOmissions
        )
      ).toEqual([]);
    });

    it("ForgeRedesignNoLever also matches db.ts redesignPath.noLever", () => {
      const rendererType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeRedesignNoLever");
      const pathNoLeverType = getPropType(checker, dbRedesignPathType, "noLever");
      expect(
        checkContract(
          checker,
          rendererType,
          pathNoLeverType,
          "ForgeRedesignNoLever",
          "global.d.ts:ForgeRedesignNoLever",
          'db.ts:LabResults["explorer"]["redesignPath"]["noLever"]'
        )
      ).toEqual([]);
    });
  });

  describe("redesign-path types", () => {
    const pairs: {
      rendererName: string;
      mainName: string;
      mainType: ts.Type;
      dbLabel: string;
      dbType: ts.Type;
    }[] = [
      {
        rendererName: "ForgeRedesignPathStep",
        mainName: "PathStep",
        mainType: findDeclaredType(ctx, REDESIGN_PATH_TS, "PathStep"),
        dbLabel: 'db.ts:LabResults["explorer"]["redesignPath"]["steps"][]',
        dbType: getArrayElementType(checker, getPropType(checker, dbRedesignPathType, "steps")),
      },
      {
        rendererName: "ForgeRedesignPath",
        mainName: "RedesignPathReport",
        mainType: findDeclaredType(ctx, REDESIGN_PATH_TS, "RedesignPathReport"),
        dbLabel: 'db.ts:LabResults["explorer"]["redesignPath"]',
        dbType: dbRedesignPathType,
      },
    ];

    it.each(pairs)("$rendererName matches labs/redesign-path.ts:$mainName and db.ts", ({
      rendererName,
      mainName,
      mainType,
      dbLabel,
      dbType,
    }) => {
      const rendererType = findDeclaredType(ctx, GLOBAL_DTS, rendererName);
      expect(
        checkContract(
          checker,
          rendererType,
          mainType,
          rendererName,
          `global.d.ts:${rendererName}`,
          `labs/redesign-path.ts:${mainName}`
        )
      ).toEqual([]);
      expect(
        checkContract(checker, rendererType, dbType, rendererName, `global.d.ts:${rendererName}`, dbLabel)
      ).toEqual([]);
    });
  });

  describe("explorer report variation/redesign/redesignPath wiring", () => {
    const explorerReportType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
    const dbExplorerObj = stripNullish(dbExplorerType);

    it.each([
      { prop: "variation", prefixedOmission: "ForgeExplorerReport.variation.domain" },
      { prop: "redesign", prefixedOmission: "ForgeExplorerReport.redesign.domain" },
      { prop: "redesignPath", prefixedOmission: undefined },
    ])("ForgeExplorerReport.$prop matches db.ts:LabResults[\"explorer\"][\"$prop\"]", ({
      prop,
      prefixedOmission,
    }) => {
      const rProp = explorerReportType.getProperty(prop);
      const mProp = dbExplorerObj.getProperty(prop);
      expect(rProp).toBeDefined();
      expect(mProp).toBeDefined();
      expect((rProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect((mProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const omissions = prefixedOmission ? new Set([prefixedOmission]) : undefined;
      expect(
        checkContract(
          checker,
          checker.getTypeOfSymbol(rProp!),
          checker.getTypeOfSymbol(mProp!),
          `ForgeExplorerReport.${prop}`,
          `global.d.ts:ForgeExplorerReport.${prop}`,
          `db.ts:LabResults["explorer"]["${prop}"]`,
          omissions
        )
      ).toEqual([]);
    });
  });

  describe("synthetic drift self-tests", () => {
    it("fails when a synthetic drifted interface declares non-existent fields such as survivesAll and remaining", () => {
      const syntheticGlobal = `
        export {};
        declare global {
          interface ForgeRedesignPathStep {
            lever: string;
            label: string;
            variable: string;
            from: number | string;
            to: number | string;
            breaksBefore: number;
            breaksAfter: number;
            fixed: string[];
          }
          interface ForgeRedesignPath {
            steps: ForgeRedesignPathStep[];
            survivesAll: boolean;
            remaining: string[];
            stoppedBecause: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeRedesignPath");
      const mainPathType = findDeclaredType(syntheticCtx, REDESIGN_PATH_TS, "RedesignPathReport");
      const dbLabResults = findDeclaredType(syntheticCtx, DB_TS, "LabResults");
      const dbPathType = getPropType(
        syntheticCtx.checker,
        getPropType(syntheticCtx.checker, dbLabResults, "explorer"),
        "redesignPath"
      );

      const mainErrors = checkContract(
        syntheticCtx.checker,
        rendererType,
        mainPathType,
        "ForgeRedesignPath",
        "synthetic:ForgeRedesignPath",
        "labs/redesign-path.ts:RedesignPathReport"
      );
      expect(mainErrors).toEqual(
        expect.arrayContaining([
          expect.stringContaining("ForgeRedesignPath.survivesAll"),
          expect.stringContaining("ForgeRedesignPath.remaining"),
        ])
      );

      const dbErrors = checkContract(
        syntheticCtx.checker,
        rendererType,
        dbPathType,
        "ForgeRedesignPath",
        "synthetic:ForgeRedesignPath",
        'db.ts:LabResults["explorer"]["redesignPath"]'
      );
      expect(dbErrors).toEqual(
        expect.arrayContaining([
          expect.stringContaining("ForgeRedesignPath.survivesAll"),
          expect.stringContaining("ForgeRedesignPath.remaining"),
        ])
      );
    });

    it("fails when the renderer makes an optional main field required", () => {
      const syntheticGlobal = `
        export {};
        declare global {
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
          }
          interface ForgeRedesignReport {
            candidateId: string;
            candidateTitle: string;
            attempted: boolean;
            attempts: ForgeRedesignAttempt[];
            error: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeRedesignReport");
      const mainType = findDeclaredType(syntheticCtx, REDESIGN_TS, "RedesignReport");

      const errors = checkContract(
        syntheticCtx.checker,
        rendererType,
        mainType,
        "ForgeRedesignReport",
        "synthetic:ForgeRedesignReport",
        "labs/redesign.ts:RedesignReport"
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("ForgeRedesignReport.error");
      expect(errors[0]).toContain("required");
      expect(errors[0]).toContain("optional");
    });

    it("fails when a nested object field drifts", () => {
      const syntheticGlobal = `
        export {};
        declare global {
          interface ForgeRedesignPathStep {
            lever: string;
            label: string;
            variable: string;
            from: number | string;
            to: number | string;
            breaksBefore: number;
            breaksAfter: number;
            fixed: string[];
          }
          interface ForgeRedesignPath {
            steps: ForgeRedesignPathStep[];
            stillBreaking?: { label: string; conditions: string[] }[];
            stoppedBecause: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeRedesignPath");
      const mainType = findDeclaredType(syntheticCtx, REDESIGN_PATH_TS, "RedesignPathReport");

      const errors = checkContract(
        syntheticCtx.checker,
        rendererType,
        mainType,
        "ForgeRedesignPath",
        "synthetic:ForgeRedesignPath",
        "labs/redesign-path.ts:RedesignPathReport"
      );
      expect(errors).toEqual([
        expect.stringContaining("ForgeRedesignPath.stillBreaking[].conditions"),
      ]);
    });

    it("passes when the renderer declares a required main field as optional (looser optionality)", () => {
      const syntheticGlobal = `
        export {};
        declare global {
          interface ForgeRedesignPathStep {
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
          interface ForgeRedesignPath {
            steps: ForgeRedesignPathStep[];
            saved?: boolean;
            stoppedBecause: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeRedesignPath");
      const mainType = findDeclaredType(syntheticCtx, REDESIGN_PATH_TS, "RedesignPathReport");

      expect(
        checkContract(
          syntheticCtx.checker,
          rendererType,
          mainType,
          "ForgeRedesignPath",
          "synthetic:ForgeRedesignPath",
          "labs/redesign-path.ts:RedesignPathReport"
        )
      ).toEqual([]);
    });

    it("fails when ForgeVariationReport declares domain as required against both labs/variation.ts and db.ts", () => {
      const syntheticGlobal = `
        export {};
        declare global {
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
            broke: boolean | null;
            standard: string;
          }
          interface ForgeVariationOutcome {
            condition: ForgeVariationCondition;
            measured: Record<string, number | string>;
            deltas: ForgeVariationDelta[];
            verdict: "holds" | "degrades" | "breaks" | "not-run";
            note?: string;
          }
          interface ForgeVariationNotModelled {
            key: string;
            label: string;
            why: string;
          }
          interface ForgeVariationReport {
            candidateId: string;
            candidateTitle: string;
            domain: string;
            baseline: Record<string, number | string>;
            outcomes: ForgeVariationOutcome[];
            notModelled: ForgeVariationNotModelled[];
            survived: string[];
            broke: { label: string; underConditions: string[] }[];
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeVariationReport");
      const mainType = findDeclaredType(syntheticCtx, VARIATION_TS, "VariationReport");
      const dbLabResults = findDeclaredType(syntheticCtx, DB_TS, "LabResults");
      const dbVarType = getPropType(
        syntheticCtx.checker,
        getPropType(syntheticCtx.checker, dbLabResults, "explorer"),
        "variation"
      );

      const mainErrors = checkContract(
        syntheticCtx.checker,
        rendererType,
        mainType,
        "ForgeVariationReport",
        "synthetic:ForgeVariationReport",
        "labs/variation.ts:VariationReport"
      );
      expect(mainErrors).toEqual([expect.stringContaining("ForgeVariationReport.domain")]);

      const dbErrors = checkContract(
        syntheticCtx.checker,
        rendererType,
        dbVarType,
        "ForgeVariationReport",
        "synthetic:ForgeVariationReport",
        'db.ts:LabResults["explorer"]["variation"]',
        KNOWN_DB_OPTIONAL_OMISSIONS
      );
      expect(dbErrors).toEqual([expect.stringContaining("ForgeVariationReport.domain")]);
    });
  });
});
