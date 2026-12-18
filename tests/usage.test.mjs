import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const PLUGIN_PATH = resolve(ROOT_DIR, "openkodo.ts");
const FIXTURES_DIR = resolve(__dirname, "fixtures");

const ALLOWED_SNAPSHOT_KEYS = new Set([
  "empty",
  "primary",
  "secondary",
  "tertiary",
  "extraWindows",
  "cost",
  "costUsage",
  "identity",
  "iconProvider",
  "menuBarItems",
  "subscriptionRenewsAt",
  "subscriptionExpiresAt",
  "dataConfidence",
  "details",
]);

const ALLOWED_WINDOW_KEYS = new Set([
  "title",
  "usedPercent",
  "windowMinutes",
  "resetsAt",
  "resetDescription",
  "quotaLimit",
  "quotaUnit",
  "nextRegenPercent",
]);

const ALLOWED_CONFIDENCE = new Set(["exact", "estimated", "percentOnly", "unknown"]);

function loadFixture(name) {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, name), "utf8"));
}

function toHostPlain(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return Array.from(value, toHostPlain);
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return new Date(value.getTime());
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = toHostPlain(value[key]);
  }
  return out;
}

function loadProvider() {
  const source = readFileSync(PLUGIN_PATH, "utf8");
  const transpiled = ts.transpileModule(source, {
    fileName: "openkodo.ts",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.None,
      strict: true,
    },
  });

  assert.equal(
    transpiled.diagnostics?.length ?? 0,
    0,
    `TypeScript transpilation diagnostics: ${JSON.stringify(transpiled.diagnostics)}`,
  );

  const definitions = [];
  const sandbox = {
    defineProvider(def) {
      definitions.push(def);
    },
    // Explicitly strip globals unavailable in QuickJS-NG / CodexBar runtime.
    fetch: undefined,
    Intl: undefined,
    process: undefined,
    require: undefined,
    setTimeout: undefined,
    setInterval: undefined,
    console: undefined,
  };

  vm.runInNewContext(transpiled.outputText, sandbox, { filename: "openkodo.js" });
  assert.equal(definitions.length, 1, "defineProvider must be called exactly once");
  const raw = definitions[0];
  return {
    ...toHostPlain(raw),
    async fetchUsage(ctx) {
      return toHostPlain(await raw.fetchUsage(ctx));
    },
  };
}

function formatNumberDeterministic(value, options = {}) {
  assert.equal(typeof value, "number", "ctx.format.number expects a number");
  assert.ok(Number.isFinite(value), "ctx.format.number expects a finite number");
  const maxFrac = options.maximumFractionDigits ?? 2;
  const minFrac = options.minimumFractionDigits ?? 0;
  const fixed = value.toFixed(maxFrac);
  const [intPart, fracPart] = fixed.split(".");
  const sign = intPart.startsWith("-") ? "-" : "";
  const digits = sign ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (!fracPart) return `${sign}${grouped}`;
  let trimmedFrac = fracPart.replace(/0+$/, "");
  if (trimmedFrac.length < minFrac) {
    trimmedFrac = trimmedFrac.padEnd(minFrac, "0");
  }
  return trimmedFrac ? `${sign}${grouped}.${trimmedFrac}` : `${sign}${grouped}`;
}

class ClassifiedPluginError extends Error {
  constructor(kind, message, options) {
    super(String(message));
    this.name = "ClassifiedPluginError";
    this.kind = kind;
    this.options = options;
  }
}

