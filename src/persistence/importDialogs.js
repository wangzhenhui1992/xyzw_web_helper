import { h } from "vue";
import {
  collectFullBackup,
  downloadBackupFile,
  restoreFullBackup,
  snapshotFromBackup,
} from "../utils/fullBackup.js";
import { previewTokenImport, usesBinRefresh } from "../utils/tokenImport.js";
import { databasePage, snapshot } from "./store.js";

const names = (roles) =>
  roles.map((r) => [r.name, r.server].filter(Boolean).join(" · ")).join("、");
const lines = (text) => () =>
  h(
    "div",
    {
      style: {
        whiteSpace: "pre-line",
        overflowWrap: "anywhere",
        maxHeight: "50vh",
        overflowY: "auto",
      },
    },
    text,
  );
export function confirmCredentialExport(dialog, save) {
  dialog.warning({
    title: "确认下载备份",
    content:
      "文件可能包含明文 Token、可还原的 BIN 登录凭据与个人配置。请仅保存在可信设备，不要转发。",
    positiveText: "确认下载",
    negativeText: "取消",
    onPositiveClick: save,
  });
}
export function confirmTokenImport(dialog, message, store, data, onSuccess) {
  let preview;
  try {
    preview = previewTokenImport(data, store.gameTokens, snapshot());
  } catch (error) {
    message.error(error.message);
    return;
  }
  const { added, skipped, missing, tasks, settings } = preview;
  if (!added.length) {
    message.warning("文件内角色均已存在，未修改角色或设置");
    return;
  }
  const ids = added.map((r) => r.id);
  const details = [
    "仅新增，不移除已有角色，不开启托管。请确认文件来源可信。",
    `新增 ${added.length} 个 · ${names(added)}`,
    skipped.length && `跳过重复角色 ${skipped.length} 个 · ${names(skipped)}`,
    missing.length && `缺少刷新凭据，过期后需重新登录 · ${names(missing)}`,
    added.some((r) => r.wsUrl || r.sourceUrl) &&
      "包含自定义连接或刷新地址，使用前请核对。",
    data.scheduledTasks &&
      `仅导入全部成员均为新增角色的计划，初始停用。新增 ${
        tasks.length
      } 个，跳过 ${data.scheduledTasks.length - tasks.length} 个。`,
    settings.size &&
      `新增 ${settings.size} 份设置，保留已有设置，消耗需重新核对。`,
  ].filter(Boolean);
  const card = dialog.warning({
    title: "核对导入范围",
    content: lines(details.join("\n")),
    positiveText: `确认新增 ${added.length} 个角色`,
    negativeText: "取消",
    async onPositiveClick() {
      if (card.loading) return false;
      card.loading = true;
      try {
        await store.importTokens(data, ids);
      } catch (error) {
        message.error(error.message || "未能确认导入，原列表已保留");
        return false;
      } finally {
        card.loading = false;
      }
      message.success(
        databasePage
          ? `已保存 ${ids.length} 个角色`
          : "已添加到本页，刷新后失效",
      );
      onSuccess?.(ids);
    },
  });
}

export function backupImpact(records) {
  const local = snapshot();
  const roles = JSON.parse(records.get("gameTokens") ?? "[]");
  const existing = JSON.parse(local.get("gameTokens") ?? "[]");
  const ids = new Set(roles.map((r) => r.id));
  const old = new Set(existing.map((r) => r.id));
  const missing = roles.filter(
    (r) =>
      !r.combUser &&
      !records.has(`bin:${r.id}`) &&
      (usesBinRefresh(r.importMethod) || !r.sourceUrl),
  );
  const conflicts = roles.filter((r) => old.has(r.id));
  const removed = existing.filter((r) => !ids.has(r.id));
  const added = roles.filter((r) => !old.has(r.id));
  return [
    `新增 ${added.length} 个${added.length ? ` · ${names(added)}` : ""}`,
    conflicts.length &&
      `同 ID 角色 · ${names(conflicts)}。合并时保留已有凭据。`,
    removed.length && `合并保留、覆盖会移除 · ${names(removed)}`,
    missing.length &&
      `文件未带刷新资料 · ${names(missing)}。凭据失效后请重新登录。`,
    "不改变后台托管和续期授权。备份中的前台计划初始停用。请只导入本人可信文件。",
  ]
    .filter(Boolean)
    .join("\n");
}
export function confirmBackupRestore(dialog, message, data) {
  let impact;
  try {
    const incoming = snapshotFromBackup(data);
    if (!incoming.size) throw new Error("文件没有可恢复的数据");
    impact = backupImpact(incoming);
  } catch (e) {
    message.error(e.message);
    return;
  }
  async function restore(mode) {
    try {
      await restoreFullBackup(data, mode);
      message.success("数据库已确认，正在重新载入");
      window.location.reload();
    } catch (e) {
      message.error(e.message || "未能确认恢复，请重新载入并核对");
      return false;
    }
  }
  dialog.warning({
    title: "恢复备份",
    content: lines(impact),
    positiveText: "确认合并到数据库",
    negativeText: "查看覆盖选项",
    onPositiveClick: () => restore("merge"),
    onNegativeClick: () =>
      dialog.error({
        title: "覆盖全部工作台资料",
        content: lines(
          `${
            impact
          }\n覆盖会清除文件中没有的角色、凭据与设置。确认后先下载含明文 Token 和 BIN 的当前备份，请确认设备可信且已保存副本再继续。`,
        ),
        positiveText: "下载当前备份",
        negativeText: "取消",
        async onPositiveClick() {
          downloadBackupFile(await collectFullBackup());
          dialog.error({
            title: "确认已保存备份？",
            content: "覆盖会替换整个工作台。已授权的后台计划仍可能继续执行。",
            positiveText: "已备份，确认覆盖",
            negativeText: "取消",
            onPositiveClick: () => restore("replace"),
          });
        },
      }),
  });
}
