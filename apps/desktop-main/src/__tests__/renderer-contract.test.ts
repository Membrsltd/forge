import { readFileSync } from "node:fs";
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
 * Milestone 7 whole-device fields declared as optional on the renderer IPC
 * contract ahead of / alongside the parallel main-process `labs/variation.ts`
 * and `db.ts` changes. `checkContract` only skips a path in this set when the
 * main-process type does not yet declare the property; once main declares it,
 * every nested property and optionality rule is checked automatically.
 */
const PENDING_WHOLE_DEVICE_OPTIONAL_FIELDS: ReadonlySet<string> = new Set([
  "ForgeVariationOutcome.subsystem",
  "ForgeVariationReport.outcomes[].subsystem",
  "ForgeVariationReport.broke[].subsystem",
  "ForgeVariationReport.subsystems",
  "ForgeVariationReport.untested",
  "ForgeExplorerReport.variation.outcomes[].subsystem",
  "ForgeExplorerReport.variation.broke[].subsystem",
  "ForgeExplorerReport.variation.subsystems",
  "ForgeExplorerReport.variation.untested",
  "ForgeExplorerReport.secondarySurvival",
]);

const VARIATION_AND_DB_OMISSIONS: ReadonlySet<string> = new Set([
  ...KNOWN_DB_OPTIONAL_OMISSIONS,
  ...PENDING_WHOLE_DEVICE_OPTIONAL_FIELDS,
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
      mainOmissions?: ReadonlySet<string>;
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
        mainOmissions: PENDING_WHOLE_DEVICE_OPTIONAL_FIELDS,
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]["outcomes"][]',
        dbType: getArrayElementType(checker, getPropType(checker, dbVariationType, "outcomes")),
        dbOmissions: PENDING_WHOLE_DEVICE_OPTIONAL_FIELDS,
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
        mainOmissions: PENDING_WHOLE_DEVICE_OPTIONAL_FIELDS,
        dbLabel: 'db.ts:LabResults["explorer"]["variation"]',
        dbType: dbVariationType,
        dbOmissions: VARIATION_AND_DB_OMISSIONS,
      },
    ];

    it.each(pairs)("$rendererName matches labs/variation.ts:$mainName and db.ts", ({
      rendererName,
      mainName,
      mainType,
      mainOmissions,
      dbLabel,
      dbType,
      dbOmissions,
    }) => {
      const rendererType = findDeclaredType(ctx, GLOBAL_DTS, rendererName);
      expect(
        checkContract(
          checker,
          rendererType,
          mainType,
          rendererName,
          `global.d.ts:${rendererName}`,
          `labs/variation.ts:${mainName}`,
          mainOmissions
        )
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
      {
        prop: "variation",
        omissions: new Set([
          "ForgeExplorerReport.variation.domain",
          "ForgeExplorerReport.variation.outcomes[].subsystem",
          "ForgeExplorerReport.variation.broke[].subsystem",
          "ForgeExplorerReport.variation.subsystems",
          "ForgeExplorerReport.variation.untested",
        ]),
      },
      { prop: "redesign", omissions: new Set(["ForgeExplorerReport.redesign.domain"]) },
      { prop: "redesignPath", omissions: undefined },
    ])("ForgeExplorerReport.$prop matches db.ts:LabResults[\"explorer\"][\"$prop\"]", ({
      prop,
      omissions,
    }) => {
      const rProp = explorerReportType.getProperty(prop);
      const mProp = dbExplorerObj.getProperty(prop);
      expect(rProp).toBeDefined();
      expect(mProp).toBeDefined();
      expect((rProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect((mProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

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

    it("ForgeExplorerReport.secondarySurvival is declared optional and matches db.ts when present", () => {
      const rProp = explorerReportType.getProperty("secondarySurvival");
      expect(rProp).toBeDefined();
      expect((rProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const mProp = dbExplorerObj.getProperty("secondarySurvival");
      if (mProp) {
        expect((mProp.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
        const omissions = new Set([
          "ForgeExplorerReport.secondarySurvival[].variation.domain",
          "ForgeExplorerReport.secondarySurvival[].redesign.domain",
        ]);
        expect(
          checkContract(
            checker,
            checker.getTypeOfSymbol(rProp!),
            checker.getTypeOfSymbol(mProp),
            "ForgeExplorerReport.secondarySurvival",
            "global.d.ts:ForgeExplorerReport.secondarySurvival",
            'db.ts:LabResults["explorer"]["secondarySurvival"]',
            omissions
          )
        ).toEqual([]);
      }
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

  describe("whole-device survival contract (Milestone 7)", () => {
    const buildM7VariationSource = () => {
      const source = readFileSync(VARIATION_TS, "utf8");
      const withOutcomeSubsystem = source.replace(
        "  verdict: \"holds\" | \"degrades\" | \"breaks\" | \"not-run\";\n  note?: string;",
        "  verdict: \"holds\" | \"degrades\" | \"breaks\" | \"not-run\";\n  note?: string;\n  subsystem?: string;"
      );
      return withOutcomeSubsystem.replace(
        "  broke: { label: string; underConditions: string[] }[];\n  error?: string;",
        "  broke: { label: string; underConditions: string[]; subsystem?: string }[];\n  subsystems?: string[];\n  untested?: { subsystem: string; why: string }[];\n  error?: string;"
      );
    };

    const buildM7DbSource = () => {
      const source = readFileSync(DB_TS, "utf8");
      const withVariation = source
        .replace(
          "        verdict: \"holds\" | \"degrades\" | \"breaks\" | \"not-run\";\n        note?: string;",
          "        verdict: \"holds\" | \"degrades\" | \"breaks\" | \"not-run\";\n        note?: string;\n        subsystem?: string;"
        )
        .replace(
          "      broke: { label: string; underConditions: string[] }[];\n      error?: string;",
          "      broke: { label: string; underConditions: string[]; subsystem?: string }[];\n      subsystems?: string[];\n      untested?: { subsystem: string; why: string }[];\n      error?: string;"
        );
      return withVariation.replace(
        "    secondary?: {",
        `    secondarySurvival?: {
      domain: string;
      candidateId?: string;
      candidateTitle?: string;
      variation?: NonNullable<NonNullable<LabResults["explorer"]>["variation"]>;
      redesign?: NonNullable<NonNullable<LabResults["explorer"]>["redesign"]>;
      redesignPath?: NonNullable<NonNullable<LabResults["explorer"]>["redesignPath"]>;
      skipped?: string;
    }[];
    secondary?: {`
      );
    };

    it("declares all Milestone 7 fields as optional on global.d.ts", () => {
      const outcomeType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeVariationOutcome");
      const outcomeSubsystem = outcomeType.getProperty("subsystem");
      expect(outcomeSubsystem).toBeDefined();
      expect((outcomeSubsystem!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const reportType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeVariationReport");
      const subsystemsProp = reportType.getProperty("subsystems");
      const untestedProp = reportType.getProperty("untested");
      const brokeProp = reportType.getProperty("broke");
      expect(subsystemsProp).toBeDefined();
      expect((subsystemsProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(untestedProp).toBeDefined();
      expect((untestedProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(brokeProp).toBeDefined();

      const brokeElem = getArrayElementType(checker, checker.getTypeOfSymbol(brokeProp!));
      const brokeSubsystem = brokeElem.getProperty("subsystem");
      expect(brokeSubsystem).toBeDefined();
      expect((brokeSubsystem!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const explorerType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
      const secondarySurvival = explorerType.getProperty("secondarySurvival");
      expect(secondarySurvival).toBeDefined();
      expect((secondarySurvival!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
    });

    it("matches the shared Milestone 7 contract with zero field drift", () => {
      const m7Ctx = createContractProgram({
        [VARIATION_TS]: buildM7VariationSource(),
        [DB_TS]: buildM7DbSource(),
      });
      const m7Checker = m7Ctx.checker;
      const m7LabResults = findDeclaredType(m7Ctx, DB_TS, "LabResults");
      const m7Explorer = getPropType(m7Checker, m7LabResults, "explorer");
      const m7DbVariation = getPropType(m7Checker, m7Explorer, "variation");
      const m7DbSecondary = getPropType(m7Checker, m7Explorer, "secondarySurvival");
      const m7MainVariation = findDeclaredType(m7Ctx, VARIATION_TS, "VariationReport");
      const m7MainOutcome = findDeclaredType(m7Ctx, VARIATION_TS, "VariationOutcome");

      const rOutcome = findDeclaredType(m7Ctx, GLOBAL_DTS, "ForgeVariationOutcome");
      expect(
        checkContract(m7Checker, rOutcome, m7MainOutcome, "ForgeVariationOutcome", "global.d.ts", "m7:VariationOutcome")
      ).toEqual([]);
      expect(
        checkContract(
          m7Checker,
          rOutcome,
          getArrayElementType(m7Checker, getPropType(m7Checker, m7DbVariation, "outcomes")),
          "ForgeVariationOutcome",
          "global.d.ts",
          "m7:db.outcomes[]"
        )
      ).toEqual([]);

      const rReport = findDeclaredType(m7Ctx, GLOBAL_DTS, "ForgeVariationReport");
      expect(
        checkContract(m7Checker, rReport, m7MainVariation, "ForgeVariationReport", "global.d.ts", "m7:VariationReport")
      ).toEqual([]);
      expect(
        checkContract(
          m7Checker,
          rReport,
          m7DbVariation,
          "ForgeVariationReport",
          "global.d.ts",
          "m7:db.variation",
          KNOWN_DB_OPTIONAL_OMISSIONS
        )
      ).toEqual([]);

      const rUntested = findDeclaredType(m7Ctx, GLOBAL_DTS, "ForgeVariationUntested");
      const m7DbUntested = getArrayElementType(m7Checker, getPropType(m7Checker, m7DbVariation, "untested"));
      expect(
        checkContract(m7Checker, rUntested, m7DbUntested, "ForgeVariationUntested", "global.d.ts", "m7:db.untested[]")
      ).toEqual([]);

      const rSecondary = findDeclaredType(m7Ctx, GLOBAL_DTS, "ForgeSecondarySurvival");
      expect(
        checkContract(
          m7Checker,
          rSecondary,
          getArrayElementType(m7Checker, m7DbSecondary),
          "ForgeSecondarySurvival",
          "global.d.ts",
          "m7:db.secondarySurvival[]",
          new Set([
            "ForgeSecondarySurvival.variation.domain",
            "ForgeSecondarySurvival.redesign.domain",
          ])
        )
      ).toEqual([]);
    });

    it("fails when ForgeVariationOutcome.subsystem is declared required against optional main field", () => {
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
            subsystem: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({
        [GLOBAL_DTS]: syntheticGlobal,
        [VARIATION_TS]: buildM7VariationSource(),
      });
      const rOutcome = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeVariationOutcome");
      const mOutcome = findDeclaredType(syntheticCtx, VARIATION_TS, "VariationOutcome");
      const errors = checkContract(
        syntheticCtx.checker,
        rOutcome,
        mOutcome,
        "ForgeVariationOutcome",
        "synthetic:ForgeVariationOutcome",
        "m7:VariationOutcome"
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("ForgeVariationOutcome.subsystem");
      expect(errors[0]).toContain("required");
    });

    it("fails when ForgeVariationUntested or ForgeSecondarySurvival uses drifted field names", () => {
      const syntheticGlobal = `
        export {};
        declare global {
          interface ForgeVariationUntested {
            subsystem: string;
            reason: string;
          }
          interface ForgeSecondarySurvival {
            domain: string;
            survivedAll?: boolean;
          }
        }
      `;
      const syntheticCtx = createContractProgram({
        [GLOBAL_DTS]: syntheticGlobal,
        [VARIATION_TS]: buildM7VariationSource(),
        [DB_TS]: buildM7DbSource(),
      });
      const m7LabResults = findDeclaredType(syntheticCtx, DB_TS, "LabResults");
      const m7Explorer = getPropType(syntheticCtx.checker, m7LabResults, "explorer");
      const m7DbVariation = getPropType(syntheticCtx.checker, m7Explorer, "variation");
      const m7DbUntested = getArrayElementType(
        syntheticCtx.checker,
        getPropType(syntheticCtx.checker, m7DbVariation, "untested")
      );
      const m7DbSecondary = getArrayElementType(
        syntheticCtx.checker,
        getPropType(syntheticCtx.checker, m7Explorer, "secondarySurvival")
      );

      const untestedErrors = checkContract(
        syntheticCtx.checker,
        findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeVariationUntested"),
        m7DbUntested,
        "ForgeVariationUntested",
        "synthetic:ForgeVariationUntested",
        "m7:db.untested[]"
      );
      expect(untestedErrors).toEqual([expect.stringContaining("ForgeVariationUntested.reason")]);

      const secondaryErrors = checkContract(
        syntheticCtx.checker,
        findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeSecondarySurvival"),
        m7DbSecondary,
        "ForgeSecondarySurvival",
        "synthetic:ForgeSecondarySurvival",
        "m7:db.secondarySurvival[]"
      );
      expect(secondaryErrors).toEqual([expect.stringContaining("ForgeSecondarySurvival.survivedAll")]);
    });
  });
});