function createHostContext(handler, { now = new Date("2026-12-18T10:00:00Z") } = {}) {
  const calls = [];
  const logs = [];
  const forbiddenCalls = [];

  const failFactory = (kind) => (message, options) => new ClassifiedPluginError(kind, message, options);

  const ctx = {
    http: {
      async get(url, options) {
        calls.push({ method: "GET", url, options: toHostPlain(options) });
        return handler(url, options);
      },
      async getJSON() {
        forbiddenCalls.push("http.getJSON");
        throw new Error("unexpected getJSON call");
      },
      async post() {
        forbiddenCalls.push("http.post");
        throw new Error("unexpected post call");
      },
      async postJSON() {
        forbiddenCalls.push("http.postJSON");
        throw new Error("unexpected postJSON call");
      },
      async getWithOptional() {
        forbiddenCalls.push("http.getWithOptional");
        throw new Error("unexpected getWithOptional call");
      },
    },
    settings: {
      get(key) {
        forbiddenCalls.push(`settings.get:${key}`);
        return null;
      },
      getSecret(key) {
        forbiddenCalls.push(`settings.getSecret:${key}`);
        throw new Error("plugin must not read API_KEY directly when host auth injects Bearer");
      },
    },
    browser: {
      supportedBrowsers: "",
      availability() {
        forbiddenCalls.push("browser.availability");
        return "off";
      },
      acceptCookie() {
        forbiddenCalls.push("browser.acceptCookie");
      },
      rejectCookie() {
        forbiddenCalls.push("browser.rejectCookie");
      },
      sessions() {
        forbiddenCalls.push("browser.sessions");
        throw new Error("browser-cookies not declared");
      },
      async cookieHeader() {
        forbiddenCalls.push("browser.cookieHeader");
        throw new Error("browser-cookies not declared");
      },
    },
    storage: {
      get() {
        forbiddenCalls.push("storage.get");
        throw new Error("persistent-storage not declared");
      },
      set() {
        forbiddenCalls.push("storage.set");
        throw new Error("persistent-storage not declared");
      },
      remove() {
        forbiddenCalls.push("storage.remove");
        throw new Error("persistent-storage not declared");
      },
    },
    cache: {
      get() {
        forbiddenCalls.push("cache.get");
        return undefined;
      },
      set() {
        forbiddenCalls.push("cache.set");
      },
    },
    date: {
      now: () => new Date(now.getTime()),
      iso: (value) => new Date(value),
      unixSeconds: (value) => new Date(value * 1000),
      unixMillis: (value) => new Date(value),
    },
    format: {
      number: formatNumberDeterministic,
      currency() {
        forbiddenCalls.push("format.currency");
        throw new Error("currency formatting must not be used for plan shares");
      },
      usd() {
        forbiddenCalls.push("format.usd");
        throw new Error("USD formatting must not be used for plan shares");
      },
      monthDay: (value) => String(value),
    },
    fail: {
      authenticationExpired: failFactory("authenticationExpired"),
      missingCredential: failFactory("missingCredential"),
      permissionDenied: failFactory("permissionDenied"),
      rateLimited: failFactory("rateLimited"),
      providerUnavailable: failFactory("providerUnavailable"),
      parseFailure: failFactory("parseFailure"),
      networkFailure: failFactory("networkFailure"),
      apiFailure: failFactory("apiFailure"),
    },
    env: { timeZone: "UTC" },
    log(...values) {
      logs.push(values);
    },
    pct(used, limit) {
      if (limit <= 0) return 100;
      return Math.max(0, Math.min(100, (used / limit) * 100));
    },
  };

  return { ctx, calls, logs, forbiddenCalls };
}

function assertValidRateWindow(window, name) {
  assert.ok(window && typeof window === "object" && !Array.isArray(window), `${name} must be an object`);
  for (const key of Object.keys(window)) {
    assert.ok(ALLOWED_WINDOW_KEYS.has(key), `${name} has unexpected key "${key}"`);
  }
  assert.equal(typeof window.usedPercent, "number", `${name}.usedPercent must be a number`);
  assert.ok(Number.isFinite(window.usedPercent), `${name}.usedPercent must be finite`);
  assert.ok(window.usedPercent >= 0 && window.usedPercent <= 100, `${name}.usedPercent must be within 0..100`);

  if (window.title !== undefined && window.title !== null) {
    assert.equal(typeof window.title, "string", `${name}.title must be string`);
    assert.ok(Buffer.byteLength(window.title.trim(), "utf8") <= 256, `${name}.title exceeds 256 UTF-8 bytes`);
  }
  if (window.windowMinutes !== undefined && window.windowMinutes !== null) {
    assert.ok(
      Number.isInteger(window.windowMinutes) && window.windowMinutes > 0,
      `${name}.windowMinutes must be a positive integer`,
    );
  }
  if (window.resetsAt !== undefined && window.resetsAt !== null) {
    if (window.resetsAt instanceof Date) {
      assert.ok(Number.isFinite(window.resetsAt.getTime()), `${name}.resetsAt Date must be valid`);
    } else {
      assert.equal(typeof window.resetsAt, "string", `${name}.resetsAt must be Date or ISO string`);
      assert.ok(Number.isFinite(Date.parse(window.resetsAt)), `${name}.resetsAt must parse as ISO date`);
    }
  }
  // OpenKodo contract: never emit dollar/credit allowance metadata on plan-share windows.
  assert.equal(window.quotaLimit, undefined, `${name} must not set quotaLimit`);
  assert.equal(window.quotaUnit, undefined, `${name} must not set quotaUnit`);
}

