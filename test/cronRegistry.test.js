import assert from "node:assert/strict";
import test from "node:test";
import { createCronRegistry } from "../render-backend/lib/cronRegistry.js";
const task = { id: 1, enabled: true, cron_expr: "0 9 * * *", name: "测试任务" };
function fixture() {
  const timers = [];
  const sent = [];
  const state = {
    load: async () => ({ data: [task] }),
    lookup: async () => ({ data: task }),
  };
  const cron = {
    validate: (r) => r !== "invalid",
    schedule(rule, fire, options) {
      assert.equal(options.timezone, "Asia/Shanghai");
      const job = {
        rule,
        fire,
        stop() {
          this.stopped = true;
        },
      };
      timers.push(job);
      return job;
    },
  };
  const supabase = {
    from: () => ({
      select: () => ({
        eq: (key) =>
          key === "id" ? { single: () => state.lookup() } : state.load(),
      }),
    }),
  };
  const registry = createCronRegistry({
    cron,
    supabase,
    executeTask: async (item) => sent.push(item),
    addLog() {},
  });
  return { registry, timers, state, sent };
}
test("旧托管计划读取失败或配置异常时保留旧定时器，核验授权后才执行，成功空表清空", async () => {
  const { registry, timers, state, sent } = fixture();
  await registry.reload();
  const original = timers[0];
  for (const load of [
    async () => ({ data: null, error: { message: "超时" } }),
    async () => ({ data: [], error: { message: "读取失败" } }),
    async () => {
      throw new Error("offline");
    },
    async () => ({ data: [task, { ...task, id: 2, cron_expr: "invalid" }] }),
  ]) {
    state.load = load;
    await registry.reload();
    assert.equal(registry.size, 1);
    assert.equal(registry.stale, true);
    assert.equal(original.stopped, undefined);
  }
  assert.ok(timers.slice(1).every((t) => t.stopped));
  for (const data of [
    null,
    { ...task, enabled: false },
    { ...task, cron_expr: "0 8 * * *" },
  ]) {
    state.lookup = async () => ({ data });
    await original.fire();
  }
  assert.equal(sent.length, 0);
  state.lookup = async () => ({ data: task });
  await original.fire();
  assert.deepEqual(sent, [task]);
  state.load = async () => ({ data: [] });
  await registry.reload();
  assert.equal(registry.stale, false);
  assert.equal(registry.size, 0);
  assert.equal(original.stopped, true);
  await original.fire();
  assert.deepEqual(sent, [task]);
});
test("过期的重新加载结果不能覆盖本地更新、删除或更新的一次读取", async () => {
  const { registry, timers, state, sent } = fixture();
  await registry.reload();
  const slow = Promise.withResolvers();
  state.load = () => slow.promise;
  const pending = registry.reload();
  registry.replace("1", { ...task, enabled: false });
  slow.resolve({ data: [task] });
  await pending;
  assert.equal(registry.size, 0);
  const old = Promise.withResolvers();
  state.load = () => old.promise;
  const stale = registry.reload();
  state.load = async () => ({
    data: [{ ...task, cron_expr: null, cron_expression: "0 10 * * *" }],
  });
  await registry.reload();
  old.resolve({ data: [] });
  await stale;
  assert.equal(registry.size, 1);
  assert.equal(timers.at(-1).rule, "0 10 * * *");
  await timers.at(-1).fire();
  assert.equal(sent.length, 1);
  registry.replace(task.id);
  assert.equal(registry.size, 0);
});
