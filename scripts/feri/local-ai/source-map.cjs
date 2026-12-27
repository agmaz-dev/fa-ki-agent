// Read only the supplied text. Never load a compiler, plugin or tsconfig from the project.
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const ts = require(process.argv[2]);
const mode = process.argv[3] || "--outline";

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

if (mode === "--lsp-daemon") {
  runLspDaemon();
} else {
  const files = JSON.parse(fs.readFileSync(0, "utf8"));
  if (mode === "--typecheck") {
    process.stdout.write(JSON.stringify(typecheck(files)));
  } else if (mode === "--lsp") {
    process.stdout.write(JSON.stringify(runLanguageService(files)));
  } else {
    process.stdout.write(JSON.stringify(files.map(outline)));
  }
}

function createLanguageServiceSession(rootInput) {
  // Strictly read-only persistent TypeScript LanguageService over a project folder
  // (reads .d.ts in node_modules, never loads compiler plugins or executes project JS).
  let root = path.resolve(rootInput);
  try {
    root = fs.realpathSync(root);
  } catch {
    // Keep resolved path if realpath fails.
  }
  const realRoot = root;
  const skipDirs = new Set([".git", ".next", "__pycache__", ".venv", "venv", "dist", "build", "coverage", ".turbo"]);
  const sourceExts = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

  const compilerDir = path.dirname(path.resolve(process.argv[2]));
  const libDirs = [path.join(compilerDir, "ts-libs"), compilerDir];
  let bundledLibDir = null;
  let realLibDir = null;
  let defaultLibName = "lib.fallback.d.ts";
  for (const dir of libDirs) {
    for (const cand of ["lib.es2022.full.d.ts", "lib.es2022.d.ts", "lib.d.ts"]) {
      if (fs.existsSync(path.join(dir, cand))) {
        bundledLibDir = dir;
        try {
          realLibDir = fs.realpathSync(dir);
        } catch {
          realLibDir = dir;
        }
        defaultLibName = cand;
        break;
      }
    }
    if (bundledLibDir) break;
  }

  function isSafeInside(baseDir, candidate) {
    const resolved = path.resolve(candidate);
    return resolved === baseDir || resolved.startsWith(baseDir + path.sep);
  }

  function resolveAllowedPath(fileName) {
    const resolved = path.resolve(fileName);
    const base = path.basename(resolved);
    const inLib = bundledLibDir && isSafeInside(bundledLibDir, resolved) && /^lib(?:\.[a-z0-9_-]+)*\.d\.ts$/i.test(base);
    const inProj = isSafeInside(root, resolved) || isSafeInside(realRoot, resolved);
    if (!inLib && !inProj) return null;
    try {
      const real = fs.realpathSync(resolved);
      if (inLib && realLibDir && isSafeInside(realLibDir, real)) return real;
      if (inProj && isSafeInside(realRoot, real)) return real;
      return null;
    } catch {
      return null;
    }
  }

  // Per-file snapshot cache: fileName -> { version, mtimeMs, size, text, immutable }
  const fileCache = new Map();
  let nextVersion = 1;
  let projectVersion = 1;

  function isImmutablePath(fileName) {
    const resolved = path.resolve(fileName);
    if (bundledLibDir && isSafeInside(bundledLibDir, resolved)) return true;
    const rel = isSafeInside(root, resolved) ? path.relative(root, resolved) : "";
    return rel.split(path.sep).includes("node_modules");
  }

  function syncFile(fileName, forceCheckContent = false) {
    const base = path.basename(path.resolve(fileName));
    if (!bundledLibDir && base === "lib.fallback.d.ts") {
      if (!fileCache.has(fileName)) {
        fileCache.set(fileName, { version: 1, mtimeMs: 0, size: FALLBACK_LIB.length, text: FALLBACK_LIB, immutable: true });
      }
      return fileCache.get(fileName);
    }
    const existing = fileCache.get(fileName);
    if (existing && existing.immutable) return existing;

    const real = resolveAllowedPath(fileName);
    if (!real) {
      if (existing) {
        fileCache.delete(fileName);
        projectVersion += 1;
      }
      return null;
    }
    try {
      const stat = fs.statSync(real);
      if (!stat.isFile() || stat.size > 1024 * 1024) {
        fileCache.delete(fileName);
        return null;
      }
      const immutable = isImmutablePath(real);
      if (existing && !forceCheckContent && existing.mtimeMs === stat.mtimeMs && existing.size === stat.size) {
        return existing;
      }
      const text = fs.readFileSync(real, "utf8");
      if (existing && existing.text === text) {
        existing.mtimeMs = stat.mtimeMs;
        existing.size = stat.size;
        return existing;
      }
      nextVersion += 1;
      projectVersion += 1;
      const entry = { version: nextVersion, mtimeMs: stat.mtimeMs, size: stat.size, text, immutable };
      fileCache.set(fileName, entry);
      return entry;
    } catch {
      fileCache.delete(fileName);
      return null;
    }
  }

  function readSafeFile(fileName, forceCheckContent = false) {
    const entry = syncFile(fileName, forceCheckContent);
    return entry ? entry.text : undefined;
  }

  let compilerOptions = {};
  let tsconfigSig = "";
  function refreshCompilerOptions() {
    const tsconfigPath = path.join(root, "tsconfig.json");
    const entry = syncFile(tsconfigPath, false);
    const sig = entry ? `${entry.version}` : "none";
    if (sig === tsconfigSig) return;
    tsconfigSig = sig;
    const opts = {
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler ?? ts.ModuleResolutionKind.NodeJs,
      jsx: ts.JsxEmit.ReactJSX,
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      resolveJsonModule: true,
      isolatedModules: true,
      noLib: !bundledLibDir,
    };
    if (entry && entry.text) {
      const parsed = ts.parseConfigFileTextToJson(tsconfigPath, entry.text);
      if (parsed.config && typeof parsed.config.compilerOptions === "object" && parsed.config.compilerOptions) {
        const rawOpts = { ...parsed.config.compilerOptions };
        delete rawOpts.plugins;
        const converted = ts.convertCompilerOptionsFromJson(rawOpts, root);
        if (converted.options) {
          Object.assign(opts, converted.options, {
            noEmit: true,
            skipLibCheck: true,
            noLib: !bundledLibDir,
          });
          delete opts.plugins;
        }
      }
    }
    compilerOptions = opts;
    projectVersion += 1;
  }

  let rootFiles = [];
  let hasNodeModules = false;
  function refreshProjectFiles(targetFile = null) {
    refreshCompilerOptions();
    hasNodeModules = fs.existsSync(path.join(root, "node_modules"));
    const nextRoots = [];
    const deadline = Date.now() + 3000;
    function walk(dir) {
      if (Date.now() > deadline || nextRoots.length >= 400) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (Date.now() > deadline || nextRoots.length >= 400) return;
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || skipDirs.has(entry.name)) continue;
          walk(full);
        } else if (entry.isFile() && sourceExts.has(path.extname(entry.name).toLowerCase())) {
          nextRoots.push(full);
        }
      }
    }
    walk(root);
    if (targetFile && !nextRoots.includes(targetFile)) {
      nextRoots.unshift(targetFile);
    }
    if (!bundledLibDir) {
      nextRoots.unshift(path.join(compilerDir, "lib.fallback.d.ts"));
    }
    // Refresh mtime/content versions for active project source files so rapid edits invalidate snapshots immediately.
    for (const f of nextRoots) {
      if (f === targetFile || !isImmutablePath(f)) {
        syncFile(f, f === targetFile);
      }
    }
    if (nextRoots.length !== rootFiles.length || nextRoots.some((f, i) => f !== rootFiles[i])) {
      rootFiles = nextRoots;
      projectVersion += 1;
    }
  }

  refreshProjectFiles(null);

  const host = {
    getProjectVersion: () => String(projectVersion),
    getScriptFileNames: () => rootFiles,
    getScriptVersion: (fileName) => {
      const entry = syncFile(fileName, false);
      return entry ? String(entry.version) : "0";
    },
    getScriptSnapshot: (fileName) => {
      const entry = syncFile(fileName, false);
      return entry ? ts.ScriptSnapshot.fromString(entry.text) : undefined;
    },
    getCurrentDirectory: () => root,
    getCompilationSettings: () => compilerOptions,
    getDefaultLibFileName: () => path.join(bundledLibDir || compilerDir, defaultLibName),
    fileExists: (fileName) => {
      const base = path.basename(path.resolve(fileName));
      if (!bundledLibDir && base === "lib.fallback.d.ts") return true;
      const real = resolveAllowedPath(fileName);
      if (!real) return false;
      try {
        return fs.statSync(real).isFile();
      } catch {
        return false;
      }
    },
    readFile: (fileName) => readSafeFile(fileName, false),
    directoryExists: (dirName) => {
      const resolved = path.resolve(dirName);
      if (!isSafeInside(root, resolved) && !isSafeInside(realRoot, resolved) && !(bundledLibDir && isSafeInside(bundledLibDir, resolved))) {
        return false;
      }
      try {
        const real = fs.realpathSync(resolved);
        if (!isSafeInside(realRoot, real) && !(realLibDir && isSafeInside(realLibDir, real))) return false;
        return fs.statSync(real).isDirectory();
      } catch {
        return false;
      }
    },
    getDirectories: (dirName) => {
      const resolved = path.resolve(dirName);
      if (!isSafeInside(root, resolved) && !isSafeInside(realRoot, resolved)) return [];
      try {
        const realDir = fs.realpathSync(resolved);
        if (!isSafeInside(realRoot, realDir)) return [];
        return fs.readdirSync(realDir, { withFileTypes: true })
          .filter((e) => {
            if (e.isDirectory()) return true;
            if (!e.isSymbolicLink()) return false;
            try {
              const target = fs.realpathSync(path.join(realDir, e.name));
              return isSafeInside(realRoot, target) && fs.statSync(target).isDirectory();
            } catch {
              return false;
            }
          })
          .map((e) => e.name);
      } catch {
        return [];
      }
    },
    useCaseSensitiveFileNames: () => true,
  };

  const ls = ts.createLanguageService(host, ts.createDocumentRegistry());

  const relOf = (fileName) => {
    const resolved = path.resolve(fileName);
    if (isSafeInside(root, resolved)) return path.relative(root, resolved).replace(/\\/g, "/");
    return path.basename(resolved);
  };

  function query(req) {
    const action = req.action || "diagnostics";
    let targetFile = null;
    if (req.file) {
      const candidate = path.resolve(root, req.file);
      if (!isSafeInside(root, candidate) || readSafeFile(candidate, true) === undefined) {
        return { engine: "ts-language-service", error: `Datei nicht gefunden: ${req.file}` };
      }
      targetFile = candidate;
    }
    refreshProjectFiles(targetFile);
    const program = ls.getProgram();

    function resolveOffset(filePath, line, col, symbolName) {
      const sf = program && program.getSourceFile(filePath);
      if (!sf) return null;
      if (line > 0 && col > 0) {
        try {
          return sf.getPositionOfLineAndCharacter(line - 1, col - 1);
        } catch {
          return null;
        }
      }
      if (symbolName) {
        let best = null;
        let importFallback = null;
        function isInsideImport(node) {
          let cur = node.parent;
          while (cur) {
            if (ts.isImportDeclaration(cur)) return true;
            cur = cur.parent;
          }
          return false;
        }
        function visit(node) {
          if (best !== null) return;
          if (ts.isIdentifier(node) && node.text === symbolName) {
            const pos = node.getStart(sf);
            const lc = sf.getLineAndCharacterOfPosition(pos);
            if (!line || lc.line + 1 === line) {
              if (isInsideImport(node)) {
                if (importFallback === null) importFallback = pos;
              } else {
                best = pos;
                return;
              }
            }
          }
          ts.forEachChild(node, visit);
        }
        visit(sf);
        return best !== null ? best : importFallback;
      }
      return null;
    }

    function snippetAt(fileName, pos) {
      const sf = program && program.getSourceFile(fileName);
      if (!sf) return { line: 1, col: 1, preview: "" };
      const lc = sf.getLineAndCharacterOfPosition(pos);
      const lines = sf.text.split("\n");
      return {
        line: lc.line + 1,
        col: lc.character + 1,
        preview: (lines[lc.line] || "").trim().slice(0, 180),
      };
    }

    if (action === "diagnostics") {
      const targets = targetFile ? [targetFile] : rootFiles.filter((f) => isSafeInside(root, f));
      const diagnostics = [];
      for (const filePath of targets) {
        if (diagnostics.length >= 40) break;
        const list = [
          ...ls.getSyntacticDiagnostics(filePath),
          ...ls.getSemanticDiagnostics(filePath),
        ];
        for (const d of list) {
          if (diagnostics.length >= 40) break;
          const msg = ts.flattenDiagnosticMessageText(d.messageText, " ").slice(0, 300);
          if (!hasNodeModules && (d.code === 2307 || d.code === 2792) && !/Cannot find module ['"]\./.test(msg)) continue;
          if (!hasNodeModules && d.code === 2875 && /react\/jsx-runtime/.test(msg)) continue;
          const info = d.file && d.start !== undefined ? snippetAt(d.file.fileName, d.start) : { line: 1, col: 1 };
          diagnostics.push({
            file: relOf(filePath),
            line: info.line,
            col: info.col,
            code: "TS" + d.code,
            severity: d.category === ts.DiagnosticCategory.Warning ? "warning" : "error",
            message: msg,
          });
        }
      }
      return {
        engine: hasNodeModules ? "ts-language-service+node_modules" : "ts-language-service",
        files: targets.length,
        hasNodeModules,
        diagnostics,
      };
    }

    if (!targetFile) {
      return { engine: "ts-language-service", error: "Für definition/referenzen/info bitte pfad angeben." };
    }
    const offset = resolveOffset(targetFile, Number(req.line || 0), Number(req.col || 0), req.symbol || "");
    if (offset === null) {
      return { engine: "ts-language-service", error: `Position oder Symbol '${req.symbol || ""}' in ${req.file} nicht gefunden.` };
    }

    if (action === "definition") {
      const defs = ls.getDefinitionAtPosition(targetFile, offset) || [];
      return {
        engine: hasNodeModules ? "ts-language-service+node_modules" : "ts-language-service",
        definitions: defs.slice(0, 20).map((def) => ({
          file: relOf(def.fileName),
          kind: def.kind,
          name: def.name,
          ...snippetAt(def.fileName, def.textSpan.start),
        })),
      };
    }

    if (action === "references") {
      const refs = ls.getReferencesAtPosition(targetFile, offset) || [];
      return {
        engine: hasNodeModules ? "ts-language-service+node_modules" : "ts-language-service",
        references: refs.filter((r) => isSafeInside(root, r.fileName)).slice(0, 50).map((ref) => ({
          file: relOf(ref.fileName),
          isWrite: Boolean(ref.isWriteAccess),
          ...snippetAt(ref.fileName, ref.textSpan.start),
        })),
      };
    }

    if (action === "hover") {
      const info = ls.getQuickInfoAtPosition(targetFile, offset);
      return {
        engine: hasNodeModules ? "ts-language-service+node_modules" : "ts-language-service",
        signature: info ? ts.displayPartsToString(info.displayParts).slice(0, 500) : null,
        documentation: info ? ts.displayPartsToString(info.documentation).slice(0, 500) : null,
        kind: info ? info.kind : null,
      };
    }

    return { engine: "ts-language-service", error: `Unbekannte LSP-Aktion: ${action}` };
  }

  function dispose() {
    try {
      ls.dispose();
    } catch {
      // ignore
    }
  }

  return { root, query, dispose };
}

function runLanguageService(req) {
  const session = createLanguageServiceSession(req.root);
  try {
    return session.query(req);
  } finally {
    session.dispose();
  }
}

function runLspDaemon() {
  const sessions = new Map(); // canonicalRoot -> { session, lastUsed }
  const MAX_SESSIONS = 4;

  function getSession(rootInput) {
    let key = path.resolve(rootInput);
    try {
      key = fs.realpathSync(key);
    } catch {
      // keep resolved
    }
    const existing = sessions.get(key);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing.session;
    }
    if (sessions.size >= MAX_SESSIONS) {
      let oldestKey = null;
      let oldestTs = Infinity;
      for (const [k, v] of sessions.entries()) {
        if (v.lastUsed < oldestTs) {
          oldestTs = v.lastUsed;
          oldestKey = k;
        }
      }
      if (oldestKey !== null) {
        sessions.get(oldestKey).session.dispose();
        sessions.delete(oldestKey);
      }
    }
    const session = createLanguageServiceSession(key);
    sessions.set(key, { session, lastUsed: Date.now() });
    return session;
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch (err) {
      process.stdout.write(JSON.stringify({ engine: "ts-language-service", error: `Ungültige Anfrage: ${err.message}` }) + "\n");
      return;
    }
    if (req.action === "__shutdown__") {
      for (const entry of sessions.values()) entry.session.dispose();
      sessions.clear();
      process.stdout.write(JSON.stringify({ ok: true }) + "\n");
      process.exit(0);
    }
    if (req.action === "__ping__") {
      process.stdout.write(JSON.stringify({ ok: true, warmRoots: sessions.size, pid: process.pid }) + "\n");
      return;
    }
    try {
      const session = getSession(req.root);
      const res = session.query(req);
      res.daemon = true;
      res.daemonPid = process.pid;
      process.stdout.write(JSON.stringify(res) + "\n");
    } catch (err) {
      process.stdout.write(JSON.stringify({ engine: "ts-language-service", error: String(err && err.message || err).slice(0, 300) }) + "\n");
    }
  });
  rl.on("close", () => {
    for (const entry of sessions.values()) entry.session.dispose();
    sessions.clear();
    process.exit(0);
  });
}
