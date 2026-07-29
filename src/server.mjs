import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const modelPath = join(root, "model", "simulate.xsl");
const scenarioPath = join(root, "model", "scenario.xml");
const publicPath = join(root, "public");

const defaults = {
  decisionWaitMs: 5000,
  errorSpanArrivalMs: 9000,
  tracesPerMinute: 60000,
  errorRateBasisPoints: 250,
  baselineSampleBasisPoints: 100,
  traceSizeBytes: 16384,
};

const limits = {
  decisionWaitMs: [500, 30000],
  errorSpanArrivalMs: [500, 45000],
  tracesPerMinute: [600, 300000],
  errorRateBasisPoints: [1, 5000],
  baselineSampleBasisPoints: [0, 10000],
  traceSizeBytes: [1024, 262144],
};

const flagNames = {
  "decision-wait-ms": "decisionWaitMs",
  "error-span-arrival-ms": "errorSpanArrivalMs",
  "traces-per-minute": "tracesPerMinute",
  "error-rate-basis-points": "errorRateBasisPoints",
  "baseline-sample-basis-points": "baselineSampleBasisPoints",
  "trace-size-bytes": "traceSizeBytes",
};

const xsltParams = {
  decisionWaitMs: "decision_wait_ms",
  errorSpanArrivalMs: "error_span_arrival_ms",
  tracesPerMinute: "traces_per_minute",
  errorRateBasisPoints: "error_rate_basis_points",
  baselineSampleBasisPoints: "baseline_sample_basis_points",
  traceSizeBytes: "trace_size_bytes",
};

function integer(value, fallback, [minimum, maximum]) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed)
    ? Math.min(maximum, Math.max(minimum, parsed))
    : fallback;
}

function normalize(values = {}) {
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      integer(values[key], fallback, limits[key]),
    ]),
  );
}