function assertValidCodexBarSnapshot(snapshot) {
  assert.ok(snapshot && typeof snapshot === "object" && !Array.isArray(snapshot), "snapshot must be an object");
  for (const key of Object.keys(snapshot)) {
    assert.ok(ALLOWED_SNAPSHOT_KEYS.has(key), `snapshot has unknown key "${key}"`);
  }

  // OpenKodo contract: never output cost / USD / credits balance structures.
  assert.equal(snapshot.cost, undefined, "snapshot must not set cost");
  assert.equal(snapshot.costUsage, undefined, "snapshot must not set costUsage");

  let hasDisplayable = false;

  for (const slot of ["primary", "secondary", "tertiary"]) {
    if (snapshot[slot] !== undefined && snapshot[slot] !== null) {
      assertValidRateWindow(snapshot[slot], slot);
      hasDisplayable = true;
    }
  }

  if (snapshot.dataConfidence !== undefined) {
    assert.ok(ALLOWED_CONFIDENCE.has(snapshot.dataConfidence), `invalid dataConfidence: ${snapshot.dataConfidence}`);
  }

  if (snapshot.identity !== undefined && snapshot.identity !== null) {
    assert.equal(typeof snapshot.identity, "object");
    for (const field of ["email", "organization", "loginMethod", "accountID"]) {
      const value = snapshot.identity[field];
      if (value !== undefined && value !== null) {
        assert.equal(typeof value, "string", `identity.${field} must be string`);
        if (value.trim().length > 0) hasDisplayable = true;
      }
    }
  }

  if (snapshot.details !== undefined && snapshot.details !== null) {
    assert.ok(Array.isArray(snapshot.details), "details must be an array");
    assert.ok(snapshot.details.length <= 8, "details must have at most 8 sections");
    for (const section of snapshot.details) {
      if (section.title !== undefined && section.title !== null) {
        assert.equal(typeof section.title, "string");
        assert.ok(section.title.length <= 120, "section title exceeds 120 chars");
      }
      assert.ok(Array.isArray(section.rows), "section.rows must be an array");
      assert.ok(section.rows.length <= 24, "section.rows exceeds 24 row host limit");
      if (section.rows.length > 0) hasDisplayable = true;

      for (const row of section.rows) {
        assert.equal(typeof row.label, "string");
        assert.equal(typeof row.value, "string");
        assert.ok(row.label.length <= 120, `row label exceeds 120 chars: ${row.label}`);
        assert.ok(row.value.length <= 120, `row value exceeds 120 chars: ${row.value}`);
        assert.ok(!/\$|usd|credit/i.test(row.value), `row value must not mention dollars/credits: ${row.value}`);
        if (row.secondaryValue !== undefined && row.secondaryValue !== null) {
          assert.equal(typeof row.secondaryValue, "string");
          assert.ok(row.secondaryValue.length <= 120, "row secondaryValue exceeds 120 chars");
        }
        if (row.progress !== undefined && row.progress !== null) {
          assert.equal(typeof row.progress, "number");
          assert.ok(Number.isFinite(row.progress) && row.progress >= 0 && row.progress <= 1, "progress must be 0..1");
        }
        if (row.usageValue !== undefined && row.usageValue !== null) {
          assert.equal(typeof row.usageValue, "number");
          assert.ok(Number.isFinite(row.usageValue), "usageValue must be finite");
        }
      }
    }
  }

  if (!snapshot.empty) {
    assert.ok(hasDisplayable, "non-empty snapshot must include at least one window, detail row, or identity field");
  }
}

function jsonResponse(payload, status = 200, headers = {}) {
  return {
    url: "https://api.openkodo.ai/api/plugin/usage",
    status,
    headers,
    bodyText: typeof payload === "string" ? payload : JSON.stringify(payload),
  };
}

