import { defineConfig } from '@playwright/test';

export default defineConfig<{ audio: 'default' | 'message' }>({
  testDir: 'tests/e2e',
  // One worker: the playtest measures real frame times and must not share the CPU with other specs.
  workers: 1,
  // Kept apart from test-results/recordings/ (the playtest's baseline traces), which Playwright would otherwise clear each run.
  outputDir: 'test-results/artifacts',
  // Serve the production build: it is what ships, and the audio worklet is bundled differently from dev.
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    { name: 'shell', testIgnore: /audio-message/ },
    // The 3-game playtest again on the shipping audio path, also asserting no underruns after warm-up.
    { name: 'playtest-message', testMatch: /playtest/, use: { audio: 'message' } },
    // The shipping path: GitHub Pages cannot send COOP/COEP, so phones use the postMessage audio path.
    { name: 'audio-message', testMatch: /audio-message/, use: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true } },
  ],
  use: {
    baseURL: 'http://localhost:4173',
    // Local runs use Edge (no Chrome on this PC); CI uses Playwright's Chromium.
    ...(process.env.CI ? {} : { launchOptions: { executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' } }),
  },
});
