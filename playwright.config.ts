import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  // Local runs use Edge (no Chrome on this PC); CI uses Playwright's Chromium.
  use: process.env.CI
    ? {}
    : { launchOptions: { executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' } },
});