const provider = loadProvider();

test("manifest declares least-privilege single-origin configuration", () => {
  assert.equal(provider.id, "openkodo");
  assert.equal(provider.name, "OpenKodo");
  assert.equal(provider.topLevel, true);
  assert.deepEqual(provider.icon, { monogram: "OK", tint: "#52525B" });
  assert.deepEqual(provider.endpoints, ["https://api.openkodo.ai"]);
  assert.equal(provider.dashboardURL, "https://openkodo.ai/dashboard");
  assert.deepEqual(provider.auth, { type: "bearer", secret: "API_KEY" });
  assert.equal(provider.settings.length, 1);
  assert.equal(provider.settings[0].key, "API_KEY");
  assert.equal(provider.settings[0].type, "secure");
  assert.deepEqual(provider.capabilities, ["http-status"]);
  assert.equal(provider.cookieDomains, undefined);
});

test("standard response maps 5h, 7d, Plan, identity, and model request guardrail", async () => {
  const payload = loadFixture("standard-go.json");
  const { ctx, calls, logs, forbiddenCalls } = createHostContext(async () => jsonResponse(payload));

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openkodo.ai/api/plugin/usage");
  assert.deepEqual(calls[0].options, { headers: { Accept: "application/json" } });
  assert.deepEqual(forbiddenCalls, []);
  assert.deepEqual(logs, []);

  assert.deepEqual(snapshot.identity, { email: "demo@example.com", loginMethod: "API Key" });
  assert.equal(snapshot.dataConfidence, "percentOnly");
  assert.equal(snapshot.subscriptionRenewsAt, undefined);

  assert.deepEqual(snapshot.primary, {
    title: "5 hours",
    usedPercent: 16.8,
    windowMinutes: 300,
    resetsAt: "2026-12-18T12:00:00.000Z",
  });
  assert.deepEqual(snapshot.secondary, {
    title: "7 days",
    usedPercent: 37.8,
    windowMinutes: 10080,
    resetsAt: "2026-12-22T00:00:00.000Z",
  });
  assert.deepEqual(snapshot.tertiary, {
    title: "Plan",
    usedPercent: 26.6,
    resetsAt: "2027-01-01T00:00:00.000Z",
  });
  assert.equal(snapshot.tertiary.windowMinutes, undefined);

  assert.deepEqual(snapshot.details, [
    {
      title: "Account",
      rows: [{ label: "Plan", value: "Go" }],
    },
    {
      title: "Requests (5h)",
      rows: [
        {
          label: "example-model",
          value: "120 / 60,000",
          progress: 0.002,
          usageValue: 120,
        },
      ],
    },
  ]);
});

test("percentage-only payloads preserve genuine 0% and truncate to two decimals", async () => {
  const { ctx } = createHostContext(async () =>
    jsonResponse({
      email: "pct@example.com",
      plan: "Go",
      window_5h_used_pct: 0,
      window_7d_used_pct: "12.34",
      plan_used_pct: 45.678,
      resets_5h_at: "2026-11-18T20:00:00Z",
      resets_7d_at: "2026-11-21T09:30:00Z",
      period_end: "2026-12-18T00:00:00Z",
    }),
  );

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  assert.equal(snapshot.primary.usedPercent, 0);
  assert.equal(snapshot.secondary.usedPercent, 12.34);
  assert.equal(snapshot.tertiary.usedPercent, 45.67);
  assert.equal(snapshot.tertiary.windowMinutes, undefined);
});

test("legacy micros fields compute percentages without showing dollars or credits", async () => {
  const payload = loadFixture("legacy-micros.json");
  const { ctx, forbiddenCalls } = createHostContext(async () => jsonResponse(payload));

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);
  assert.deepEqual(forbiddenCalls, []);

  assert.equal(snapshot.primary.usedPercent, 50);
  assert.equal(snapshot.primary.resetsAt, "2026-11-18T20:00:00.000Z");
  assert.equal(snapshot.secondary.usedPercent, 40);
  assert.equal(snapshot.secondary.resetsAt, "2025-11-25T00:00:00.000Z");
  assert.equal(snapshot.tertiary.usedPercent, 12.5);
  assert.equal(snapshot.details[1].rows[0].label, "All models");
  assert.equal(snapshot.details[1].rows[0].value, "100 / 10,000");
  assert.equal(snapshot.details[1].rows[0].progress, 0.01);
});

