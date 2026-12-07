import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const cargo = process.platform === "win32" ? "cargo.exe" : "cargo";
const rustc = process.platform === "win32" ? "rustc.exe" : "rustc";
const expectedSizes = [10, 100, 1_000, 10_000];

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? "");
    throw new Error(`Command failed: ${command} ${args.join(" ")} (exit ${result.status})`);
  }
  return result.stdout.trim();
}

function parseSamples(output, implementation) {
  const samples = output.split(/\r?\n/).filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  const bySize = new Map(samples.map((sample) => [sample.candidates, sample]));
  if (bySize.size !== expectedSizes.length || expectedSizes.some((size) => !bySize.has(size))) {
    throw new Error(`${implementation} benchmark did not report every expected candidate size`);
  }
  for (const sample of samples) {
    if (sample.implementation !== implementation || sample.iterations !== 120 ||
        !Number.isSafeInteger(sample.p50_ns) || !Number.isSafeInteger(sample.p95_ns) ||
        sample.p50_ns <= 0 || sample.p95_ns < sample.p50_ns) {
      throw new Error(`${implementation} benchmark returned an invalid sample`);
    }
  }
  return bySize;
}

const rustVersion = run(rustc, ["--version", "--verbose"]);
const cargoVersion = run(cargo, ["--version"]);
const rustOutput = run(cargo, ["bench", "--locked", "-p", "runner-dispatch-core", "--bench", "ranking"]);
const javascriptOutput = run(process.execPath, ["scripts/benchmark-dispatch-ranking.mjs"]);
const rust = parseSamples(rustOutput, "rust");
const javascript = parseSamples(javascriptOutput, "javascript");

const comparisons = expectedSizes.map((candidates) => {
  const rustSample = rust.get(candidates);
  const javascriptSample = javascript.get(candidates);
  return {
    candidates,
    rust_p50_ns: rustSample.p50_ns,
    rust_p95_ns: rustSample.p95_ns,
    javascript_p50_ns: javascriptSample.p50_ns,
    javascript_p95_ns: javascriptSample.p95_ns,
    rust_p50_speedup: Number((javascriptSample.p50_ns / rustSample.p50_ns).toFixed(3)),
  };
});

const report = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  machine: {
    platform: process.platform,
    release: os.release(),
    architecture: process.arch,
    cpu: os.cpus()[0]?.model ?? "unknown",
    logical_cpu_count: os.cpus().length,
    node: process.version,
  },
  toolchains: {
    rustc: rustVersion,
    cargo: cargoVersion,
  },
  methodology: {
    warmup_iterations: 30,
    measured_iterations: 120,
    clock: "high-resolution monotonic clock",
    dataset_construction: "excluded from measured ranking calls",
    comparison_note: "Microbenchmark only; does not include database, routing, serialization, process-boundary or transaction costs.",
  },
  comparisons,
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
