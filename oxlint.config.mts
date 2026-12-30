import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: [
    ...core.ignorePatterns,
    "src/utils/__fixtures__/**",
    "src/utils/__snapshots__/**",
  ],
  options: { typeAware: true },
  rules: {
    // Prefer hoisted function declarations over function expressions.
    "func-style": "off",
  },
});