test("direct percentages win on conflict; invalid direct pct falls back to legacy micros", async () => {
  const { ctx } = createHostContext(async () =>
    jsonResponse({
      email: "conflict@example.com",
      plan: "Pro",
      window_5h_used_pct: 18.25,
      cost_5h_micros: 20_000_000,
      credits_per_5h_micros: 25_000_000,
      window_7d_used_pct: "invalid",
      cost_7d_micros: 15_000_000,
      credits_per_week_micros: 50_000_000,
      plan_used_pct: false,
      credits_included_micros: 100_000_000,
      credits_remaining_micros: 70_000_000,
    }),
  );

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  assert.equal(snapshot.primary.usedPercent, 18.25);
  assert.equal(snapshot.secondary.usedPercent, 30);
  assert.equal(snapshot.tertiary.usedPercent, 30);
});

test("boundary percentages clamp to 0..100 and truncate without rounding", async () => {
  const { ctx } = createHostContext(async () =>
    jsonResponse({
      email: "bounds@example.com",
      plan: "Go",
      window_5h_used_pct: 99.96,
      window_7d_used_pct: 0.05,
      plan_used_pct: 99.999,
    }),
  );
  const s1 = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(s1);
  assert.equal(s1.primary.usedPercent, 99.96);
  assert.equal(s1.secondary.usedPercent, 0.05);
  assert.equal(s1.tertiary.usedPercent, 99.99);

  const { ctx: ctx2 } = createHostContext(async () =>
    jsonResponse({
      email: "clamp@example.com",
      plan: "Go",
      window_5h_used_pct: -12.5,
      window_7d_used_pct: 142.8,
      plan_used_pct: 19.99,
    }),
  );
  const s2 = await provider.fetchUsage(ctx2);
  assertValidCodexBarSnapshot(s2);
  assert.equal(s2.primary.usedPercent, 0);
  assert.equal(s2.secondary.usedPercent, 100);
  assert.equal(s2.tertiary.usedPercent, 19.99);
});

test("incomplete or malformed fields never fabricate 0% windows", async () => {
  const { ctx } = createHostContext(async () =>
    jsonResponse({
      email: "partial@example.com",
      window_5h_used_pct: "",
      cost_5h_micros: undefined,
      credits_per_5h_micros: 25_000_000,
      window_7d_used_pct: true,
      cost_7d_micros: 10_000_000,
      credits_per_week_micros: 0,
      plan_used_pct: "NaN",
      credits_included_micros: 100_000_000,
      credits_remaining_micros: null,
      requests_5h: null,
      requests_limit_5h: 1000,
    }),
  );

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  assert.equal(snapshot.primary, undefined);
  assert.equal(snapshot.secondary, undefined);
  assert.equal(snapshot.tertiary, undefined);
  assert.equal(snapshot.details, undefined);
  assert.deepEqual(snapshot.identity, { email: "partial@example.com", loginMethod: "API Key" });
  assert.equal(snapshot.dataConfidence, undefined);
});

test("no-plan accounts omit Plan window while keeping request guardrail and explicit plan label", async () => {
  const payload = loadFixture("no-plan.json");
  const { ctx } = createHostContext(async () => jsonResponse(payload));

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  assert.equal(snapshot.primary, undefined);
  assert.equal(snapshot.secondary, undefined);
  assert.equal(snapshot.tertiary, undefined);
  assert.deepEqual(snapshot.identity, { email: "new@example.com", loginMethod: "API Key" });
  assert.deepEqual(snapshot.details, [
    { title: "Account", rows: [{ label: "Plan", value: "No plan" }] },
    {
      title: "Requests (5h)",
      rows: [{ label: "All models", value: "0 / 60", progress: 0, usageValue: 0 }],
    },
  ]);
});

