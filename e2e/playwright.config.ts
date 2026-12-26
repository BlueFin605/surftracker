import { defineConfig, devices } from '@playwright/test';
import { ports } from './scripts/ports.mjs';

// Needs the stack up first: npm run stack:up -w @surftracker/e2e
export default defineConfig({
  testDir: './tests',
  forbidOnly: true,
  // Every test signs in as the one local user and clears that user's data first, so they run one at a time.
  workers: 1,
  reporter: [['list']],
  use: {
    timezoneId: 'Pacific/Auckland',
    // Not "localhost": the local API answers this origin only.
    baseURL: `http://127.0.0.1:${ports.frontend}`,
    // A service worker would answer requests the tests mean to block. The updates test turns it on.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  // The flows must work on both (NFR2).
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
});
