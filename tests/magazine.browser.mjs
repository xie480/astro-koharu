import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const origin = process.env.MAGAZINE_URL;
const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/** 仅对显式指定的本地预览构建运行，默认站点没有两个实验入口。 */
test('杂志封面从绘画过渡到可交互的独立纸层', { skip: !origin }, async (t) => {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const viewport of viewports) {
      for (const edition of ['04', '06']) {
        await t.test(edition + ' @ ' + viewport.width, async () => {
          const page = await browser.newPage({ viewport, isMobile: viewport.width === 390, reducedMotion: 'no-preference' });
          try {
            await page.goto(new URL('/magazine/' + edition + '/', origin).href, { waitUntil: 'domcontentloaded' });
            await page.waitForSelector('#yilena-intro.painted');
            assert.equal(await page.locator('#yilena-intro').evaluate((el) => getComputedStyle(el).animationName), 'handoff');
            await page.waitForSelector('#yilena-intro', { state: 'detached' });
            assert.equal(await page.locator('.face').evaluate((el) => getComputedStyle(el).opacity), '1');
            assert.match(await page.locator('.sheets').evaluate((el) => getComputedStyle(el, '::after').clipPath), /^polygon/);
            assert.equal(await page.locator('.silk path').evaluate((el) => getComputedStyle(el).fill), 'none');
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/posts/');
            await page.getByRole('button', { name: '搜索' }).press('Enter');
            await page.locator('.pf-searchbox-input').fill('双机场');
            await page.locator('[role=dialog] a[href*="dual-airport-routing"]').first().waitFor();
            await page.keyboard.press('Escape');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.reload();
            assert.equal(await page.locator('#yilena-intro[open]').count(), 0);
            assert.deepEqual(await page.locator('nav a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))), [
              '/posts/',
              '/archives/',
              '/about/',
            ]);
          } finally {
            await page.close();
          }
        });
      }
    }
  } finally {
    await browser.close();
  }
});