test("missing plan is not rewritten to No plan; valid zero-only response returns empty snapshot", async () => {
  const { ctx: ctxIdentityOnly } = createHostContext(async () =>
    jsonResponse({ email: "only@example.com", plan: null }),
  );
  const identityOnly = await provider.fetchUsage(ctxIdentityOnly);
  assertValidCodexBarSnapshot(identityOnly);
  assert.equal(identityOnly.details, undefined);
  assert.deepEqual(identityOnly.identity, { email: "only@example.com", loginMethod: "API Key" });

  const { ctx: ctxEmpty } = createHostContext(async () =>
    jsonResponse({
      email: "",
      plan: null,
      credits_included_micros: 0,
      credits_remaining_micros: 0,
      requests_limit_5h: 0,
    }),
  );
  const emptySnapshot = await provider.fetchUsage(ctxEmpty);
  assertValidCodexBarSnapshot(emptySnapshot);
  assert.deepEqual(emptySnapshot, { empty: true });
});

test("timestamps parse ISO, Unix seconds, Unix millis, and numeric strings while rejecting placeholders", async () => {
  const { ctx: ctxInvalid } = createHostContext(async () =>
    jsonResponse({
      email: "dates@example.com",
      plan: "Go",
      window_5h_used_pct: 10,
      window_7d_used_pct: 20,
      plan_used_pct: 30,
      resets_5h_at: "not-a-date",
      oldest_5h: 0,
      resets_7d_at: "0001-01-01T00:00:00Z",
      oldest_7d: -500,
      period_start: "1970-01-01T00:00:00Z",
      period_end: "0001-01-01T00:00:00Z",
    }),
  );
  const invalidDates = await provider.fetchUsage(ctxInvalid);
  assertValidCodexBarSnapshot(invalidDates);
  assert.equal(invalidDates.primary.resetsAt, undefined);
  assert.equal(invalidDates.secondary.resetsAt, undefined);
  assert.equal(invalidDates.tertiary.resetsAt, undefined);
  assert.equal(invalidDates.tertiary.windowMinutes, undefined);

  const { ctx: ctxFormats } = createHostContext(async () =>
    jsonResponse({
      email: "dates@example.com",
      plan: "Go",
      window_5h_used_pct: 10,
      window_7d_used_pct: 20,
      plan_used_pct: 30,
      resets_5h_at: 1763524800,
      oldest_5h: "2025-11-18T00:00:00Z",
      resets_7d_at: "1763524800000",
      period_start: "2026-12-01T00:00:00Z",
      period_end: "2027-01-01T00:00:00Z",
    }),
  );
  const validDates = await provider.fetchUsage(ctxFormats);
  assertValidCodexBarSnapshot(validDates);
  assert.equal(validDates.primary.resetsAt, "2025-11-19T04:00:00.000Z");
  assert.equal(validDates.secondary.resetsAt, "2025-11-19T04:00:00.000Z");
  assert.equal(validDates.tertiary.resetsAt, "2027-01-01T00:00:00.000Z");
  // Exact 31-day December cycle = 44640 minutes (never hardcoded 30 days).
  assert.equal(validDates.tertiary.windowMinutes, 31 * 24 * 60);

  // Contradictory period_start >= period_end omits windowMinutes.
  const { ctx: ctxBadSpan } = createHostContext(async () =>
    jsonResponse({
      plan_used_pct: 10,
      period_start: "2027-01-02T00:00:00Z",
      period_end: "2027-01-01T00:00:00Z",
    }),
  );
  const badSpan = await provider.fetchUsage(ctxBadSpan);
  assertValidCodexBarSnapshot(badSpan);
  assert.equal(badSpan.tertiary.windowMinutes, undefined);
  assert.equal(badSpan.tertiary.resetsAt, "2027-01-01T00:00:00.000Z");

  // Placeholder explicit reset falls back to oldest_* + span; timezone offsets normalize to UTC ISO.
  const { ctx: ctxFallback } = createHostContext(async () =>
    jsonResponse({
      window_5h_used_pct: 5,
      window_7d_used_pct: 10,
      resets_5h_at: "0001-01-01T00:00:00Z",
      oldest_5h: "2026-11-18T15:00:00Z",
      resets_7d_at: "2026-12-22T08:00:00+08:00",
    }),
  );
  const fallbackDates = await provider.fetchUsage(ctxFallback);
  assertValidCodexBarSnapshot(fallbackDates);
  assert.equal(fallbackDates.primary.resetsAt, "2026-11-18T20:00:00.000Z");
  assert.equal(fallbackDates.secondary.resetsAt, "2026-12-22T00:00:00.000Z");
});

