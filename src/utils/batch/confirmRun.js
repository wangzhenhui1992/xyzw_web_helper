import { NButton, NSpace } from "naive-ui";
import { h } from "vue";

export function roleLabel(role) {
  return [role.name, role.server].filter(Boolean).join(" · ") || "未命名角色";
}

// The caller holds a snapshot of the exact settings represented by these rows.
// Dismissal, escape and route cancellation can never start an action.
export function confirmRun(
  dialog,
  { title, rows, details, allowFree = false, submit = "确认执行" },
) {
  return new Promise((resolve) => {
    const choose = (choice) => {
      resolve(choice);
      instance.destroy();
    };
    const button = (label, choice, type) =>
      h(NButton, { type, onClick: () => choose(choice) }, () => label);

    const instance = dialog.warning({
      title,
      content: () =>
        h(
          "div",
          {
            style: {
              maxHeight: "52vh",
              overflow: "auto",
              overflowWrap: "anywhere",
            },
          },
          [
            h("p", details),
            ...rows.map(({ name, text }) =>
              h("p", [h("strong", name), h("br"), text]),
            ),
          ],
        ),
      action: () =>
        h(NSpace, { justify: "end" }, () => [
          button("取消", "cancel"),
          allowFree && button("仅执行免费项目", "free", "primary"),
          button(submit, "confirm", allowFree ? "warning" : "primary"),
        ]),
      onAfterLeave: () => resolve("cancel"),
    });
  });
}
