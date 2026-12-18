const API_ORIGIN = "https://api.openkodo.ai";
const USAGE_URL = `${API_ORIGIN}/api/plugin/usage`;
const DASHBOARD_URL = "https://openkodo.ai/dashboard";

const FIVE_HOURS_MINUTES = 300;
const SEVEN_DAYS_MINUTES = 10080;
const FIVE_HOURS_MS = FIVE_HOURS_MINUTES * 60000;
const SEVEN_DAYS_MS = SEVEN_DAYS_MINUTES * 60000;
const MAX_DETAIL_ROWS = 24;
const MAX_DETAIL_TEXT_LENGTH = 120;

const DECIMAL_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const EPOCH_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;

const RECOGNIZED_KEYS = [
  "email",
  "plan",
  "window_5h_used_pct",
  "window_7d_used_pct",
  "plan_used_pct",
  "cost_5h_micros",
  "credits_per_5h_micros",
  "cost_7d_micros",
  "credits_per_week_micros",
  "credits_included_micros",
  "credits_remaining_micros",
  "resets_5h_at",
  "resets_7d_at",
  "oldest_5h",
  "oldest_7d",
  "period_start",
  "period_end",
  "model_window",
  "model_windows",
  "requests_5h",
  "requests_limit_5h",
];

type JsonRecord = Record<string, unknown>;

interface RequestGuardrailEntry {
  model?: string;
  used: number;
  limit: number;
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !DECIMAL_NUMBER_RE.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function truncatePercent(value: number): number {
  const clamped = Math.max(0, Math.min(100, value));
  return Math.floor(clamped * 100 + 1e-9) / 100;
}

function parseTimestampMs(value: unknown): number | undefined {
  let ms: number;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    ms = value < 1e12 ? value * 1000 : value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (EPOCH_NUMBER_RE.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
      ms = numeric < 1e12 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(trimmed);
    }
  } else {
    return undefined;
  }

  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1 ? undefined : ms;
}

function resolveWindowPercent(
  directValue: unknown,
  usedValue: unknown,
  limitValue: unknown,
): number | undefined {
  const direct = parseFiniteNumber(directValue);
  if (direct !== undefined) return truncatePercent(direct);

  const used = parseFiniteNumber(usedValue);
  const limit = parseFiniteNumber(limitValue);
  if (used === undefined || limit === undefined || limit <= 0) return undefined;
  return truncatePercent((100 * used) / limit);
}

function resolvePlanPercent(data: JsonRecord): number | undefined {
  const direct = parseFiniteNumber(data.plan_used_pct);
  if (direct !== undefined) return truncatePercent(direct);

  const included = parseFiniteNumber(data.credits_included_micros);
  const remaining = parseFiniteNumber(data.credits_remaining_micros);
  if (included === undefined || remaining === undefined || included <= 0) return undefined;
  return truncatePercent((100 * (included - remaining)) / included);
}

function resolveResetISO(explicitValue: unknown, blockStartValue: unknown, spanMs: number): string | undefined {
  const explicitMs = parseTimestampMs(explicitValue);
  if (explicitMs !== undefined) return new Date(explicitMs).toISOString();

  const startMs = parseTimestampMs(blockStartValue);
  if (startMs !== undefined) return new Date(startMs + spanMs).toISOString();

  return undefined;
}

function clampDetailText(text: string): string {
  if (text.length <= MAX_DETAIL_TEXT_LENGTH) return text;
  return `${text.slice(0, MAX_DETAIL_TEXT_LENGTH - 1)}…`;
}

function formatCount(ctx: CodexBarPluginContext, value: number): string {
  return ctx.format.number(value, { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 });
}

function parseModelWindowEntry(value: unknown): RequestGuardrailEntry | undefined {
  const entry = asRecord(value);
  if (!entry) return undefined;

  const used = parseFiniteNumber(entry.used);
  const limit = parseFiniteNumber(entry.limit);
  if (used === undefined || used < 0 || limit === undefined || limit <= 0) return undefined;

  const model = asNonEmptyString(entry.model);
  return model ? { model, used, limit } : { used, limit };
}

