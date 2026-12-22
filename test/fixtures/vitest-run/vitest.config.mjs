import { defineConfig } from "vitest/config";

// The `.case.mjs` suffix keeps these deliberately failing files out of the
// repo root's own `test/**/*.test.mjs` suite.
export default defineConfig({
  test: {
    include: ["*.case.mjs"],
  },
});
