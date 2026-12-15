import { expect, test } from '@playwright/test';

const intro = '#yilena-intro';

test('首次访问只绘制当前方向的插画，退出后刷新不重播', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const requests: string[] = [];
  // 只计入插画资源，避免把页面上的其他图片当作重播。
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/intro\/(portrait|landscape)\./.test(path)) requests.push(path);
  });
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/);
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 246, 234)');
  // 从画框的淡出动画读取完整时长，排除网络加载和浏览器启动耗时。
  const endTime = await overlay.evaluate((element) => element.getAnimations()[0].effect?.getComputedTiming().endTime);
  expect(endTime).toBe(3000);
  await expect(page.locator('main')).toBeAttached();
  // 字标左右边界来自两张原图，防止超宽画框从左边缘开始布局而截断末尾。
  const frame = await overlay.locator('span').boundingBox();
  const viewport = page.viewportSize();
  if (!frame || !viewport) throw new Error('无法读取启动画框或视口尺寸');
  const [left, right] = isMobile ? [154 / 941, 808 / 941] : [82 / 1672, 827 / 1672];
  const paper = await overlay.boundingBox();
  expect(paper).toEqual({ x: 0, y: 0, ...viewport });
  expect(frame.x + frame.width * left).toBeGreaterThan(0);
  expect(frame.x + frame.width * right).toBeLessThan(viewport.width);
  // 彩稿停留时，根背景仍须覆盖滚动条预留区，直到画框开始淡出。
  await page.waitForFunction(() => document.querySelector('#yilena-intro.painted') !== null);
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 246, 234)');
  await expect(overlay).toHaveCount(0);
  await expect(page.locator('html[data-yilena-intro]')).toHaveCount(0);
  const expected = isMobile ? ['/intro/portrait.svg', '/intro/portrait.webp'] : ['/intro/landscape.webm'];
  expect(requests.sort()).toEqual(expected);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(overlay).toBeHidden();
  expect(requests.sort()).toEqual(expected);
});

test('触屏点击或 Esc 可立即结束动画', async ({ page, isMobile }) => {
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toBeVisible();
  if (isMobile) await page.touchscreen.tap(160, 240);
  else await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0, { timeout: 800 });
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('html[data-yilena-intro]')).toHaveCount(0);
});

test('减少动态效果时不请求启动插画', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(intro)).toBeHidden();
  await expect(page.locator(`${intro} [src]`)).toHaveCount(0);
  await expect(page.locator('main')).toBeVisible();
});

test('线稿或预渲染动画加载失败时立即移除遮罩', async ({ page }) => {
  await page.route('**/intro/*.{svg,webm}', (route) => route.abort());
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator(intro)).toHaveCount(0);
  await expect(page.locator('html[data-yilena-intro]')).toHaveCount(0);
});

test('冷缓存首帧超过 650ms 仍可播放，横屏视频停滞时改用线稿', async ({ page, isMobile }) => {
  // 模拟静态站首次回源，竖屏线稿晚到，横屏视频一直没有首帧。
  await page.route('**/intro/*.{webm,svg}', async (route) => {
    if (route.request().url().endsWith('.webm')) return;
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/);
  await expect(overlay.locator('img').first()).toHaveAttribute(
    'src',
    isMobile ? '/intro/portrait.svg' : '/intro/landscape.svg',
  );
  await expect(overlay.locator('video')).toHaveCount(0);
  await expect(overlay).toHaveClass(/painted/);
  await expect(overlay).toHaveCount(0);
});

test('素材超时后释放页面，刷新可重新尝试', async ({ page }) => {
  // 故意挂起两种启动素材，确保退出计时不依赖网络事件。
  await page.route('**/intro/*.{webm,svg}', () => undefined);
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCount(0, { timeout: 4500 });
  await expect(page.locator('main')).toBeVisible();
  await page.unrouteAll();
  await page.reload({ waitUntil: 'commit' });
  await expect(overlay).toHaveClass(/drawing/);
});

test('横屏备用插画失败不打断迟到的视频', async ({ page, isMobile }) => {
  test.skip(isMobile, '竖屏不加载 WebM');
  // 视频晚于备用请求返回，模拟 CDN 只缓存了部分格式。
  await page.route('**/intro/landscape.webm', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await route.continue();
  });
  await page.route('**/intro/landscape.svg', (route) => route.abort());
  const fallback = page.waitForRequest('**/intro/landscape.svg');
  await page.goto('/', { waitUntil: 'commit' });
  await fallback;
  const overlay = page.locator(intro);
  await expect(overlay.locator('video')).toBeVisible();
  await expect(overlay).toHaveClass(/drawing/);
  await expect(overlay.locator('img')).toHaveCount(0);
  await expect(overlay).toHaveClass(/painted/);
});
