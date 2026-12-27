// Read only the supplied text. Never load a compiler, plugin or tsconfig from the project.
const fs = require("node:fs");
const path = require("node:path");
const ts = require(process.argv[2]);
const mode = process.argv[3] || "--outline";
const files = JSON.parse(fs.readFileSync(0, "utf8"));

function outline([name, text]) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, false);
  const position = (offset) => file.getLineAndCharacterOfPosition(offset).line + 1;
  const symbols = [];
  const imports = new Set();
  for (const statement of file.statements) {
    if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.add(statement.moduleSpecifier.text.slice(0, 160));
    }
    const items = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
    for (const item of items) {
      if (item.name && ts.isIdentifier(item.name) && symbols.length < 60) {
        symbols.push([position(item.name.getStart(file)), item.name.text.slice(0, 100)]);
      }
    }
  }
  const issue = file.parseDiagnostics[0];
  return {
    symbols,
    imports: [...imports].slice(0, 40),
    error: issue
      ? "L" + position(issue.start ?? 0) + " TS" + issue.code + " " +
        ts.flattenDiagnosticMessageText(issue.messageText, "\n").slice(0, 300)
      : null,
  };
}

const FALLBACK_LIB = `
interface Object {}
interface Function {}
interface String { length: number; trim(): string; slice(s?: number, e?: number): string; split(sep: string | RegExp): string[]; includes(s: string): boolean; startsWith(s: string): boolean; endsWith(s: string): boolean; replace(a: string | RegExp, b: string): string; toLowerCase(): string; toUpperCase(): string; }
interface Number { toFixed(digits?: number): string; toString(radix?: number): string; }
interface Boolean {}
interface RegExp { test(s: string): boolean; exec(s: string): RegExpExecArray | null; }
interface RegExpExecArray extends Array<string> { index: number; input: string; }
interface IArguments { length: number; }
interface Symbol {}
interface Array<T> { length: number; push(...items: T[]): number; pop(): T | undefined; map<U>(fn: (v: T, i: number) => U): U[]; filter(fn: (v: T, i: number) => unknown): T[]; find(fn: (v: T, i: number) => unknown): T | undefined; some(fn: (v: T, i: number) => unknown): boolean; every(fn: (v: T, i: number) => unknown): boolean; join(sep?: string): string; slice(s?: number, e?: number): T[]; includes(v: T): boolean; [n: number]: T; }
interface ReadonlyArray<T> { readonly length: number; map<U>(fn: (v: T, i: number) => U): U[]; filter(fn: (v: T, i: number) => unknown): T[]; readonly [n: number]: T; }
interface PromiseLike<T> { then<TResult1 = T, TResult2 = never>(onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2>; }
interface Promise<T> extends PromiseLike<T> { catch<TResult = never>(onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<T | TResult>; finally(onfinally?: (() => void) | null): Promise<T>; }
interface PromiseConstructor { resolve<T>(value: T | PromiseLike<T>): Promise<T>; reject<T = never>(reason?: any): Promise<T>; all<T>(values: ReadonlyArray<T | PromiseLike<T>>): Promise<T[]>; new <T>(executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: any) => void) => void): Promise<T>; }
declare var Promise: PromiseConstructor;
interface Map<K, V> { get(k: K): V | undefined; set(k: K, v: V): this; has(k: K): boolean; delete(k: K): boolean; readonly size: number; }
declare var Map: { new <K = any, V = any>(): Map<K, V>; };
interface Set<T> { add(v: T): this; has(v: T): boolean; delete(v: T): boolean; readonly size: number; }
declare var Set: { new <T = any>(values?: ReadonlyArray<T> | null): Set<T>; };
interface Error { name: string; message: string; stack?: string; }
declare var Error: { new (message?: string): Error; (message?: string): Error; };
interface Date { getTime(): number; toISOString(): string; }
declare var Date: { new (v?: string | number | Date): Date; now(): number; };
type Partial<T> = { [P in keyof T]?: T[P]; };
type Required<T> = { [P in keyof T]-?: T[P]; };
type Readonly<T> = { readonly [P in keyof T]: T[P]; };
type Pick<T, K extends keyof T> = { [P in K]: T[P]; };
type Omit<T, K extends keyof any> = Pick<T, Exclude<keyof T, K>>;
type Exclude<T, U> = T extends U ? never : T;
type Record<K extends keyof any, T> = { [P in K]: T; };
type ReturnType<T extends (...args: any) => any> = T extends (...args: any) => infer R ? R : any;
declare var JSON: { parse(text: string): any; stringify(value: any, replacer?: any, space?: any): string; };
declare var Math: { min(...v: number[]): number; max(...v: number[]): number; floor(x: number): number; ceil(x: number): number; round(x: number): number; abs(x: number): number; };
declare var console: { log(...a: any[]): void; warn(...a: any[]): void; error(...a: any[]): void; };
declare var Object: { keys(o: object): string[]; values<T>(o: Record<string, T>): T[]; entries<T>(o: Record<string, T>): [string, T][]; assign<T, U>(t: T, s: U): T & U; };
declare namespace JSX { interface IntrinsicElements { [elemName: string]: any; } }
`;

