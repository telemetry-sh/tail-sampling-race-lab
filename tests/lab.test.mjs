import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

import { createLabServer, simulate, toOtlp } from "../src/server.mjs";

test("default decision races the late error span", () => {
  const model = simulate();

  assert.equal(model.timeline.raceActive, true);
  assert.equal(model.timeline.lateSpanAgeMs, 4000);
  assert.equal(model.results.errorSignals, 1500);
  assert.equal(model.results.retainedErrorTraces, 15);
  assert.equal(model.results.missingErrorTraces, 1485);
  assert.equal(model.results.errorTraceCoverageBasisPoints, 100);
  assert.equal(model.results.bufferMemoryMilliMib, 78125);
});

test("a window beyond span arrival retains every error trace", () => {
  const model = simulate({ decisionWaitMs: 12000 });

  assert.equal(model.timeline.raceActive, false);
  assert.equal(model.timeline.lateSpanAgeMs, 0);
  assert.equal(model.results.retainedErrorTraces, 1500);
  assert.equal(model.results.missingErrorTraces, 0);
  assert.equal(model.results.errorTraceCoverageBasisPoints, 10000);
});

test("zero baseline makes a late error completely untraceable", () => {
  const model = simulate({ baselineSampleBasisPoints: 0 });

  assert.equal(model.results.retainedErrorTraces, 0);
  assert.equal(model.results.missingErrorTraces, 1500);
});

test("the smallest traffic and error rate still produce a valid scenario", () => {
  const model = simulate({
    tracesPerMinute: 600,
    errorRateBasisPoints: 1,
  });

  assert.equal(model.results.errorSignals, 1);
  assert.equal(Number.isFinite(model.results.errorTraceCoverageBasisPoints), true);
});

test("inputs are clamped before reaching XSLT", () => {
  const model = simulate({
    decisionWaitMs: -10,
    errorSpanArrivalMs: 90000,
    tracesPerMinute: 2,
    errorRateBasisPoints: 9000,
    baselineSampleBasisPoints: -1,
    traceSizeBytes: 999999,
  });

  assert.deepEqual(model.inputs, {
    decisionWaitMs: 500,
    errorSpanArrivalMs: 45000,
    tracesPerMinute: 600,
    errorRateBasisPoints: 5000,
    baselineSampleBasisPoints: 0,
    traceSizeBytes: 262144,
  });
});

test("OTLP exposes cross-signal correlation loss and late-span telemetry", () => {
  const model = simulate();
  const payload = toOtlp(model);
  const metrics = payload.metrics.resourceMetrics[0].scopeMetrics[0].metrics;
  const names = metrics.map((metric) => metric.name);
  const logRecords = payload.logs.resourceLogs[0].scopeLogs[0].logRecords;
  const spans = payload.traces.resourceSpans.flatMap((resource) =>
    resource.scopeSpans.flatMap((scope) => scope.spans),
  );

  assert.ok(names.includes("lab.tail_sampling.correlation_gap"));
  assert.ok(
    names.includes(
      "otelcol_processor_tail_sampling_sampling_late_span_age",
    ),
  );
  assert.equal(logRecords[0].traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(
    spans.some((span) => span.traceId === logRecords[0].traceId),
    false,
  );
  assert.equal(
    spans.filter((span) => span.traceId === "22222222222222222222222222222222")
      .length,
    2,
  );
});

test("runtime proof identifies and hashes the XSLT model", () => {
  const model = simulate();

  assert.match(model.runtime.engine, /libxml|xsltproc/i);
  assert.match(model.runtime.modelSha256, /^[a-f0-9]{64}$/);
  assert.equal(model.runtime.modelPath, "model/simulate.xsl");
});

test("HTTP endpoints expose the UI, model, telemetry, and health", async (context) => {
  const server = createLabServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => server.close());
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;

  const [page, model, telemetry, health] = await Promise.all([
    fetch(base).then((response) => response.text()),
    fetch(`${base}/api/simulate?decisionWaitMs=12000`).then((response) =>
      response.json(),
    ),
    fetch(`${base}/api/telemetry`).then((response) => response.json()),
    fetch(`${base}/healthz`).then((response) => response.json()),
  ]);

  assert.match(page, /The trace didn't/);
  assert.equal(model.timeline.raceActive, false);
  assert.equal(telemetry.schema, "otlp-json");
  assert.equal(health.ok, true);
});