function buildRequestRows(data: JsonRecord, ctx: CodexBarPluginContext): CodexBarDetailRow[] {
  const entries: RequestGuardrailEntry[] = [];
  const seen = new Set<string>();

  const pushUnique = (entry: RequestGuardrailEntry | undefined): void => {
    if (!entry) return;
    const key = entry.model ? `model:${entry.model.toLowerCase()}` : `generic:${entry.used}/${entry.limit}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  pushUnique(parseModelWindowEntry(data.model_window));
  if (Array.isArray(data.model_windows)) {
    for (const item of data.model_windows) {
      pushUnique(parseModelWindowEntry(item));
    }
  }

  if (entries.length === 0) {
    const used = parseFiniteNumber(data.requests_5h);
    const limit = parseFiniteNumber(data.requests_limit_5h);
    if (used !== undefined && used >= 0 && limit !== undefined && limit > 0) {
      entries.push({ used, limit });
    }
  }

  if (entries.length === 0) return [];

  const toRow = (entry: RequestGuardrailEntry): CodexBarDetailRow => ({
    label: clampDetailText(entry.model ?? "All models"),
    value: clampDetailText(`${formatCount(ctx, entry.used)} / ${formatCount(ctx, entry.limit)}`),
    progress: Math.max(0, Math.min(1, entry.used / entry.limit)),
    usageValue: entry.used,
  });

  if (entries.length <= MAX_DETAIL_ROWS) {
    return entries.map(toRow);
  }

  const visible = entries.slice(0, MAX_DETAIL_ROWS - 1).map(toRow);
  visible.push({
    label: "More models",
    value: clampDetailText(`+${entries.length - (MAX_DETAIL_ROWS - 1)} omitted`),
  });
  return visible;
}

function parseRetryAfterSeconds(headers: Readonly<Record<string, string>>, now: Date): number {
  let raw: string | undefined;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "retry-after") {
      raw = headers[key];
      break;
    }
  }
  if (raw === undefined) return 1;

  const numeric = parseFiniteNumber(raw);
  if (numeric !== undefined && numeric >= 0) {
    return Math.min(10, numeric);
  }

  const targetMs = Date.parse(raw.trim());
  if (Number.isFinite(targetMs)) {
    const deltaSeconds = Math.ceil((targetMs - now.getTime()) / 1000);
    if (deltaSeconds >= 0) return Math.min(10, deltaSeconds);
  }
  return 1;
}

function hasEmptyPayloadMarker(data: JsonRecord): boolean {
  const pctFields = ["window_5h_used_pct", "window_7d_used_pct", "plan_used_pct"];
  for (const field of pctFields) {
    const value = data[field];
    if (value !== undefined && value !== null && parseFiniteNumber(value) === undefined) {
      return false;
    }
  }

  return (
    data.plan === null ||
    data.plan === "" ||
    parseFiniteNumber(data.credits_included_micros) === 0 ||
    parseFiniteNumber(data.credits_per_5h_micros) === 0 ||
    parseFiniteNumber(data.credits_per_week_micros) === 0 ||
    parseFiniteNumber(data.requests_limit_5h) === 0
  );
}

function normalizeUsage(payload: unknown, ctx: CodexBarPluginContext): CodexBarUsageSnapshot {
  const data = asRecord(payload);
  if (!data) {
    throw ctx.fail.parseFailure("OpenKodo returned an invalid usage payload.");
  }

  if (
    (data.error !== undefined && data.error !== null && data.error !== false) ||
    data.ok === false ||
    data.success === false
  ) {
    throw ctx.fail.parseFailure("OpenKodo returned an error payload.");
  }

  const hasRecognizedField = RECOGNIZED_KEYS.some((key) => Object.prototype.hasOwnProperty.call(data, key));
  if (!hasRecognizedField) {
    throw ctx.fail.parseFailure("OpenKodo returned an unrecognized usage response.");
  }

  const pct5h = resolveWindowPercent(data.window_5h_used_pct, data.cost_5h_micros, data.credits_per_5h_micros);
  const pct7d = resolveWindowPercent(data.window_7d_used_pct, data.cost_7d_micros, data.credits_per_week_micros);
  const pctPlan = resolvePlanPercent(data);

  const reset5h = resolveResetISO(data.resets_5h_at, data.oldest_5h, FIVE_HOURS_MS);
  const reset7d = resolveResetISO(data.resets_7d_at, data.oldest_7d, SEVEN_DAYS_MS);

  const primary: CodexBarRateWindow | undefined =
    pct5h !== undefined
      ? {
          title: "5 hours",
          usedPercent: pct5h,
          windowMinutes: FIVE_HOURS_MINUTES,
          ...(reset5h ? { resetsAt: reset5h } : {}),
        }
      : undefined;

  const secondary: CodexBarRateWindow | undefined =
    pct7d !== undefined
      ? {
          title: "7 days",
          usedPercent: pct7d,
          windowMinutes: SEVEN_DAYS_MINUTES,
          ...(reset7d ? { resetsAt: reset7d } : {}),
        }
      : undefined;

  let tertiary: CodexBarRateWindow | undefined;
  if (pctPlan !== undefined) {
    const periodStartMs = parseTimestampMs(data.period_start);
    const periodEndMs = parseTimestampMs(data.period_end);
    const planMinutes =
      periodStartMs !== undefined && periodEndMs !== undefined && periodEndMs > periodStartMs
        ? Math.round((periodEndMs - periodStartMs) / 60000)
        : undefined;

    tertiary = {
      title: "Plan",
      usedPercent: pctPlan,
      ...(planMinutes !== undefined && planMinutes >= 1 ? { windowMinutes: planMinutes } : {}),
      ...(periodEndMs !== undefined ? { resetsAt: new Date(periodEndMs).toISOString() } : {}),
    };
  }

  const details: CodexBarDetailSection[] = [];
  const plan = asNonEmptyString(data.plan);
  if (plan) {
    details.push({
      title: "Account",
      rows: [{ label: "Plan", value: clampDetailText(plan) }],
    });
  }

  const requestRows = buildRequestRows(data, ctx);
  if (requestRows.length > 0) {
    details.push({
      title: "Requests (5h)",
      rows: requestRows,
    });
  }

  const email = asNonEmptyString(data.email);
  const hasAnyWindow = primary !== undefined || secondary !== undefined || tertiary !== undefined;

  if (!hasAnyWindow && details.length === 0 && !email) {
    if (hasEmptyPayloadMarker(data)) {
      return { empty: true };
    }
    throw ctx.fail.parseFailure("OpenKodo returned no usable quota data.");
  }

  const snapshot: CodexBarUsageSnapshot = {
    identity: email ? { email, loginMethod: "API Key" } : { loginMethod: "API Key" },
  };
  if (primary) snapshot.primary = primary;
  if (secondary) snapshot.secondary = secondary;
  if (tertiary) snapshot.tertiary = tertiary;
  if (details.length > 0) snapshot.details = details;
  if (hasAnyWindow) snapshot.dataConfidence = "percentOnly";
  return snapshot;
}

defineProvider({
  id: "openkodo",
  name: "OpenKodo",
  topLevel: true,
  icon: { monogram: "OK", tint: "#52525B" },
  endpoints: [API_ORIGIN],
  dashboardURL: DASHBOARD_URL,
  auth: { type: "bearer", secret: "API_KEY" },
  settings: [
    {
      key: "API_KEY",
      title: "OpenKodo API Key",
      subtitle: "Create an API key in the OpenKodo console (ok_live_...).",
      type: "secure",
    },
  ],
  capabilities: ["http-status"],
  async fetchUsage(ctx) {
    let response: CodexBarHTTPTextResponse;
    try {
      response = await ctx.http.get(USAGE_URL, {
        headers: { Accept: "application/json" },
      });
    } catch (error) {
      const httpError = error as CodexBarHTTPError | null | undefined;
      if (httpError && typeof httpError === "object" && "transportClass" in httpError && httpError.transportClass) {
        throw error;
      }
      throw ctx.fail.networkFailure("Unable to reach OpenKodo.");
    }

    if (response.status === 401) {
      throw ctx.fail.authenticationExpired(
        "OpenKodo API key is invalid or expired. Update your API key in Plugins settings.",
      );
    }
    if (response.status === 403) {
      throw ctx.fail.permissionDenied("OpenKodo rejected this API key due to insufficient permissions.");
    }
    if (response.status === 402) {
      throw ctx.fail.apiFailure("OpenKodo account or plan requires billing attention.");
    }
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(response.headers, ctx.date.now());
      throw ctx.fail.rateLimited("OpenKodo rate limit reached.", { retryAfterSeconds });
    }
    if (response.status >= 500) {
      throw ctx.fail.providerUnavailable(`OpenKodo service is temporarily unavailable (HTTP ${response.status}).`);
    }
    if (response.status < 200 || response.status >= 300) {
      throw ctx.fail.apiFailure(`OpenKodo returned HTTP ${response.status}.`);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(response.bodyText);
    } catch {
      throw ctx.fail.parseFailure("OpenKodo returned invalid JSON.");
    }

    return normalizeUsage(decoded, ctx);
  },
});
