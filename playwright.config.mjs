import { defineConfig } from '@playwright/test';

// A 层未测按钮的真浏览器回归套件。
// 页面是单文件 index.html，用 file:// 直接打开；后端用 page.route 拦截，不依赖真实 Worker。
export default defineConfig({
  testDir: './e2e',
  timeout: 45000,
  expect: { timeout: 8000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    headless: true,
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // r133 视频导出 full loop 需要假摄像头/假麦克风；只对 chromium 加启动参数，
    // 其余 A 层用例不受影响（没有 getUserMedia 调用时参数无副作用）。
    { name: 'chromium', use: { launchOptions: { args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ] } } },
    // WebKit 用 npx playwright install webkit 安装后可用：
    // 逐项差异用 npm run test:e2e:all 观察，主门禁默认跑 chromium。
    { name: 'webkit' },
  ],
});
