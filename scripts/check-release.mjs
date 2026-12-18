import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const PLUGIN_PATH = resolve(ROOT_DIR, "openkodo.ts");
const MAX_SOURCE_BYTES = 1024 * 1024;

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function checkPluginSource() {
  const bytes = readFileSync(PLUGIN_PATH);
  assert.ok(bytes.length > 0, "openkodo.ts must not be empty");
  assert.ok(bytes.length <= MAX_SOURCE_BYTES, `openkodo.ts exceeds 1 MiB (${bytes.length} bytes)`);

  const source = bytes.toString("utf8");

  // Disallow module syntax and host-incompatible APIs.
  const forbiddenPatterns = [
    [/^\s*import\s/m, "ES module import syntax is unsupported in CodexBar local plugins"],
    [/^\s*export\s/m, "ES module export syntax is unsupported in CodexBar local plugins"],
    [/\brequire\s*\(/, "CommonJS require() is unavailable in CodexBar"],
    [/\bfetch\s*\(/, "global fetch() is unavailable in CodexBar"],
    [/\bIntl\b/, "Intl is unavailable in QuickJS-NG"],
    [/\bprocess\b/, "Node process global is unavailable in CodexBar"],
    [/\b(?:setTimeout|setInterval|clearTimeout|clearInterval)\b/, "timers are unavailable in CodexBar"],
    [/\b(?:window|document|localStorage|sessionStorage|XMLHttpRequest)\b/, "browser globals are unavailable"],
    [/\bconsole\./, "console logging must not be shipped in the plugin"],
    [/\bopenkodo\.dev\b/i, "legacy openkodo.dev domain must not appear in openkodo.ts"],
    [/ok_live_[A-Za-z0-9]{12,}/, "possible real OpenKodo API key detected in openkodo.ts"],
    [/ctx\.settings\.getSecret/, "plugin must rely on host-injected Bearer auth instead of reading secrets"],
  ];

  for (const [pattern, reason] of forbiddenPatterns) {
    assert.ok(!pattern.test(source), `Release check failed: ${reason}`);
  }

  // Transpile with TypeScript (module: none, ES2020) and verify manifest invariants.
  const transpiled = ts.transpileModule(source, {
    fileName: "openkodo.ts",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.None,
      strict: true,
    },
  });
  assert.equal(transpiled.diagnostics?.length ?? 0, 0, "TypeScript transpile diagnostics must be empty");

  const definitions = [];
  vm.runInNewContext(
    transpiled.outputText,
    {
      defineProvider(def) {
        definitions.push(def);
      },
      fetch: undefined,
      Intl: undefined,
      process: undefined,
      require: undefined,
    },
    { filename: "openkodo.js" },
  );

  assert.equal(definitions.length, 1, "defineProvider must be called exactly once");
  const def = definitions[0];
  assert.equal(def.id, "openkodo");
  assert.equal(def.name, "OpenKodo");
  assert.deepEqual(JSON.parse(JSON.stringify(def.endpoints)), ["https://api.openkodo.ai"]);
  assert.deepEqual(JSON.parse(JSON.stringify(def.auth)), { type: "bearer", secret: "API_KEY" });
  assert.deepEqual(JSON.parse(JSON.stringify(def.capabilities)), ["http-status"]);
  assert.equal(def.cookieDomains, undefined);
  assert.equal(typeof def.fetchUsage, "function");

  return { bytes, hash: sha256(bytes) };
}

function main() {
  const { bytes, hash } = checkPluginSource();

  const distIdx = process.argv.indexOf("--dist");
  if (distIdx !== -1) {
    const outDirArg = process.argv[distIdx + 1];
    assert.ok(outDirArg, "--dist requires a target directory");
    const outDir = resolve(process.cwd(), outDirArg);
    mkdirSync(outDir, { recursive: true });

    const outFile = resolve(outDir, "openkodo.ts");
    copyFileSync(PLUGIN_PATH, outFile);

    const copiedBytes = readFileSync(outFile);
    assert.equal(Buffer.compare(bytes, copiedBytes), 0, "release artifact must be byte-identical to openkodo.ts");

    const copiedHash = sha256(copiedBytes);
    assert.equal(copiedHash, hash, "SHA-256 mismatch on release artifact");

    const sumsPath = resolve(outDir, "SHA256SUMS");
    writeFileSync(sumsPath, `${copiedHash}  openkodo.ts\n`, "utf8");
    console.log(`Release artifacts verified and written to ${outDir}`);
    console.log(`${copiedHash}  openkodo.ts`);
    return;
  }

  console.log(`Release check passed (${bytes.length} bytes, sha256=${hash})`);
}

main();
