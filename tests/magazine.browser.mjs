import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const origin = process.env.MAGAZINE_URL;
const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/** 预览必须使用明确指定的本地构建，避免把浏览器测试发往正式博客。 */
test('杂志封面与真实首页', { skip: !origin }, async (t) => {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const viewport of viewports) {
      for (const edition of ['04', '06']) {
        await t.test(`${edition} @ ${viewport.width}`, async () => {
          const mobile = viewport.width === 390;
          const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, colorScheme: 'light' });
          page.setDefaultTimeout(10000);
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          try {
            const path = `/magazine/${edition}/`;
            await page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded' });
            await page.waitForSelector('#yilena-intro.painted');
            assert.equal(await page.locator('#yilena-intro').evaluate((el) => getComputedStyle(el).animationName), 'handoff');
            await page.waitForSelector('#yilena-intro', { state: 'detached' });
            assert.equal(await page.locator('.face').evaluate((el) => getComputedStyle(el).opacity), '1');
            assert.match(await page.locator('.sheets').evaluate((el) => getComputedStyle(el, '::after').clipPath), /^polygon/);
            assert.equal(await page.locator('.silk path').evaluate((el) => getComputedStyle(el).fill), 'none');
            assert.equal(await page.locator('.folio a,.folio button').count(), 1);
            assert.equal(await page.locator('.mast h1').innerText(), '夢の終着駅');
            assert.equal(await page.locator('.mast p').innerText(), 'Memory');
            await page.emulateMedia({ colorScheme: 'dark' });
            await page.waitForFunction(() => document.querySelector('.face')?.getAttribute('src')?.includes('night'));
            const entrance = page.getByRole('link', { name: '进入博客' });
            assert.ok((await entrance.boundingBox()).height >= 44);
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/');
            await page.keyboard.press('Enter');
            if (edition === '06') {
              // 即使首页尚未交换，点击也必须触发合纸。
              await page.waitForFunction(() => document.querySelector('.folio')?.dataset.cross === 'closing');
              assert.equal(new URL(page.url()).pathname, path);
            }
            await page.waitForSelector(edition === '04' ? '.opening .upper-half' : '.opening [data-cross=covered]');
            if (edition === '06') {
              assert.equal(await page.locator('.folio').count(), 1);
              assert.equal(await page.locator('.face').evaluate((el) => getComputedStyle(el).visibility), 'hidden');
              assert.equal(await page.locator('.opening .folio').evaluate((el) => getComputedStyle(el).transform), 'none');
            }
            await page.waitForSelector('[data-magazine]', { state: 'detached' });
            assert.equal(new URL(page.url()).pathname, '/');
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
            // 系统滚动条会占用可见宽度，检查横向溢出时必须读取同一帧。
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
            assert.equal(await page.locator('[data-app-shell][inert]').count(), 0);
            if (mobile) {
              await page.locator('#mobile-menu-container button').click();
              await page.getByText('时间线', { exact: true }).filter({ visible: true }).first().waitFor();
              await page.keyboard.press('Escape');
            } else {
              const nav = page.locator('nav').filter({ hasText: '我的项目' }).first();
              for (const label of ['首页', '文章', '时间线', '我的项目', '私藏推荐', '关于'])
                assert.ok((await nav.innerText()).includes(label));
              await nav.getByText('文章', { exact: true }).first().hover();
              await page.getByText('归档', { exact: true }).filter({ visible: true }).first().waitFor();
              await page.mouse.move(0, 450);
            }
            await page.getByRole('button', { name: '搜索', exact: true }).first().click();
            await page.locator('.pf-searchbox-input').fill('双机场');
            await page.locator('[role=dialog] a[href*="dual-airport-routing"]').first().waitFor();
            await page.keyboard.press('Escape');
            await page.goBack({ waitUntil: 'commit' });
            await page.waitForSelector('.folio .enter');
            assert.equal(await page.locator('#yilena-intro[open]').count(), 0);
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.reload();
            assert.equal(await page.locator('#yilena-intro[open]').count(), 0);
            await page.locator('.enter').click();
            await page.waitForSelector('[data-app-shell]:not([inert])');
            assert.deepEqual(errors, []);
          } finally {
            await page.close();
          }
        });
      }
    }
    await t.test('慢速夜景仍先完成勾线，再上色并完整交接', async () => {
      const page = await browser.newPage({ colorScheme: 'dark' });
      try {
        // 让下载与播放总时长跨过原来的八秒加载上限。
        await page.route(/moon-landscape.*webp/, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1250));
          await route.continue();
        });
        await page.goto(new URL('/magazine/06/', origin).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('dialog canvas')?.isConnected);
        const start = await page.evaluate(() => performance.now());
        await page.waitForFunction(() => document.querySelector('dialog canvas')?.dataset.phase === 'ink');
        const ink = await page.evaluate(() => performance.now());
        await page.waitForFunction(() => document.querySelector('dialog canvas')?.dataset.phase === 'wash');
        assert.ok(ink - start > 2700);
        assert.ok((await page.evaluate(() => performance.now())) - ink > 300);
        await page.waitForSelector('dialog.painted');
        const handoff = await page.evaluate(() => performance.now());
        await page.waitForSelector('#yilena-intro', { state: 'detached' });
        assert.ok((await page.evaluate(() => performance.now())) - handoff > 1400);
      } finally {
        await page.close();
      }
    });

    await t.test('桌面夜景后段仍在铺色，交接前完整呈现彩稿', async () => {
      const page = await browser.newPage({ viewport: viewports[0], colorScheme: 'dark' });
      try {
        await page.goto(new URL('/magazine/04/', origin).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('dialog canvas')?.dataset.phase === 'wash');
        const result = await page.evaluate(async () => {
          const canvas = document.querySelector('dialog canvas');
          const sample = document.createElement('canvas');
          sample.width = 128;
          sample.height = 72;
          const ctx = sample.getContext('2d', { willReadFrequently: true });
          /** 读取缩小后的透明度，避免直接回读主画布导致后续绘制切换到软件路径。 */
          function coverage() {
            ctx.globalCompositeOperation = 'copy';
            ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
            const bytes = ctx.getImageData(0, 0, sample.width, sample.height).data;
            let alpha = 0;
            for (let i = 3; i < bytes.length; i += 4) alpha += bytes[i];
            return alpha / (sample.width * sample.height * 255);
          }
          const finished = new Promise((resolve) => {
            document.addEventListener('moon-painted', () => resolve(coverage()), { capture: true, once: true });
          });
          await new Promise((resolve) => setTimeout(resolve, 1500));
          return [coverage(), await finished];
        });
        assert.ok(result[0] > 0.6 && result[0] < 0.98);
        assert.equal(result[1], 1);
      } finally {
        await page.close();
      }
    });

    await t.test('首页预取失败后重试，双击只产生一次历史记录', async () => {
      const page = await browser.newPage({ reducedMotion: 'reduce', colorScheme: 'light' });
      page.setDefaultTimeout(10000);
      try {
        const home = new URL('/', origin).href;
        let requests = 0;
        await page.route(home, async (route) => {
          requests++;
          if (requests === 1) await route.abort();
          else await route.continue();
        });
        await page.goto(new URL('/magazine/04/', origin).href);
        const enter = page.locator('.enter');
        await enter.click();
        await page.getByText('首页加载失败，请再次点击').waitFor();
        const initial = await page.evaluate(() => history.length);
        await enter.evaluate((el) => {
          if (!(el instanceof HTMLAnchorElement)) throw new Error('入口必须保留可独立导航的链接');
          el.click();
          el.click();
        });
        await page.waitForSelector('[data-app-shell]:not([inert])');
        assert.equal(requests, 2);
        assert.equal(await page.evaluate(() => history.length), initial + 1);
        await page.goBack({ waitUntil: 'commit' });
        await page.waitForSelector('.folio .enter');
        assert.equal(await page.locator('dialog[open]').count(), 0);
      } finally {
        await page.close();
      }
    });
    await t.test('人物和开场资源不可用时仍可进入，直接访问内容页不重播', async () => {
      const page = await browser.newPage({ colorScheme: 'dark' });
      page.setDefaultTimeout(12000);
      try {
        await page.route(/\/(?:intro\/|_astro\/(?:night\.|moon-))/, (route) => route.abort());
        await page.goto(new URL('/magazine/06/', origin).href, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.enter');
        await page.locator('.enter').click();
        await page.waitForSelector('[data-app-shell]:not([inert])');
        for (const path of [
          '/timeline/',
          '/projects/',
          '/recommendations/',
          '/about/',
          '/archives/',
          '/post/dual-airport-routing/',
        ]) {
          const response = await page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded' });
          assert.equal(response.status(), 200);
          assert.equal(await page.locator('#yilena-intro[open],.folio').count(), 0);
        }
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
});
