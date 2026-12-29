import { expect, type Page, test } from '@playwright/test';

const intro = '#yilena-intro';

/** 记录当前页面及刷新后的启动素材请求，排除纸张纹理和正文图片。 */
function trackArtwork(page: Page) {
  const requests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/intro\/(portrait|landscape)\./.test(path)) requests.push(path);
  });
  return requests;
}

/** 保留首访请求的快照，校验刷新既不展示遮罩也不追加下载。 */
async function expectNoReplay(page: Page, requests: string[]) {
  const firstVisit = [...requests];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator(intro)).toBeHidden();
  expect(requests).toEqual(firstVisit);
}

test('首次访问只绘制当前方向的插画，退出后刷新不重播', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const requests = trackArtwork(page);
  // 横屏固定住备用计时器，让真实视频先就绪，不依赖测试机器的下载速度。
  if (!isMobile) {
    const start = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
  }
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/);
  if (!isMobile) await page.clock.resume();
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 243, 231)');
  const started = await page.evaluate(() => performance.now());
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
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 243, 231)');
  await expect(overlay).toHaveCount(0);
  await expect(page.locator('html[data-yilena-intro]')).toHaveCount(0);
  expect((await page.evaluate(() => performance.now())) - started).toBeGreaterThan(2500);
  const expected = isMobile ? ['/intro/portrait.svg', '/intro/portrait.webp'] : ['/intro/landscape.webm'];
  expect([...requests].sort()).toEqual(expected);
  await expectNoReplay(page, requests);
});

test('触屏点击、Esc 和键盘导航不能提前进入正文', async ({ page, isMobile }) => {
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toBeVisible();
  if (isMobile) await page.touchscreen.tap(160, 240);
  else await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(overlay).toHaveClass(/drawing/);
  expect(await overlay.evaluate((node) => node.matches(':modal'))).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem('yilena-intro-seen'))).toBeNull();
  await expect(overlay).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('yilena-intro-seen'))).toBe('1');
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
  const requests = trackArtwork(page);
  // 模拟静态站首次回源，竖屏线稿晚到，横屏视频一直没有首帧。
  await page.route('**/intro/*.{webm,svg}', async (route) => {
    if (route.request().url().endsWith('.webm')) return;
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/);
  // SVG 重新起笔后 currentSrc 是绝对地址，按浏览器实际解析出的完整 URL 验证。
  const sketchUrl = new URL(isMobile ? '/intro/portrait.svg' : '/intro/landscape.svg', page.url());
  await expect(overlay.locator('img').first()).toHaveJSProperty('src', sketchUrl.href);
  await expect(overlay.locator('video')).toHaveCount(0);
  await expect(overlay).toHaveClass(/painted/);
  await expect(overlay).toHaveCount(0);
  const files = isMobile ? ['portrait.svg', 'portrait.webp'] : ['landscape.svg', 'landscape.webm', 'landscape.webp'];
  expect([...requests].sort()).toEqual(files.map((file) => `/intro/${file}`));
  await expectNoReplay(page, requests);
});

test('素材超时后释放页面，刷新可重新尝试', async ({ page }) => {
  // 故意挂起两种启动素材，确保退出计时不依赖网络事件。
  await page.route('**/intro/*.{webm,svg}', () => undefined);
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCount(0, { timeout: 9500 });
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

test('备用线稿先到而彩稿失败时继续等待视频', async ({ page, isMobile }) => {
  test.skip(isMobile, '竖屏不加载 WebM');
  const requests = trackArtwork(page);
  // 等线稿 load 后再让彩稿失败。视频等浏览器确认失败后才返回，避免依赖机器速度。
  const colorFailed = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/intro/landscape.webp'));
  await page.route('**/intro/landscape.webm', async (route) => {
    await colorFailed;
    await route.continue();
  });
  await page.route('**/intro/landscape.webp', async (route) => {
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#yilena-intro img')?.naturalWidth);
    await route.abort();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/);
  await expect(overlay.locator('video')).toHaveCount(1);
  await expect(overlay).toHaveClass(/painted/);
  await expect(overlay).toHaveCount(0);
  expect([...requests].sort()).toEqual(['/intro/landscape.svg', '/intro/landscape.webm', '/intro/landscape.webp']);
  await expectNoReplay(page, requests);
});

test('会话存储可读但配额已满时首访和刷新都不播放', async ({ page }) => {
  const requests = trackArtwork(page);
  // 只阻止会话写入，保留主题、动效偏好和其余本地存储行为。
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function rejectSessionWrite(key, value) {
      if (this === sessionStorage) throw new DOMException('Full', 'QuotaExceededError');
      write.call(this, key, value);
    };
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator(intro)).toBeHidden();
  expect(requests).toEqual([]);
  await expectNoReplay(page, requests);
});

for (const action of ['减少动效', '超时']) {
  test(`备用图片加载中${action}会取消两张图片的下载`, async ({ page, isMobile }) => {
    test.skip(isMobile, '仅横屏存在并行请求');
    const cancelled: string[] = [];
    page.on('requestfailed', (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/intro\/landscape\.(svg|webp)$/.test(path)) cancelled.push(path);
    });
    // 保留原节点引用，以便遮罩移除后仍能检查请求地址是否已经释放。
    await page.route('**/intro/landscape.*', () => undefined);
    const pending = Promise.all(['svg', 'webp'].map((ext) => page.waitForRequest(`**/intro/landscape.${ext}`)));
    await page.goto('/', { waitUntil: 'commit' });
    await pending;
    const images = await page.locator(`${intro} img`).elementHandles();
    expect(images).toHaveLength(2);
    if (action === '减少动效') await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator(intro)).toHaveCount(0, { timeout: 9500 });
    for (const image of images) expect(await image.getAttribute('src')).toBeNull();
    await expect.poll(() => [...cancelled].sort()).toEqual(['/intro/landscape.svg', '/intro/landscape.webp']);
  });
}

test('首帧超过旧时限仍完整播放', async ({ page }) => {
  await page.route('**/intro/*.{webm,svg}', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3800));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const overlay = page.locator(intro);
  await expect(overlay).toHaveClass(/drawing/, { timeout: 8200 });
  await page.waitForFunction(() => document.querySelector('#yilena-intro.painted') !== null);
  await expect(overlay).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('yilena-intro-seen'))).toBe('1');
});
