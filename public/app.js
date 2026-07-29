const fieldNames = [
  "decisionWaitMs",
  "errorSpanArrivalMs",
  "tracesPerMinute",
  "errorRateBasisPoints",
  "baselineSampleBasisPoints",
  "traceSizeBytes",
];

const defaults = {
  decisionWaitMs: 5000,
  errorSpanArrivalMs: 9000,
  tracesPerMinute: 60000,
  errorRateBasisPoints: 250,
  baselineSampleBasisPoints: 100,
  traceSizeBytes: 16384,
};

const fields = Object.fromEntries(
  fieldNames.map((name) => [name, document.getElementById(name)]),
);
const formatNumber = new Intl.NumberFormat("en-US");
let requestSerial = 0;
let debounceTimer;

function seconds(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

function mib(milliMib) {
  return `${(milliMib / 1000).toFixed(1)} MiB`;
}

function percentage(basisPoints) {
  return `${(basisPoints / 100).toFixed(basisPoints % 100 === 0 ? 1 : 2)}%`;
}

function updateOutputs() {
  document.getElementById("decisionWaitMs-output").textContent = seconds(
    Number(fields.decisionWaitMs.value),
  );
  document.getElementById("errorSpanArrivalMs-output").textContent = seconds(
    Number(fields.errorSpanArrivalMs.value),
  );
  document.getElementById("tracesPerMinute-output").textContent =
    formatNumber.format(Number(fields.tracesPerMinute.value));
  document.getElementById("errorRateBasisPoints-output").textContent =
    percentage(Number(fields.errorRateBasisPoints.value));
  document.getElementById("baselineSampleBasisPoints-output").textContent =
    percentage(Number(fields.baselineSampleBasisPoints.value));
  document.getElementById("traceSizeBytes-output").textContent =
    `${formatNumber.format(Number(fields.traceSizeBytes.value) / 1024)} KiB`;
}

function renderTimeline(model) {
  const horizon = Math.max(
    model.results.safeDecisionWaitMs,
    model.inputs.errorSpanArrivalMs,
    model.inputs.decisionWaitMs,
  );
  const decisionPosition = (model.inputs.decisionWaitMs / horizon) * 100;
  const errorPosition = (model.inputs.errorSpanArrivalMs / horizon) * 100;
  const gapStart = Math.min(decisionPosition, errorPosition);
  const gapWidth = Math.abs(errorPosition - decisionPosition);

  document.getElementById("decision-window").style.width =
    `${decisionPosition}%`;
  document.getElementById("decision-event").style.left =
    `${decisionPosition}%`;
  document.getElementById("error-event").style.left = `${errorPosition}%`;
  document.getElementById("late-gap").style.left = `${gapStart}%`;
  document.getElementById("late-gap").style.width =
    model.timeline.raceActive ? `${gapWidth}%` : "0%";
  document.getElementById("decision-time").textContent = seconds(
    model.inputs.decisionWaitMs,
  );
  document.getElementById("arrival-time").textContent = seconds(
    model.inputs.errorSpanArrivalMs,
  );
  document.getElementById("timeline-end").textContent = seconds(horizon);

  const status = document.getElementById("race-status");
  status.textContent = model.timeline.raceActive
    ? `${seconds(model.timeline.lateSpanAgeMs)} late`
    : "error included";
  status.classList.toggle("is-late", model.timeline.raceActive);
  status.classList.toggle("is-safe", !model.timeline.raceActive);
}

function render(model) {
  const { results } = model;
  const missingBasisPoints = 10000 - results.errorTraceCoverageBasisPoints;

  document.getElementById("missing-percent").textContent =
    percentage(missingBasisPoints);
  document.getElementById("missing-count").textContent = formatNumber.format(
    results.missingErrorTraces,
  );
  document.getElementById("metric-errors").textContent = formatNumber.format(
    results.errorSignals,
  );
  document.getElementById("log-errors").textContent = formatNumber.format(
    results.errorSignals,
  );
  document.getElementById("trace-errors").textContent = formatNumber.format(
    results.retainedErrorTraces,
  );
  document.getElementById("current-coverage").textContent =
    `${percentage(results.errorTraceCoverageBasisPoints)} coverage`;
  document.getElementById("current-memory").textContent = mib(
    results.bufferMemoryMilliMib,
  );
  document.getElementById("safe-memory").textContent = mib(
    results.safeBufferMemoryMilliMib,
  );
  document.getElementById("memory-delta").textContent =
    `+${mib(results.memoryDeltaMilliMib)}`;
  document.getElementById("safe-window-copy").textContent =
    `Wait ${seconds(results.safeDecisionWaitMs)} to include the late error span.`;

  renderTimeline(model);
}

async function refresh() {
  updateOutputs();
  const serial = ++requestSerial;
  const query = new URLSearchParams(
    Object.fromEntries(
      fieldNames.map((name) => [name, fields[name].value]),
    ),
  );

  try {
    const response = await fetch(`/api/simulate?${query}`);
    if (!response.ok) {
      throw new Error(`simulation returned ${response.status}`);
    }
    const model = await response.json();
    if (serial === requestSerial) {
      render(model);
    }
  } catch (error) {
    document.getElementById("race-status").textContent = error.message;
  }
}

for (const field of Object.values(fields)) {
  field.addEventListener("input", () => {
    updateOutputs();
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(refresh, 80);
  });
}

document.getElementById("reset-button").addEventListener("click", () => {
  for (const [name, value] of Object.entries(defaults)) {
    fields[name].value = value;
  }
  refresh();
});

refresh();
