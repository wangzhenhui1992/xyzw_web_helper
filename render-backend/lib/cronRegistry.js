// Own timers separately from the database snapshot. Only a complete, valid
// read (including a confirmed empty list) may replace an active schedule.
export function createCronRegistry({ cron, supabase, executeTask, addLog }) {
  let jobs = new Map();
  let version = 0;
  let stale = true;
  const expression = (task) => task.cron_expr || task.cron_expression;
  async function fire(id, job, task) {
    if (jobs.get(id) !== job) return;
    try {
      // A failed refresh may have hidden a cancellation. Verify this task
      // before using its still-live timer, even if the full table was unreadable.
      if (stale) {
        const { data, error } = await supabase
          .from("cron_tasks")
          .select("*")
          .eq("id", task.id)
          .single();
        if (jobs.get(id) !== job) return;
        if (
          error ||
          !data?.enabled ||
          String(data.id) !== id ||
          expression(data) !== expression(task)
        ) {
          addLog("WARN", "cron", "定时任务未能核实，跳过此次执行", {
            taskId: id,
          });
          return;
        }
        task = data;
      }
      await executeTask(task);
    } catch {
      addLog("ERROR", "cron", "定时任务执行失败", { taskId: id });
    }
  }
  function schedule(task, id) {
    const rule = expression(task);
    if (!task.enabled || !rule || !cron.validate(rule))
      throw new Error("定时表达式无效");
    const job = cron.schedule(rule, () => fire(id, job, task), {
      timezone: "Asia/Shanghai",
    });
    return job;
  }
  async function reload() {
    const revision = ++version;
    const next = new Map();
    try {
      const { data, error } = await supabase
        .from("cron_tasks")
        .select("*")
        .eq("enabled", true);
      if (version !== revision) return;
      if (error || !Array.isArray(data)) throw new Error("定时计划读取失败");
      for (const task of data) {
        const id = String(task?.id ?? "");
        if (!id || next.has(id)) throw new Error("定时计划标识无效");
        next.set(id, schedule(task, id));
      }
    } catch {
      for (const job of next.values()) job.stop();
      if (version === revision) {
        stale = true;
        addLog(
          "ERROR",
          "cron",
          "计划加载失败，保留已有定时器，执行前重新核实任务",
        );
      }
      return;
    }
    const previous = jobs;
    jobs = next;
    stale = false;
    for (const job of previous.values()) job.stop();
    addLog("INFO", "cron", `已注册 ${jobs.size} 个定时任务`);
  }
  // Apply acknowledged local edits immediately, invalidating older reads.
  // A disabled, deleted or invalid task must not inherit the old timer.
  function replace(id, task) {
    version++;
    const key = String(id);
    jobs.get(key)?.stop();
    jobs.delete(key);
    if (!task?.enabled) return;
    try {
      jobs.set(key, schedule(task, key));
    } catch {
      stale = true;
      addLog("ERROR", "cron", "定时计划无效，未注册", { taskId: id });
    }
  }
  return {
    reload,
    replace,
    get size() {
      return jobs.size;
    },
    get stale() {
      return stale;
    },
  };
}
