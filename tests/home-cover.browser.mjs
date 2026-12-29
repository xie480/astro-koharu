import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const origin = process.env.MAGAZINE_URL;

/** 用正常构建的根路由验收，避免误测单独预览页。 */
test('随机封面和博客首页共用主题与历史记录', { skip: !origin }, async (t) => {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const [edition, theme, width] of [
      ['line', 'dark', 1440],
      ['slit', 'light', 1440],
      ['line', 'light', 390],
      ['slit', 'dark', 390],
    ]) {
      await t.test(`${edition} ${theme} ${width}`, async () => {
        const mobile = width === 390;
        const page = await browser.newPage({
          colorScheme: theme === 'dark' ? 'light' : 'dark',
          viewport: { width, height: mobile ? 844 : 900 },
          isMobile: mobile,
          hasTouch: mobile,
        });
        try {
          // 只控制启动脚本的抽签输入，博客其余随机效果沿用正常实现。
          await page.addInitScript(
            ({ edition, theme }) => {
              localStorage.theme = theme;
              const random = Math.random;
              Math.random = () =>
                document.currentScript?.textContent.includes('function prepareCover')
                  ? edition === 'line'
                    ? 0.49
                    : 0.5
                  : random();
            },
            { edition, theme },
          );
          await page.goto(origin, { waitUntil: 'domcontentloaded' });
          const html = page.locator('html');
          assert.equal(await html.getAttribute('data-edition'), edition);
          assert.equal(await html.getAttribute('data-theme'), theme);
          await page.waitForSelector('#yilena-intro.drawing');
          assert.equal((await html.getAttribute('data-moon-art')) !== null, theme === 'dark');
          const asset = (theme === 'dark' ? 'moon-' : '') + (mobile ? 'portrait' : 'landscape');
          const overlay = page.locator('#yilena-intro');
          assert.equal(await overlay.locator('canvas').count(), 0);
          if (mobile) {
            assert.deepEqual(
              await overlay.locator('img').evaluateAll((layers) => layers.map((img) => new URL(img.src).pathname)),
              [`/intro/${asset}.svg`, `/intro/${asset}.webp`],
            );
          } else {
            const film = await overlay.locator('video').evaluate((video) => ({
              path: new URL(video.currentSrc).pathname,
              duration: video.duration,
            }));
            assert.equal(film.path, `/intro/${asset}.webm`);
            assert.ok(film.duration > 2.2 && film.duration < 2.5);
          }
          if (theme === 'dark') {
            assert.equal(await overlay.evaluate((dialog) => getComputedStyle(dialog).backgroundColor), 'rgb(23, 22, 40)');
          }
          await page.waitForSelector('#yilena-intro', { state: 'detached' });
          const shell = page.locator('[data-app-shell]');
          assert.equal(await shell.evaluate((el) => el.inert), true);
          assert.equal(await page.locator('.folio .enter').count(), 1);
          const count = await page.evaluate(() => history.length);
          const enter = page.getByRole('link', { name: '进入博客' });
          if (mobile) await enter.tap();
          else await enter.press('Enter');
          await page.waitForSelector('[data-magazine]', { state: 'detached' });
          assert.equal(await page.evaluate(() => history.length), count);
          assert.equal(await shell.evaluate((el) => el.inert), false);
          assert.equal(await html.getAttribute('data-theme'), theme);
          assert.equal(await page.locator('html[data-edition],html[data-moon-art]').count(), 0);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
            true,
          );
          await page.reload({ waitUntil: 'domcontentloaded' });
          assert.equal(await page.locator('.folio,dialog[open]').count(), 0);
        } finally {
          await page.close();
        }
      });
    }
    await t.test('自动跟随系统、减少动效与直达文章', async () => {
      const page = await browser.newPage({ colorScheme: 'dark', reducedMotion: 'reduce' });
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.face[src*="night"]');
        assert.equal(await page.locator('#yilena-intro[open]').count(), 0);
        const edition = await page.locator('html').getAttribute('data-edition');
        await page.emulateMedia({ colorScheme: 'light' });
        await page.waitForSelector('.face[src*="portrait"]');
        assert.equal(await page.locator('html').getAttribute('data-edition'), edition);
        await page.locator('.enter').click();
        await page.waitForSelector('[data-magazine]', { state: 'detached' });
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
        const search = page.getByRole('button', { name: '搜索', exact: true }).first();
        await search.click();
        await page.locator('.pf-searchbox-input').fill('Skydive');
        await page.locator('[role=dialog] a[href*="skydive-freefall"]').first().waitFor();
        await page.keyboard.press('Escape');
        // The draft is preserved in source but must not appear in production routes or the Pagefind index.
        for (const path of ['/post/dual-airport-routing/', '/post/dual-airport-routing.md', '/magazine/04/', '/magazine/06/']) {
          const response = await page.request.get(new URL(path, origin).href);
          assert.equal(response.status(), 404, path);
        }
        const draftResults = await page.evaluate(async () => {
          const index = await import('/pagefind/pagefind.js');
          await index.init();
          const search = await index.search('双机场');
          return Promise.all(search.results.map(async (entry) => (await entry.data()).url));
        });
        assert.equal(
          draftResults.some((url) => url.includes('dual-airport-routing')),
          false,
        );
        await page.goto(new URL('/post/skydive-freefall/', origin).href, { waitUntil: 'domcontentloaded' });
        assert.equal(await page.locator('.folio,#yilena-intro[open]').count(), 0);
        await page.goBack({ waitUntil: 'domcontentloaded' });
        assert.equal(await page.locator('.folio,#yilena-intro[open]').count(), 0);
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
});