test("request guardrail handles over-limit clamping, model_windows dedup, 24-row cap, and 120-char clamp", async () => {
  const longModel = "m".repeat(150);
  const modelWindows = Array.from({ length: 26 }, (_, i) => ({
    model: i === 0 ? "primary-model" : `model-${i}`,
    used: i === 1 ? 75000 : i * 10,
    limit: 60000,
  }));
  // Add invalid entries and a case-insensitive duplicate.
  modelWindows.push({ model: "MODEL-2", used: 999, limit: 60000 });
  modelWindows.push({ model: "zero-limit", used: 5, limit: 0 });
  modelWindows.push({ model: longModel, used: 1, limit: 100 });

  const { ctx } = createHostContext(async () =>
    jsonResponse({
      email: "models@example.com",
      plan: "Pro",
      window_5h_used_pct: 25,
      model_window: { model: "primary-model", used: 75000, limit: 60000 },
      model_windows: modelWindows,
      requests_5h: 99999,
      requests_limit_5h: 100000,
    }),
  );

  const snapshot = await provider.fetchUsage(ctx);
  assertValidCodexBarSnapshot(snapshot);

  const reqSection = snapshot.details.find((s) => s.title === "Requests (5h)");
  assert.ok(reqSection);
  assert.equal(reqSection.rows.length, 24);
  // Single model_window took precedence over duplicate in model_windows; over-limit retains raw count with progress=1.
  assert.deepEqual(reqSection.rows[0], {
    label: "primary-model",
    value: "75,000 / 60,000",
    progress: 1,
    usageValue: 75000,
  });
  // Generic requests_5h must not be appended when model windows are valid.
  assert.ok(!reqSection.rows.some((r) => r.label === "All models"));
  // 27 unique valid models -> 23 shown + 4 omitted.
  assert.deepEqual(reqSection.rows[23], {
    label: "More models",
    value: "+4 omitted",
  });

  // Verify 120-char clamping on a very long model name.
  const { ctx: ctxLong } = createHostContext(async () =>
    jsonResponse({
      model_window: { model: longModel, used: 0, limit: 100 },
    }),
  );
  const longSnapshot = await provider.fetchUsage(ctxLong);
  assertValidCodexBarSnapshot(longSnapshot);
  assert.equal(longSnapshot.details[0].rows[0].label.length, 120);
  assert.equal(longSnapshot.details[0].rows[0].value, "0 / 100");

  // Invalid model_window (zero limit) falls back to generic requests_5h / requests_limit_5h.
  const { ctx: ctxFallbackReq } = createHostContext(async () =>
    jsonResponse({
      model_window: { model: "broken-model", used: 10, limit: 0 },
      requests_5h: 25,
      requests_limit_5h: 500,
    }),
  );
  const fallbackReq = await provider.fetchUsage(ctxFallbackReq);
  assertValidCodexBarSnapshot(fallbackReq);
  assert.deepEqual(fallbackReq.details, [
    {
      title: "Requests (5h)",
      rows: [{ label: "All models", value: "25 / 500", progress: 0.05, usageValue: 25 }],
    },
  ]);
});

