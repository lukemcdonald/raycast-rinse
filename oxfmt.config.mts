import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    "src/utils/__fixtures__/**",
    "src/utils/__snapshots__/**",
  ],
  // package.json is also the Raycast manifest, so keep its order.
  sortPackageJson: false,
});