function runtimeProof() {
  const version = execFileSync("xsltproc", ["--version"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
    .split("\n")
    .find(Boolean)
    ?.trim();
  const model = readFileSync(modelPath);

  return {
    engine: version ?? "xsltproc",
    modelSha256: createHash("sha256").update(model).digest("hex"),
    modelPath: "model/simulate.xsl",
  };
}

export function simulate(values = {}) {
  const inputs = normalize(values);
  const args = ["--nonet"];

  for (const [key, value] of Object.entries(inputs)) {
    args.push("--stringparam", xsltParams[key], String(value));
  }

  args.push(modelPath, scenarioPath);

  const output = execFileSync("xsltproc", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  return { ...JSON.parse(output), runtime: runtimeProof() };
}

function attribute(key, value) {
  if (typeof value === "boolean") {
    return { key, value: { boolValue: value } };
  }
  if (Number.isInteger(value)) {
    return { key, value: { intValue: String(value) } };
  }
  if (typeof value === "number") {
    return { key, value: { doubleValue: value } };
  }
  return { key, value: { stringValue: String(value) } };
}

function point(value, strategy, timeUnixNano) {
  const encoded = Number.isInteger(value)
    ? { asInt: String(value) }
    : { asDouble: value };
  return {
    attributes: [attribute("lab.strategy", strategy)],
    timeUnixNano,
    ...encoded,
  };
}

function gauge(name, unit, current, extended, timeUnixNano) {
  return {
    name,
    unit,
    gauge: {
      dataPoints: [
        point(current, "current-window", timeUnixNano),
        point(extended, "extended-window", timeUnixNano),
      ],
    },
  };
}

function sum(name, unit, current, extended, timeUnixNano) {
  return {
    name,
    unit,
    sum: {
      aggregationTemporality: 2,
      isMonotonic: true,
      dataPoints: [
        point(current, "current-window", timeUnixNano),
        point(extended, "extended-window", timeUnixNano),
      ],
    },
  };
}

function lateSpanHistogram(model, timeUnixNano) {
  const seconds = model.timeline.lateSpanAgeMs / 1000;
  const count = model.timeline.raceActive ? model.results.errorSignals : 0;
  const bounds = [1, 2, 5, 10, 30];
  const bucketCounts = Array(bounds.length + 1).fill("0");
  if (count > 0) {
    const index = bounds.findIndex((bound) => seconds <= bound);
    bucketCounts[index === -1 ? bounds.length : index] = String(count);
  }

  return {
    name: "otelcol_processor_tail_sampling_sampling_late_span_age",
    unit: "s",
    histogram: {
      aggregationTemporality: 2,
      dataPoints: [
        {
          attributes: [attribute("lab.strategy", "current-window")],
          timeUnixNano,
          count: String(count),
          sum: seconds * count,
          explicitBounds: bounds,
          bucketCounts,
        },
      ],
    },
  };
}

function span({
  traceId,
  spanId,
  parentSpanId,
  name,
  startTimeUnixNano,
  endTimeUnixNano,
  statusCode,
  attributes = [],
}) {
  return {
    traceId,
    spanId,
    ...(parentSpanId ? { parentSpanId } : {}),
    name,
    kind: 2,
    startTimeUnixNano,
    endTimeUnixNano,
    attributes,
    status: { code: statusCode },
  };
}

export function toOtlp(model) {
  const now = BigInt(Date.now()) * 1_000_000n;
  const timeUnixNano = now.toString();
  const start = (now - 10_000_000_000n).toString();
  const rootEnd = (now - 9_800_000_000n).toString();
  const errorStart = (now - 1_100_000_000n).toString();
  const errorEnd = (now - 1_000_000_000n).toString();
  const healthyTraceId = "11111111111111111111111111111111";
  const safeTraceId = "22222222222222222222222222222222";
  const orphanTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  const scope = {
    name: "telemetry.sh.tail-sampling-race-lab",
    version: "1.0.0",
  };
  const resource = {
    attributes: [
      attribute("service.name", "checkout-api"),
      attribute("deployment.environment.name", "lab"),
      attribute("lab.name", "tail-sampling-race-lab"),
    ],
  };

  const currentMemory = model.results.bufferMemoryMilliMib / 1000;
  const safeMemory = model.results.safeBufferMemoryMilliMib / 1000;

  return {
    schema: "otlp-json",
    generatedAt: new Date().toISOString(),
    finding: model.finding,
    runtime: model.runtime,
    metrics: {
      resourceMetrics: [
        {
          resource,
          scopeMetrics: [
            {
              scope,
              metrics: [
                sum(
                  "lab.tail_sampling.error_signals",
                  "{errors}",
                  model.results.errorSignals,
                  model.results.errorSignals,
                  timeUnixNano,
                ),
                gauge(
                  "lab.tail_sampling.error_traces_retained",
                  "{traces}",
                  model.results.retainedErrorTraces,
                  model.results.errorSignals,
                  timeUnixNano,
                ),
                gauge(
                  "lab.tail_sampling.correlation_gap",
                  "{traces}",
                  model.results.missingErrorTraces,
                  0,
                  timeUnixNano,
                ),
                gauge(
                  "lab.tail_sampling.buffer_memory",
                  "MiBy",
                  currentMemory,
                  safeMemory,
                  timeUnixNano,
                ),
                gauge(
                  "otelcol_processor_tail_sampling_sampling_traces_on_memory",
                  "{traces}",
                  model.results.bufferedTraceCount,
                  model.results.safeBufferedTraceCount,
                  timeUnixNano,
                ),
                lateSpanHistogram(model, timeUnixNano),
              ],
            },
          ],
        },
      ],
    },
    logs: {
      resourceLogs: [
        {
          resource,
          scopeLogs: [
            {
              scope,
              logRecords: [
                {
                  timeUnixNano,
                  severityNumber: 17,
                  severityText: "ERROR",
                  body: { stringValue: "payment authorization rejected" },
                  traceId: orphanTraceId,
                  spanId: "00f067aa0ba902b7",
                  attributes: [
                    attribute("lab.trace_exported", false),
                    attribute("lab.span_arrival_ms", model.inputs.errorSpanArrivalMs),
                    attribute("lab.decision_wait_ms", model.inputs.decisionWaitMs),
                    attribute("error.type", "PaymentRejected"),
                  ],
                },
                {
                  timeUnixNano,
                  severityNumber: 13,
                  severityText: "WARN",
                  body: { stringValue: "tail-sampling decision preceded error span" },
                  attributes: [
                    attribute("lab.late_span_age_ms", model.timeline.lateSpanAgeMs),
                    attribute(
                      "lab.missing_error_traces",
                      model.results.missingErrorTraces,
                    ),
                  ],
                },
                {
                  timeUnixNano,
                  severityNumber: 9,
                  severityText: "INFO",
                  body: { stringValue: "extended window retains error evidence" },
                  traceId: safeTraceId,
                  spanId: "2222222222222222",
                  attributes: [
                    attribute(
                      "lab.safe_decision_wait_ms",
                      model.results.safeDecisionWaitMs,
                    ),
                    attribute("lab.trace_exported", true),
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    traces: {
      resourceSpans: [
        {
          resource: {
            attributes: [
              ...resource.attributes,
              attribute("lab.strategy", "current-window"),
            ],
          },
          scopeSpans: [
            {
              scope,
              spans: [
                span({
                  traceId: healthyTraceId,
                  spanId: "1111111111111111",
                  name: "POST /checkout",
                  startTimeUnixNano: start,
                  endTimeUnixNano: rootEnd,
                  statusCode: 1,
                  attributes: [
                    attribute("lab.sampled_by", "baseline"),
                    attribute("http.response.status_code", 200),
                  ],
                }),
              ],
            },
          ],
        },
        {
          resource: {
            attributes: [
              ...resource.attributes,
              attribute("lab.strategy", "extended-window"),
            ],
          },
          scopeSpans: [
            {
              scope,
              spans: [
                span({
                  traceId: safeTraceId,
                  spanId: "2222222222222222",
                  name: "POST /checkout",
                  startTimeUnixNano: start,
                  endTimeUnixNano: errorEnd,
                  statusCode: 2,
                  attributes: [
                    attribute("tailsampling.policy", "keep-errors"),
                    attribute("http.response.status_code", 500),
                  ],
                }),
                span({
                  traceId: safeTraceId,
                  spanId: "3333333333333333",
                  parentSpanId: "2222222222222222",
                  name: "payment.authorize",
                  startTimeUnixNano: errorStart,
                  endTimeUnixNano: errorEnd,
                  statusCode: 2,
                  attributes: [
                    attribute("error.type", "PaymentRejected"),
                    attribute("lab.span_arrival_ms", model.inputs.errorSpanArrivalMs),
                  ],
                }),
              ],
            },
          ],
        },
      ],
    },
  };
}

function queryObject(searchParams) {
  return Object.fromEntries(searchParams.entries());
}

function cliObject(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index]?.replace(/^--/, "");
    const key = flagNames[flag];
    if (key && args[index + 1] !== undefined) {
      values[key] = args[index + 1];
    }
  }
  return values;
}

function sendJson(response, value, status = 200) {
  const body = `${JSON.stringify(value, null, 2)}\n`;
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  response.end(body);
}

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function serveStatic(response, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!["index.html", "styles.css", "app.js"].includes(relative)) {
    sendJson(response, { error: "not found" }, 404);
    return;
  }
  const file = join(publicPath, relative);
  const body = readFileSync(file);
  response.writeHead(200, {
    "content-type": contentTypes[extname(file)] ?? "application/octet-stream",
    "content-length": body.length,
  });
  response.end(body);
}

export function createLabServer() {
  return createServer((request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/healthz") {
        sendJson(response, {
          ok: true,
          lab: "tail-sampling-race-lab",
          runtime: runtimeProof(),
        });
        return;
      }
      if (url.pathname === "/api/simulate") {
        sendJson(response, simulate(queryObject(url.searchParams)));
        return;
      }
      if (url.pathname === "/api/telemetry") {
        sendJson(response, toOtlp(simulate(queryObject(url.searchParams))));
        return;
      }
      serveStatic(response, url.pathname);
    } catch (error) {
      sendJson(response, { error: error.message }, 500);
    }
  });
}

const command = process.argv[2];
if (command === "serve") {
  const port = integer(process.env.PORT, 8080, [1, 65535]);
  createLabServer().listen(port, "0.0.0.0", () => {
    process.stdout.write(
      `tail-sampling-race-lab listening on http://0.0.0.0:${port}\n`,
    );
  });
} else if (command === "simulate") {
  process.stdout.write(`${JSON.stringify(simulate(cliObject(process.argv.slice(3))), null, 2)}\n`);
} else if (command === "telemetry") {
  process.stdout.write(
    `${JSON.stringify(toOtlp(simulate(cliObject(process.argv.slice(3)))), null, 2)}\n`,
  );
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stderr.write(
    "Usage: node src/server.mjs <serve|simulate|telemetry> [--decision-wait-ms 5000 ...]\n",
  );
  process.exitCode = 1;
}