test("HTTP error statuses and malformed responses classify cleanly without leaking secrets", async () => {
  const fakeSecret = "ok_live_super_secret_token_do_not_leak";

  const cases = [
    [401, { error: { message: `bad key ${fakeSecret}` } }, {}, "authenticationExpired"],
    [403, "Forbidden", {}, "permissionDenied"],
    [402, { error: { message: "payment required" } }, {}, "apiFailure"],
    [404, "Not Found", {}, "apiFailure"],
    [500, "<html>500</html>", {}, "providerUnavailable"],
    [503, "Service Unavailable", {}, "providerUnavailable"],
  ];

  for (const [status, body, headers, expectedKind] of cases) {
    const { ctx } = createHostContext(async () => jsonResponse(body, status, headers));
    await assert.rejects(
      () => provider.fetchUsage(ctx),
      (err) => {
        assert.equal(err.kind, expectedKind, `HTTP ${status} expected ${expectedKind}, got ${err.kind}`);
        assert.ok(!err.message.includes(fakeSecret), "error message must never leak secret");
        assert.ok(!err.message.includes("<html>"), "error message must never echo raw HTML");
        return true;
      },
    );
  }

  // 429 with numeric Retry-After (clamped to 10s), HTTP-date Retry-After, and missing header.
  const rateCases = [
    [{ "Retry-After": "4" }, 4],
    [{ "retry-after": "60" }, 10],
    [{ "Retry-After": "Fri, 18 Dec 2026 10:00:07 GMT" }, 7],
    [{}, 1],
  ];
  for (const [headers, expectedRetry] of rateCases) {
    const { ctx } = createHostContext(async () => jsonResponse({ error: "slow down" }, 429, headers));
    await assert.rejects(
      () => provider.fetchUsage(ctx),
      (err) => {
        assert.equal(err.kind, "rateLimited");
        assert.equal(err.options?.retryAfterSeconds, expectedRetry);
        return true;
      },
    );
  }

  // Invalid JSON, non-object JSON, error envelopes, unrecognized object, malformed-only payload.
  const parseBodies = [
    "not json at all",
    "[]",
    "null",
    JSON.stringify({ error: { message: "something failed" } }),
    JSON.stringify({ ok: false, email: "a@example.com" }),
    JSON.stringify({}),
    JSON.stringify({ status: "ok" }),
    JSON.stringify({ window_5h_used_pct: "bad-value" }),
  ];
  for (const body of parseBodies) {
    const { ctx } = createHostContext(async () => jsonResponse(body, 200));
    await assert.rejects(
      () => provider.fetchUsage(ctx),
      (err) => {
        assert.equal(err.kind, "parseFailure", `expected parseFailure for body ${body}`);
        return true;
      },
    );
  }
});

test("transport errors preserve native transportClass and wrap untyped errors as networkFailure", async () => {
  const timeoutErr = Object.assign(new Error("The request timed out."), {
    transportClass: "timeout",
    transportCode: -1001,
  });
  const { ctx: ctxTimeout } = createHostContext(async () => {
    throw timeoutErr;
  });
  await assert.rejects(() => provider.fetchUsage(ctxTimeout), (err) => err === timeoutErr);

  const cancelledErr = Object.assign(new Error("cancelled"), { transportClass: "cancelled" });
  const { ctx: ctxCancel } = createHostContext(async () => {
    throw cancelledErr;
  });
  await assert.rejects(() => provider.fetchUsage(ctxCancel), (err) => err === cancelledErr);

  const { ctx: ctxUnknown } = createHostContext(async () => {
    throw new Error("socket hang up with ok_live_secret_value");
  });
  await assert.rejects(
    () => provider.fetchUsage(ctxUnknown),
    (err) => {
      assert.equal(err.kind, "networkFailure");
      assert.ok(!err.message.includes("ok_live_"));
      return true;
    },
  );
});

test("sequential fetches for account A and account B remain strictly isolated", async () => {
  const accountA = {
    email: "alice@example.com",
    plan: "Pro",
    window_5h_used_pct: 80,
    window_7d_used_pct: 60,
    plan_used_pct: 50,
    model_window: { model: "model-a", used: 500, limit: 1000 },
  };
  const accountB = {
    email: "bob@example.com",
    plan: "Go",
    window_5h_used_pct: 5,
  };

  const { ctx: ctxA } = createHostContext(async () => jsonResponse(accountA));
  const snapA = await provider.fetchUsage(ctxA);
  assertValidCodexBarSnapshot(snapA);

  const { ctx: ctxFail } = createHostContext(async () => jsonResponse({ error: "unauthorized" }, 401));
  await assert.rejects(() => provider.fetchUsage(ctxFail), (err) => err.kind === "authenticationExpired");

  const { ctx: ctxB } = createHostContext(async () => jsonResponse(accountB));
  const snapB = await provider.fetchUsage(ctxB);
  assertValidCodexBarSnapshot(snapB);

  assert.equal(snapA.identity.email, "alice@example.com");
  assert.equal(snapB.identity.email, "bob@example.com");
  assert.equal(snapB.primary.usedPercent, 5);
  assert.equal(snapB.secondary, undefined);
  assert.equal(snapB.tertiary, undefined);
  assert.deepEqual(snapB.details, [{ title: "Account", rows: [{ label: "Plan", value: "Go" }] }]);
});
