import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:5174' },
  webServer: {
    command: 'npx vite --port 5174 --strictPort --bypass-lock',
    url: 'http://localhost:5174',
    reuseExistingServer: false,
  },
});
