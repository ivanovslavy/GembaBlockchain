import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".", timeout: 240_000, workers: 1, reporter: "list",
  use: { baseURL: "http://127.0.0.1:4180", headless: true },
});
