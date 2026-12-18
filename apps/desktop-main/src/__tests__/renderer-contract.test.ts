import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..");
const GLOBAL_DTS = resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "global.d.ts");
const VARIATION_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "variation.ts");
const REDESIGN_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign.ts");
const REDESIGN_PATH_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign-path.ts");
const MARGIN_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "margin.ts");
const DB_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "db.ts");

const ALL_FILES = [GLOBAL_DTS, VARIATION_TS, REDESIGN_TS, REDESIGN_PATH_TS, MARGIN_TS, DB_TS];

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
  const matched = tryFindDeclaredType(ctx, filePath, name);
  if (!matched) {
    throw new Error(`Declared type "${name}" not found in ${filePath}`);
  }
  return matched;
};

const tryFindDeclaredType = (
  ctx: ContractContext,
  filePath: string,
  name: string
): ts.Type | undefined => {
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
  return matched ? ctx.checker.getTypeAtLocation(matched) : undefined;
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

const extractLiteralUnion = (checker: ts.TypeChecker, type: ts.Type): string[] | null => {
  const nonNullish = type.isUnion()
    ? type.types.filter((member) => (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0)
    : [type];
  if (nonNullish.length === 0) return null;
  const allLiterals = nonNullish.every(
    (member) =>
      (member.flags &
        (ts.TypeFlags.StringLiteral |
          ts.TypeFlags.NumberLiteral |
          ts.TypeFlags.BooleanLiteral)) !==
      0
  );
  if (!allLiterals) return null;
  return nonNullish.map((member) => checker.typeToString(member)).sort();
};

/**
 * Bidirectional strict contract check for Milestone 9 types:
 * verifies matching fields in both directions, matching optionality, and
 * matching literal unions / scalar types across nested objects and arrays.
 */
const checkStrictContract = (
  checker: ts.TypeChecker,
  rendererType: ts.Type,
  mainType: ts.Type,
  path: string,
  rendererLabel: string,
  mainLabel: string,
  allowedOmissions: ReadonlySet<string> = new Set(),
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
    if (checker.isArrayType(r) || checker.isArrayType(m)) {
      if (!checker.isArrayType(r) || !checker.isArrayType(m)) {
        return [
          `${path}: array mismatch (${rendererLabel}=${checker.typeToString(r)}, ${mainLabel}=${checker.typeToString(m)})`,
        ];
      }
      return checkStrictContract(
        checker,
        getArrayElementType(checker, r),
        getArrayElementType(checker, m),
        `${path}[]`,
        rendererLabel,
        mainLabel,
        allowedOmissions,
        visited
      );
    }

    if (isPlainObjectType(checker, r) || isPlainObjectType(checker, m)) {
      if (!isPlainObjectType(checker, r) || !isPlainObjectType(checker, m)) {
        return [
          `${path}: object mismatch (${rendererLabel}=${checker.typeToString(r)}, ${mainLabel}=${checker.typeToString(m)})`,
        ];
      }

      const errors: string[] = [];
      const rProps = new Map(checker.getPropertiesOfType(r).map((p) => [p.getName(), p]));
      const mProps = new Map(checker.getPropertiesOfType(m).map((p) => [p.getName(), p]));

      for (const [propName, rProp] of rProps) {
        const propPath = `${path}.${propName}`;
        const mProp = mProps.get(propName);
        if (!mProp) {
          if (!allowedOmissions.has(propPath)) {
            errors.push(`${propPath}: declared in ${rendererLabel} but missing from ${mainLabel}`);
          }
          continue;
        }

        const rOptional = (rProp.flags & ts.SymbolFlags.Optional) !== 0;
        const mOptional = (mProp.flags & ts.SymbolFlags.Optional) !== 0;
        const rPropType = checker.getTypeOfSymbol(rProp);
        const mPropType = checker.getTypeOfSymbol(mProp);

        if (rOptional !== mOptional) {
          errors.push(
            `${propPath}: optionality mismatch (${rendererLabel}=${rOptional ? "optional" : "required"}, ${mainLabel}=${mOptional ? "optional" : "required"})`
          );
        } else if (includesUndefined(rPropType) !== includesUndefined(mPropType)) {
          errors.push(
            `${propPath}: undefined union mismatch (${rendererLabel}=${checker.typeToString(rPropType)}, ${mainLabel}=${checker.typeToString(mPropType)})`
          );
        }

        errors.push(
          ...checkStrictContract(
            checker,
            rPropType,
            mPropType,
            propPath,
            rendererLabel,
            mainLabel,
            allowedOmissions,
            visited
          )
        );
      }

      for (const [propName] of mProps) {
        const propPath = `${path}.${propName}`;
        if (!rProps.has(propName) && !allowedOmissions.has(propPath)) {
          errors.push(`${propPath}: declared in ${mainLabel} but missing from ${rendererLabel}`);
        }
      }

      return errors;
    }

    const rIndex = checker.getIndexTypeOfType(r, ts.IndexKind.String);
    const mIndex = checker.getIndexTypeOfType(m, ts.IndexKind.String);
    if (rIndex || mIndex) {
      if (!rIndex || !mIndex) {
        return [
          `${path}: index signature mismatch (${rendererLabel}=${checker.typeToString(r)}, ${mainLabel}=${checker.typeToString(m)})`,
        ];
      }
      return checkStrictContract(
        checker,
        rIndex,
        mIndex,
        `${path}[string]`,
        rendererLabel,
        mainLabel,
        allowedOmissions,
        visited
      );
    }

    const rLiterals = extractLiteralUnion(checker, r);
    const mLiterals = extractLiteralUnion(checker, m);
    if (rLiterals || mLiterals) {
      if (!rLiterals || !mLiterals || rLiterals.join("|") !== mLiterals.join("|")) {
        return [
          `${path}: union mismatch (${rendererLabel}=${checker.typeToString(r)}, ${mainLabel}=${checker.typeToString(m)})`,
        ];
      }
      return [];
    }

    if (checker.typeToString(r) !== checker.typeToString(m)) {
      return [
        `${path}: type mismatch (${rendererLabel}=${checker.typeToString(r)}, ${mainLabel}=${checker.typeToString(m)})`,
      ];
    }

    return [];
  } finally {
    if (visitKey) {
      visited.delete(visitKey);
    }
  }
};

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
        const dbSecondaryElem = getArrayElementType(checker, checker.getTypeOfSymbol(mProp));
        if (!dbSecondaryElem.getProperty("stressMix")) {
          omissions.add("ForgeExplorerReport.secondarySurvival[].stressMix");
        }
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
            "ForgeSecondarySurvival.margin",
            "ForgeSecondarySurvival.stressMix",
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

  describe("margin types (Milestone 9)", () => {
    it("ForgeMarginReport and sub-types strictly match db.ts StoredMarginReport (fields, optionality, unions)", () => {
      const dbStoredMargin = findDeclaredType(ctx, DB_TS, "StoredMarginReport");
      const rendererMargin = findDeclaredType(ctx, GLOBAL_DTS, "ForgeMarginReport");
      expect(
        checkStrictContract(
          checker,
          rendererMargin,
          dbStoredMargin,
          "ForgeMarginReport",
          "global.d.ts:ForgeMarginReport",
          "db.ts:StoredMarginReport"
        )
      ).toEqual([]);

      const rendererAxis = findDeclaredType(ctx, GLOBAL_DTS, "ForgeMarginAxisResult");
      const dbAxis = getArrayElementType(checker, getPropType(checker, dbStoredMargin, "margins"));
      expect(
        checkStrictContract(
          checker,
          rendererAxis,
          dbAxis,
          "ForgeMarginAxisResult",
          "global.d.ts:ForgeMarginAxisResult",
          'db.ts:StoredMarginReport["margins"][]'
        )
      ).toEqual([]);

      const rendererCombined = findDeclaredType(ctx, GLOBAL_DTS, "ForgeMarginCombinedFault");
      const dbCombined = getArrayElementType(checker, getPropType(checker, dbStoredMargin, "combined"));
      expect(
        checkStrictContract(
          checker,
          rendererCombined,
          dbCombined,
          "ForgeMarginCombinedFault",
          "global.d.ts:ForgeMarginCombinedFault",
          'db.ts:StoredMarginReport["combined"][]'
        )
      ).toEqual([]);
    });

    it("ForgeMarginReport matches labs/margin.ts:MarginReport (with only domain omitted as in db.ts)", () => {
      const mainMargin = findDeclaredType(ctx, MARGIN_TS, "MarginReport");
      const rendererMargin = findDeclaredType(ctx, GLOBAL_DTS, "ForgeMarginReport");
      expect(
        checkStrictContract(
          checker,
          rendererMargin,
          mainMargin,
          "ForgeMarginReport",
          "global.d.ts:ForgeMarginReport",
          "labs/margin.ts:MarginReport",
          new Set(["ForgeMarginReport.domain"])
        )
      ).toEqual([]);
    });

    it("ForgeExplorerReport.margin and ForgeSecondarySurvival.margin are optional and strictly match db.ts", () => {
      const explorerType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
      const rExplorerMargin = explorerType.getProperty("margin");
      const dbExplorerMargin = stripNullish(dbExplorerType).getProperty("margin");
      expect(rExplorerMargin).toBeDefined();
      expect(dbExplorerMargin).toBeDefined();
      expect((rExplorerMargin!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect((dbExplorerMargin!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(
        checkStrictContract(
          checker,
          checker.getTypeOfSymbol(rExplorerMargin!),
          checker.getTypeOfSymbol(dbExplorerMargin!),
          "ForgeExplorerReport.margin",
          "global.d.ts:ForgeExplorerReport.margin",
          'db.ts:LabResults["explorer"]["margin"]'
        )
      ).toEqual([]);

      const secondaryType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeSecondarySurvival");
      const dbSecondaryEntry = findDeclaredType(ctx, DB_TS, "SecondarySurvivalEntry");
      const rSecMargin = secondaryType.getProperty("margin");
      const dbSecMargin = dbSecondaryEntry.getProperty("margin");
      expect(rSecMargin).toBeDefined();
      expect(dbSecMargin).toBeDefined();
      expect((rSecMargin!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect((dbSecMargin!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(
        checkStrictContract(
          checker,
          checker.getTypeOfSymbol(rSecMargin!),
          checker.getTypeOfSymbol(dbSecMargin!),
          "ForgeSecondarySurvival.margin",
          "global.d.ts:ForgeSecondarySurvival.margin",
          'db.ts:SecondarySurvivalEntry["margin"]'
        )
      ).toEqual([]);
    });

    it("strict margin check catches field, optionality, and union drift", () => {
      const driftedGlobal = `
        export {};
        declare global {
          interface ForgeMarginAxisResult {
            axis: string;
            label: string;
            subsystem: string;
            variable: string;
            direction: string;
            basis: string;
            nominalVerdict: string;
            nominalValue?: number;
            flipFactor?: number;
            flipValue?: number;
            flipVerdict?: string;
            headroomPct?: number;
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
            stoppedBecause: "complete" | "budget" | "cancelled";
            notReached: string[];
            noAxes?: { domain: string; why: string };
            error?: string;
          }
        }
      `;
      const driftedCtx = createContractProgram({ [GLOBAL_DTS]: driftedGlobal });
      const errors = checkStrictContract(
        driftedCtx.checker,
        findDeclaredType(driftedCtx, GLOBAL_DTS, "ForgeMarginReport"),
        findDeclaredType(driftedCtx, DB_TS, "StoredMarginReport"),
        "ForgeMarginReport",
        "synthetic:ForgeMarginReport",
        "db.ts:StoredMarginReport"
      );
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.stringContaining("ForgeMarginReport.margins[].direction: union mismatch"),
          expect.stringContaining("ForgeMarginReport.stoppedBecause: union mismatch"),
          expect.stringContaining("ForgeMarginReport.notReached: optionality mismatch"),
        ])
      );
    });
  });

  describe("stressMix types (Milestone 9)", () => {
    const dbExplorerObj = stripNullish(dbExplorerType);
    const dbStressMixProp = dbExplorerObj.getProperty("stressMix");

    it("declares ForgeStressMixReport and optional stressMix on explorer and secondary survival", () => {
      const stressMixType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeStressMixReport");
      expect(stressMixType.getProperty("subsystems")).toBeDefined();
      expect(stressMixType.getProperty("stoppedBecause")).toBeDefined();

      const explorerType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
      const explorerStressMix = explorerType.getProperty("stressMix");
      expect(explorerStressMix).toBeDefined();
      expect((explorerStressMix!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const secondaryType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeSecondarySurvival");
      const secondaryStressMix = secondaryType.getProperty("stressMix");
      expect(secondaryStressMix).toBeDefined();
      expect((secondaryStressMix!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
    });

    it("strictly matches db.ts:StoredStressMixReport when db.ts declares stressMix", () => {
      if (!dbStressMixProp) {
        return;
      }

      const rendererStressMix = findDeclaredType(ctx, GLOBAL_DTS, "ForgeStressMixReport");
      const dbStoredStressMix = tryFindDeclaredType(ctx, DB_TS, "StoredStressMixReport");
      if (dbStoredStressMix) {
        expect(
          checkStrictContract(
            checker,
            rendererStressMix,
            dbStoredStressMix,
            "ForgeStressMixReport",
            "global.d.ts:ForgeStressMixReport",
            "db.ts:StoredStressMixReport"
          )
        ).toEqual([]);
      }

      const explorerType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
      const rExplorerStressMix = explorerType.getProperty("stressMix")!;
      expect((dbStressMixProp.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(
        checkStrictContract(
          checker,
          checker.getTypeOfSymbol(rExplorerStressMix),
          checker.getTypeOfSymbol(dbStressMixProp),
          "ForgeExplorerReport.stressMix",
          "global.d.ts:ForgeExplorerReport.stressMix",
          'db.ts:LabResults["explorer"]["stressMix"]'
        )
      ).toEqual([]);

      const dbSecondaryEntry = findDeclaredType(ctx, DB_TS, "SecondarySurvivalEntry");
      const dbSecStressMix = dbSecondaryEntry.getProperty("stressMix");
      expect(dbSecStressMix).toBeDefined();
      const secondaryType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeSecondarySurvival");
      const rSecStressMix = secondaryType.getProperty("stressMix")!;
      expect((dbSecStressMix!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);
      expect(
        checkStrictContract(
          checker,
          checker.getTypeOfSymbol(rSecStressMix),
          checker.getTypeOfSymbol(dbSecStressMix!),
          "ForgeSecondarySurvival.stressMix",
          "global.d.ts:ForgeSecondarySurvival.stressMix",
          'db.ts:SecondarySurvivalEntry["stressMix"]'
        )
      ).toEqual([]);
    });

    it("passes strict comparison against a synthetic post-merge db.ts declaring StoredStressMixReport and stressMix", () => {
      const dbSource = readFileSync(DB_TS, "utf8");
      const postMergeDb = dbSource
        .replace(
          "export type SecondarySurvivalEntry = {",
          `export type StoredStressMixReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  subsystems: {
    subsystem: string;
    label: string;
    nominalVerdict: string;
    axes: {
      axis: string;
      label: string;
      variable: string;
      direction: "up" | "down";
      minFactor: number;
      maxFactor: number;
      worstFactor: number;
      basis: string;
    }[];
    corner?: {
      factors: Record<string, number>;
      verdict: string;
      held: boolean;
      note?: string;
      error?: string;
    };
    sample?: {
      seed: number;
      trials: number;
      held: number;
      broke: number;
      notRun?: number;
      share: number;
      wilsonLow: number;
      wilsonHigh: number;
      label: string;
    };
    labCalls: number;
    noLine?: string;
    error?: string;
  }[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
  notReached?: string[];
  noAxes?: { domain: string; why: string };
  error?: string;
};

export type SecondarySurvivalEntry = {`
        )
        .replace(
          "  margin?: StoredMarginReport;\n  /**",
          "  margin?: StoredMarginReport;\n  stressMix?: StoredStressMixReport;\n  /**"
        )
        .replace(
          "    margin?: StoredMarginReport;\n    /**",
          "    margin?: StoredMarginReport;\n    stressMix?: StoredStressMixReport;\n    /**"
        );

      const postMergeCtx = createContractProgram({ [DB_TS]: postMergeDb });
      const pmChecker = postMergeCtx.checker;
      const pmStored = findDeclaredType(postMergeCtx, DB_TS, "StoredStressMixReport");
      const pmRenderer = findDeclaredType(postMergeCtx, GLOBAL_DTS, "ForgeStressMixReport");

      expect(
        checkStrictContract(
          pmChecker,
          pmRenderer,
          pmStored,
          "ForgeStressMixReport",
          "global.d.ts:ForgeStressMixReport",
          "postMergeDb.ts:StoredStressMixReport"
        )
      ).toEqual([]);

      const pmExplorer = getPropType(pmChecker, findDeclaredType(postMergeCtx, DB_TS, "LabResults"), "explorer");
      const pmDbStressMix = stripNullish(pmExplorer).getProperty("stressMix")!;
      const pmRExplorer = findDeclaredType(postMergeCtx, GLOBAL_DTS, "ForgeExplorerReport").getProperty("stressMix")!;
      expect(
        checkStrictContract(
          pmChecker,
          pmChecker.getTypeOfSymbol(pmRExplorer),
          pmChecker.getTypeOfSymbol(pmDbStressMix),
          "ForgeExplorerReport.stressMix",
          "global.d.ts:ForgeExplorerReport.stressMix",
          'postMergeDb.ts:LabResults["explorer"]["stressMix"]'
        )
      ).toEqual([]);

      const pmDbSecondary = findDeclaredType(postMergeCtx, DB_TS, "SecondarySurvivalEntry").getProperty("stressMix")!;
      const pmRSecondary = findDeclaredType(postMergeCtx, GLOBAL_DTS, "ForgeSecondarySurvival").getProperty("stressMix")!;
      expect(
        checkStrictContract(
          pmChecker,
          pmChecker.getTypeOfSymbol(pmRSecondary),
          pmChecker.getTypeOfSymbol(pmDbSecondary),
          "ForgeSecondarySurvival.stressMix",
          "global.d.ts:ForgeSecondarySurvival.stressMix",
          'postMergeDb.ts:SecondarySurvivalEntry["stressMix"]'
        )
      ).toEqual([]);
    });
  });

  describe("margin and stress-mix exports", () => {
    const renderer = (...file: string[]) =>
      readFileSync(resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "features", "projects", ...file), "utf8");

    it("includes the margin and stress-mix section in JobExport, JobExportPdf, and renderTextPdf", () => {
      const mdExport = renderer("JobExport.tsx");
      const pdfExport = renderer("JobExportPdf.tsx");
      const textPdf = renderer("renderTextPdf.ts");
      const marginFormat = renderer("marginFormat.ts");

      expect(mdExport).toMatch(/## Margins and combined stress mix/);
      expect(mdExport).toMatch(/formatMarginMarkdown/);
      expect(mdExport).toMatch(/Worst-case corner verdict/);
      expect(mdExport).toMatch(/Wilson interval/);
      expect(mdExport).toMatch(/SAMPLE_SHARE_EXACT_LABEL/);

      expect(pdfExport).toMatch(/formatMarginPdfSection/);
      expect(pdfExport).toMatch(/buildMarginPdfBlocks/);
      expect(textPdf).toMatch(/buildMarginPdfBlocks/);
      expect(textPdf).toMatch(/formatMarginTextLines/);

      expect(marginFormat).toMatch(/Margins and combined stress mix/);
      expect(marginFormat).toMatch(/share of sampled combinations within these ranges/);
      expect(marginFormat).toMatch(/Wilson interval/);
      expect(marginFormat).toMatch(/worst-case corner/i);
    });

    it("mounts MarginPanel in SurvivalPanel, CandidateTree (primary and secondary), and the stress section", () => {
      /*
       * The project view's own margin and hardening panels moved out of
       * ProjectDetails into workshop/StressAndRepairs, which is where survival
       * and redesign now live. The same panels are mounted and fed from the
       * same explorer report, so this reads them there.
       */
      const survival = renderer("SurvivalPanel.tsx");
      const tree = renderer("CandidateTree.tsx");
      const stress = renderer("workshop", "StressAndRepairs.tsx");

      expect(survival).toMatch(/<MarginPanel\b/);
      expect((tree.match(/<MarginPanel\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
      expect(stress).toMatch(/<MarginPanel\b/);
      expect(stress).toMatch(/margin=\{explorer\?\.margin\}/);
      expect(stress).toMatch(/stressMix=\{explorer\?\.stressMix\}/);
      // And the hardening result beside it, which shared the same home.
      expect(stress).toMatch(/<HardeningPanel\b/);
    });
  });

  describe("buildRoute types (Milestone 11)", () => {
    const dbExplorerObj = stripNullish(dbExplorerType);
    const dbBuildRouteProp = dbExplorerObj.getProperty("buildRoute");

    it("strictly matches ForgeBuildRoute and ForgeExplorerReport.buildRoute against db.ts", () => {
      expect(dbBuildRouteProp).toBeDefined();
      expect((dbBuildRouteProp!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      const rendererBuildRoute = findDeclaredType(ctx, GLOBAL_DTS, "ForgeBuildRoute");
      expect(
        checkStrictContract(
          checker,
          rendererBuildRoute,
          checker.getTypeOfSymbol(dbBuildRouteProp!),
          "ForgeBuildRoute",
          "global.d.ts:ForgeBuildRoute",
          'db.ts:LabResults["explorer"]["buildRoute"]'
        )
      ).toEqual([]);

      const explorerType = findDeclaredType(ctx, GLOBAL_DTS, "ForgeExplorerReport");
      const rExplorerBuildRoute = explorerType.getProperty("buildRoute");
      expect(rExplorerBuildRoute).toBeDefined();
      expect((rExplorerBuildRoute!.flags & ts.SymbolFlags.Optional) !== 0).toBe(true);

      expect(
        checkStrictContract(
          checker,
          checker.getTypeOfSymbol(rExplorerBuildRoute!),
          checker.getTypeOfSymbol(dbBuildRouteProp!),
          "ForgeExplorerReport.buildRoute",
          "global.d.ts:ForgeExplorerReport.buildRoute",
          'db.ts:LabResults["explorer"]["buildRoute"]'
        )
      ).toEqual([]);
    });

    it("fails when a synthetic drifted ForgeBuildRoute mismatches stage union, verdict union, or optionality", () => {
      const syntheticGlobal = `
        export {};
        declare global {
          interface ForgeMeasurement {
            key: string;
            label: string;
            value: string;
          }
          interface ForgeBuildRouteStep {
            order: number;
            action: string;
            successCriterion: string;
            grounding: ForgeMeasurement[];
            assumptions: string[];
            costEstimate: { usd: number | null; note?: string };
            timeEstimate?: { days: number | null; note?: string };
          }
          interface ForgeBuildRoute {
            candidateId: string;
            candidateTitle: string;
            prediction: boolean;
            steps: ForgeBuildRouteStep[];
            measured: ForgeMeasurement[];
            unmeasured: string[];
            designChanges?: {
              stage: "repair" | "other";
              subsystem?: string;
              label: string;
              variable: string;
              from: number | string;
              to: number | string;
              why: string;
            }[];
            designNote?: string;
            knownBreaks?: string[];
            verdict?: "walkable" | "blocked";
            blockingConstraint?: string;
            constraintGaps?: string[];
            totalEstimatedCostUsd?: number | null;
            totalEstimatedTimeDays?: number | null;
            error?: string;
          }
        }
      `;
      const syntheticCtx = createContractProgram({ [GLOBAL_DTS]: syntheticGlobal });
      const rendererType = findDeclaredType(syntheticCtx, GLOBAL_DTS, "ForgeBuildRoute");
      const dbLabResults = findDeclaredType(syntheticCtx, DB_TS, "LabResults");
      const dbRouteType = getPropType(
        syntheticCtx.checker,
        getPropType(syntheticCtx.checker, dbLabResults, "explorer"),
        "buildRoute"
      );

      const errors = checkStrictContract(
        syntheticCtx.checker,
        rendererType,
        dbRouteType,
        "ForgeBuildRoute",
        "synthetic:ForgeBuildRoute",
        'db.ts:LabResults["explorer"]["buildRoute"]'
      );
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.stringContaining("ForgeBuildRoute.steps[].costEstimate: optionality mismatch"),
          expect.stringContaining("ForgeBuildRoute.designChanges[].stage: union mismatch"),
          expect.stringContaining("ForgeBuildRoute.verdict: union mismatch"),
        ])
      );
    });

    it("wires explorer and buildRoute into JobExport and JobExportPdf on the run history", () => {
      /*
       * The run-history exports moved out of ProjectDetails and into
       * workshop/RunHistoryPanel, so this reads them there. The guarantee is
       * unchanged and checked in two halves rather than one, because the
       * explicit `buildRoute=` prop is now redundant: both components resolve
       * `buildRoute ?? job.buildRoute ?? explorer?.buildRoute`, so handing them
       * the explorer is what makes the markdown and the PDF carry the route.
       */
      const panel = readFileSync(
        resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "features", "projects", "workshop", "RunHistoryPanel.tsx"),
        "utf8"
      );

      expect((panel.match(/explorer=\{selectedJobExplorer \?\? undefined\}/g) ?? []).length).toBeGreaterThanOrEqual(2);
      expect(panel).toMatch(/<JobExport\b/);
      expect(panel).toMatch(/<JobExportPdf\b/);

      for (const name of ["JobExport.tsx", "JobExportPdf.tsx"]) {
        const source = readFileSync(
          resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "features", "projects", name),
          "utf8"
        );
        expect(source).toMatch(/buildRoute \?\? job\??\.buildRoute \?\? resolvedExplorer\?\.buildRoute/);
      }
    });
  });
});
