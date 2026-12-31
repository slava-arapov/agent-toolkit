import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import { calibrate } from "../evals/calibrate-all.mjs";

const source = readFileSync(new URL("../evals/registry.yaml", import.meta.url), "utf8");
const { scenarios } = parse(source);

test("общая калибровка сохраняет порядок команд при перестановке сценариев", () => {
  const reversed = Object.fromEntries(Object.entries(scenarios).reverse());
  for (const input of [source, stringify({ scenarios: reversed })]) {
    const calls = [];
    const code = calibrate(input, (exe, args) => {
      assert.equal(exe, process.execPath);
      calls.push(args);
      return { status: 0 };
    });

    assert.equal(code, 0);
    assert.deepEqual(calls, [
      ["evals/calibrate.mjs"],
      ["evals/experiments/e003/calibrate.mjs"],
      ["evals/experiments/e004/calibrate.mjs"],
      ["evals/experiments/e005/calibrate.mjs"],
      ["evals/experiments/e008/calibrate.mjs"],
      ["evals/experiments/e009/calibrate.test.mjs"],
      ["evals/experiments/e013/calibrate.test.mjs"],
      ["evals/experiments/e014/calibrate.mjs"],
      ["evals/experiments/e015/calibrate.mjs"],
      ["evals/experiments/e002/run.mjs"],
      ["evals/experiments/e002/review-cli.mjs"],
    ]);
  }
});

test("реестр разделяет общую фикстуру R01 и исключённые сценарии", () => {
  const ids = (id) => Object.keys(scenarios).filter(key => scenarios[key].calibration === id).sort();
  assert.deepEqual(ids("r01"), ["E002-R01-S1", "E002-R01-S2", "E002-R01-replay"]);
  assert.deepEqual(ids(null), ["E002-R03", "E006", "E007"]);
});

test("ошибки реестра обнаруживаются до первого запуска", () => {
  const spawn = () => assert.fail("unexpected spawn");
  for (const entry of ["{}", "{calibration:}", "{calibration: ~}", "{calibration: unknown}"]) {
    assert.throws(() => calibrate(source + "\n  Extra: " + entry, spawn), /Extra.calibration/);
  }
  assert.throws(() => calibrate("scenarios: []", spawn), /scenarios/);
  assert.throws(() => calibrate(source + "\n  E001: {}", spawn), /E001/);
  const missing = { ...scenarios, E001: { calibration: null } };
  assert.throws(() => calibrate(stringify({ scenarios: missing }), spawn), /e001/);
});

test("ошибка останавливает запуск и сохраняет код процесса", () => {
  for (const status of [7, null]) {
    let calls = 0;
    const code = calibrate(source, () => {
      calls++;
      return { status: calls === 2 ? status : 0 };
    });
    assert.equal(calls, 2);
    assert.equal(code, status ?? 1);
  }
});
