// Playwright E2E 및 레이아웃 테스트 기본 설정
'use strict';
const os = require('os');
const { defineConfig } = require('@playwright/test');

function resolveWorkers() {
  if (process.env.CI) return 1;
  const override = Number(process.env.PW_WORKERS);
  if (Number.isInteger(override) && override > 0) return override;
  if (process.platform === 'darwin') {
    return Math.min(16, Math.max(12, os.cpus().length));
  }
  if (process.platform === 'win32') return 8;
  return 4;
}

module.exports = defineConfig({
  testDir: './test/e2e',
  outputDir: './test-results/playwright',
  timeout: 30000,
  retries: 0,
  workers: resolveWorkers(),
  use: {
    baseURL: 'http://localhost:3000',
    headless: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
  webServer: {
    // 정적 화면만 필요하다. API는 mock-app이 가짜로 응답한다. DRY_RUN=1이라 키는 입력되지 않는다.
    command: 'node app/server.js',
    env: { PORT: '3000', DRY_RUN: '1' },
    url: 'http://localhost:3000/api/v1/status',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
