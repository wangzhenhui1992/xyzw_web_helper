import assert from "node:assert/strict";
import test from "node:test";
import { resolveConfig } from "vite";

for (const optionsKey of ["server", "preview"]) {
  test(`Vite ${optionsKey} opens a browser only on explicit request`, async () => {
    const preview = optionsKey === "preview";
    const mode = preview ? "production" : "development";
    // Vite forwards the CLI's --open option in the corresponding config section.
    const resolve = (options) =>
      resolveConfig({ [optionsKey]: options }, "serve", mode, mode, preview);

    const defaults = await resolve({});
    assert.equal(Boolean(defaults[optionsKey].open), false);
    const explicit = await resolve({ open: true });
    assert.equal(explicit[optionsKey].open, true);
  });
}
