// 仅在 html2canvas 的副本中展开盐场报表，避免把手机上可横滑的列裁掉。
export function expandSaltReport(_document, report) {
  const container = report.closest(".salt-field-group") || report;
  container.style.minWidth = "1100px";
}

// 只在导出副本中恢复宽屏表格，保留页面的尺寸和滚动位置。
export function expandPeachReport(_document, report) {
  const container = report.closest(".peach-group") || report;
  container.style.minWidth = "1640px";
  report.querySelector(".toolbar")?.remove();
  // html2canvas 在重排前已将窄屏的 ::before 字段名复制成实体节点。
  report
    .querySelectorAll(
      "td > html2canvaspseudoelement, .player-stat > html2canvaspseudoelement",
    )
    .forEach((label) => label.remove());
}

/**
 * 将Canvas导出为图片并下载
 * 兼容处理移动端大图导出问题
 * @param {HTMLCanvasElement} canvas - canvas元素
 * @param {string} filename - 文件名
 */
export const downloadCanvasAsImage = (canvas, filename) => {
  try {
    // 优先尝试使用 toBlob，因为它处理大文件更有效率且不容易崩溃
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) {
          console.error("Canvas转换Blob失败");
          fallbackToDataURL(canvas, filename);
          return;
        }

        // 尝试使用 navigator.share (主要针对移动端)
        // 注意：navigator.share 需要在 HTTPS 环境下，且必须由用户手势触发
        // 这里作为一种尝试，如果失败则回退到下载链接
        if (
          navigator.share &&
          navigator.canShare &&
          navigator.canShare({
            files: [new File([blob], filename, { type: blob.type })],
          })
        ) {
          const file = new File([blob], filename, { type: blob.type });
          navigator
            .share({
              files: [file],
              title: "分享图片",
              text: filename,
            })
            .catch((err) => {
              console.log("分享失败，尝试下载:", err);
              downloadBlob(blob, filename);
            });
        } else {
          downloadBlob(blob, filename);
        }
      }, "image/png");
    } else {
      fallbackToDataURL(canvas, filename);
    }
  } catch (e) {
    console.error("导出图片出错:", e);
    fallbackToDataURL(canvas, filename);
  }
};

const downloadBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;

  // 兼容某些移动端浏览器，添加到body
  document.body.appendChild(link);

  try {
    link.click();
  } catch (e) {
    console.error("Link click failed", e);
  }

  // 清理
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 100);
};

const fallbackToDataURL = (canvas, filename) => {
  try {
    const imgUrl = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = imgUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (e) {
    console.error("DataURL导出失败:", e);
    // eslint-disable-next-line no-alert -- Preserve the existing native notification or confirmation flow.
    alert("导出图片失败，图片可能过大");
  }
};