function typecheck(entries) {
  const virtualRoot = "/project";
  const fileMap = new Map();
  const relByVirtual = new Map();
  for (const [rel, text] of entries) {
    const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "");
    const full = path.posix.join(virtualRoot, clean);
    fileMap.set(full, text);
    relByVirtual.set(full, clean);
  }

  // Locate optional bundled TypeScript lib.*.d.ts files only beside typescript.js.
  const compilerDir = path.dirname(path.resolve(process.argv[2]));
  const libDirs = [path.join(compilerDir, "ts-libs"), compilerDir];
  const libCache = new Map();
  let defaultLibName = "lib.fallback.d.ts";
  let hasRealLib = false;
  for (const dir of libDirs) {
    for (const candidate of ["lib.es2022.full.d.ts", "lib.es2022.d.ts", "lib.d.ts"]) {
      if (fs.existsSync(path.join(dir, candidate))) {
        hasRealLib = true;
        defaultLibName = candidate;
        libCache.set("__dir__", dir);
        break;
      }
    }
    if (hasRealLib) break;
  }

  function readBundledLib(fileName) {
    const base = path.posix.basename(fileName);
    if (!/^lib(?:\.[a-z0-9_-]+)*\.d\.ts$/i.test(base)) return undefined;
    if (libCache.has(base)) return libCache.get(base);
    if (!hasRealLib) {
      return base === "lib.fallback.d.ts" ? FALLBACK_LIB : undefined;
    }
    const diskPath = path.join(libCache.get("__dir__"), base);
    if (!fs.existsSync(diskPath)) return undefined;
    const text = fs.readFileSync(diskPath, "utf8");
    libCache.set(base, text);
    return text;
  }

  const options = {
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler ?? ts.ModuleResolutionKind.NodeJs,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    checkJs: false,
    skipLibCheck: true,
    isolatedModules: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    noLib: !hasRealLib,
  };

  const resolveExts = ["", ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs"];
  const indexExts = ["/index.ts", "/index.tsx", "/index.d.ts", "/index.js", "/index.jsx"];

  function resolveRelative(specifier, containingFile) {
    if (!specifier.startsWith(".")) return undefined;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(containingFile), specifier));
    const candidates = [base];
    if (/\.(?:mjs|cjs|js|jsx)$/i.test(base)) {
      const stem = base.replace(/\.(?:mjs|cjs|js|jsx)$/i, "");
      candidates.push(stem + ".ts", stem + ".tsx", stem + ".mts", stem + ".cts", stem + ".d.ts");
    }
    for (const c of candidates) {
      for (const ext of resolveExts) {
        const hit = c + ext;
        if (fileMap.has(hit)) return hit;
      }
      for (const idx of indexExts) {
        const hit = c + idx;
        if (fileMap.has(hit)) return hit;
      }
    }
    return undefined;
  }

  const rootNames = [...fileMap.keys()];
  if (!hasRealLib) {
    const fallbackPath = "/__lib__/lib.fallback.d.ts";
    fileMap.set(fallbackPath, FALLBACK_LIB);
    rootNames.unshift(fallbackPath);
  }

  const host = {
    getSourceFile(fileName, languageVersion) {
      if (fileMap.has(fileName)) {
        return ts.createSourceFile(fileName, fileMap.get(fileName), languageVersion, true);
      }
      const libText = readBundledLib(fileName);
      if (libText !== undefined) {
        return ts.createSourceFile(fileName, libText, languageVersion, true);
      }
      return undefined;
    },
    getDefaultLibLocation: () => "/__lib__",
    getDefaultLibFileName: () => `/__lib__/${defaultLibName}`,
    writeFile: () => {},
    getCurrentDirectory: () => virtualRoot,
    getDirectories: () => [],
    fileExists: (fileName) => fileMap.has(fileName) || readBundledLib(fileName) !== undefined,
    readFile: (fileName) => fileMap.get(fileName) ?? readBundledLib(fileName),
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    resolveModuleNames(moduleNames, containingFile) {
      return moduleNames.map((specifier) => {
        const resolved = resolveRelative(specifier, containingFile);
        if (!resolved) return undefined;
        const ext = path.posix.extname(resolved).toLowerCase();
        const extension =
          ext === ".tsx" ? ts.Extension.Tsx :
          ext === ".jsx" ? ts.Extension.Jsx :
          ext === ".js" || ext === ".mjs" || ext === ".cjs" ? ts.Extension.Js :
          resolved.endsWith(".d.ts") ? ts.Extension.Dts : ts.Extension.Ts;
        return { resolvedFileName: resolved, isExternalLibraryImport: false, extension };
      });
    },
  };

  const program = ts.createProgram(rootNames, options, host);
  const rawDiagnostics = ts.getPreEmitDiagnostics(program);
  const diagnostics = [];

  for (const diag of rawDiagnostics) {
    if (!diag.file) continue;
    const rel = relByVirtual.get(diag.file.fileName);
    if (!rel) continue;
    const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ").slice(0, 300);
    // Ignore unresolved external npm packages (e.g. react, zod) because offline checking does not inspect node_modules.
    // Still keep TS2307 for broken relative imports ("./..." or "../...").
    if ((diag.code === 2307 || diag.code === 2792) && !/Cannot find module ['"]\./.test(msg)) {
      continue;
    }
    if (diag.code === 2875 && /react\/jsx-runtime/.test(msg)) {
      continue;
    }
    const pos = diag.start !== undefined
      ? diag.file.getLineAndCharacterOfPosition(diag.start)
      : { line: 0, character: 0 };
    diagnostics.push({
      file: rel,
      line: pos.line + 1,
      col: pos.character + 1,
      code: "TS" + diag.code,
      severity: diag.category === ts.DiagnosticCategory.Warning ? "warning" : "error",
      message: msg,
    });
  }

  return {
    engine: hasRealLib ? "typescript" : "typescript-core",
    files: entries.length,
    diagnostics: diagnostics.slice(0, 40),
    truncated: diagnostics.length > 40,
  };
}

if (mode === "--typecheck") {
  process.stdout.write(JSON.stringify(typecheck(files)));
} else {
  process.stdout.write(JSON.stringify(files.map(outline)));
}
