import { resolve } from "node:path";
import ts from "typescript";

/**
 * Builds the TypeScript program renderer-contract.test.ts checks the renderer's
 * declarations against, optionally with some files' text replaced (the
 * synthetic drift tests).
 */

// This file is in src/__tests__/helpers, one level below the test.
export const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..", "..");
export const GLOBAL_DTS = resolve(REPO_ROOT, "apps", "desktop-renderer", "src", "global.d.ts");
export const VARIATION_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "variation.ts");
export const REDESIGN_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign.ts");
export const REDESIGN_PATH_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "redesign-path.ts");
export const MARGIN_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "labs", "margin.ts");
export const DB_TS = resolve(REPO_ROOT, "apps", "desktop-main", "src", "db.ts");

export const ALL_FILES = [GLOBAL_DTS, VARIATION_TS, REDESIGN_TS, REDESIGN_PATH_TS, MARGIN_TS, DB_TS];

export const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  esModuleInterop: true,
  types: ["node"],
};

let sourceFilesParsed = 0;

/**
 * Parsed source files shared by every program this module builds, keyed by
 * path and language version. A program used to parse all 177 of its files (the
 * contract files, what they import, the TypeScript libs and @types/node) from
 * scratch, although the drift tests only ever replace one or three of them.
 *
 * Sharing is safe: TypeScript's language service shares SourceFiles between
 * programs the same way. A file is bound once, and each program's checker keeps
 * its own symbol links and merged globals. Overridden files are never cached,
 * so an override is seen only by the program it was given to.
 */
const sharedSourceFiles = new Map<string, ts.SourceFile>();

const sourceFileKey = (fileName: string, languageVersionOrOptions: ts.ScriptTarget | ts.CreateSourceFileOptions): string =>
  `${resolve(fileName)}|${typeof languageVersionOrOptions === "object" ? JSON.stringify(languageVersionOrOptions) : languageVersionOrOptions}`;

/** How many source files the programs built so far have parsed, overrides included. */
export const parsedSourceFileCount = (): number => sourceFilesParsed;

export type ContractContext = {
  program: ts.Program;
  checker: ts.TypeChecker;
};

export const createContractProgram = (overrides?: Record<string, string>): ContractContext => {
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
        sourceFilesParsed += 1;
        return ts.createSourceFile(fileName, overrideContent, languageVersionOrOptions);
      }
      const key = sourceFileKey(fileName, languageVersionOrOptions);
      const shared = shouldCreateNewSourceFile ? undefined : sharedSourceFiles.get(key);
      if (shared) return shared;
      sourceFilesParsed += 1;
      const sourceFile = baseHost.getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
      if (sourceFile) sharedSourceFiles.set(key, sourceFile);
      return sourceFile;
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
