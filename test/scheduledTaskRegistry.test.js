import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { availableTasks } from "../src/utils/batch/constants.js";

const source = await readFile(
  new URL("../src/views/BatchDailyTasks.vue", import.meta.url),
  "utf8",
);
const script = source.match(/<script setup>([\s\S]*?)<\/script>/)[1];
const ast = ts.createSourceFile(
  "BatchDailyTasks.js",
  script,
  ts.ScriptTarget.ES2022,
  true,
);
const declaration = ast.statements.find(
  (node) =>
    ts.isFunctionDeclaration(node) && node.name.text === "getScheduledTask",
);
const createActions = ast.statements.find(
  (node) =>
    ts.isFunctionDeclaration(node) && node.name.text === "createActions",
);
const context = vm.createContext({ availableTasks, HERO_DICT: {} });
// Instantiate the same factories the component uses without firing a command.
for (const [, name, file] of createActions
  .getText(ast)
  .matchAll(/(create(Tasks\w+))\(deps\)/g)) {
  const path = `../src/utils/batch/t${file.slice(1)}.js`;
  const module = await readFile(new URL(path, import.meta.url), "utf8");
  const factory = ts
    .createSourceFile(path, module, ts.ScriptTarget.ES2022, true)
    .statements.find(
      (node) => ts.isFunctionDeclaration(node) && node.name.text === name,
    );
  vm.runInContext(factory.getText().replace(/^export /, ""), context);
}
vm.runInContext(createActions.getText(ast), context);
vm.runInContext(declaration.getText(ast), context);
const functions = context.createActions({});

test("every configured scheduled task resolves to its existing implementation", () => {
  for (const { value } of availableTasks) {
    assert.equal(typeof functions[value], "function", value);
    assert.equal(
      context.getScheduledTask(value, functions),
      functions[value],
      value,
    );
  }
});

test("saved Xuanwu schedules resolve under the current treasure hunt label", () => {
  const savedId = "batchXuanwuBlessing";
  const task = availableTasks.find(({ value }) => value === savedId);
  assert.equal(task?.label, "一键换皮寻宝");
  assert.equal(
    context.getScheduledTask(savedId, functions),
    functions[savedId],
  );
});

test("unknown task identifiers cannot evaluate source or resolve inherited properties", () => {
  for (const value of [
    "missing",
    "constructor",
    "toString",
    "__proto__",
    "globalThis.executed = true",
  ]) {
    assert.equal(context.getScheduledTask(value, functions), undefined);
  }
  assert.equal(context.executed, undefined);
});

test("registered manual-only tools are not runnable through a saved task ID", () => {
  const handlers = {
    ...functions,
    queryLegionById: () => {},
    batchApexVote: () => {},
  };
  assert.equal(
    context.getScheduledTask("queryLegionById", handlers),
    undefined,
  );
  assert.equal(context.getScheduledTask("batchApexVote", handlers), undefined);
});
