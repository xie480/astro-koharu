import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from '@playwright/test';

const origin = process.env.PROJECT_CATALOG_TEST_URL;

/** 打开本机项目页并等待增强脚本完成初始化。 */
async function openProjectCatalog(page) {
  await page.goto(new URL('/projects', origin).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('[data-project-catalog]')?.dataset.enhanced === 'true');
}

test('项目生长树桌面、移动端及无脚本浏览器回归', { skip: !origin }, async (t) => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', '浏览器回归只允许访问本机开发服务');
  const browser = await chromium.launch({ channel: 'chrome' });

  try {
    await t.test('桌面筛选、选中、缩放、拖动、主题与 reduced motion', async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      try {
        await openProjectCatalog(page);
        assert.equal(await page.locator('[data-project-entry]').count(), 37);
        assert.equal(await page.locator('[data-project-tree-node]').count(), 37);
        assert.equal(await page.locator('[data-project-view-switcher]').isHidden(), true);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

        const treePanel = await page.locator('[data-project-tree-panel]').boundingBox();
        const overviewPanel = await page.locator('[data-project-overview]').boundingBox();
        assert.ok(treePanel && overviewPanel && treePanel.x + treePanel.width <= overviewPanel.x);

        await page.locator('[data-project-category]').selectOption('skills');
        await page.locator('[data-project-status]').selectOption('completed');
        assert.equal(new URL(page.url()).searchParams.get('category'), 'skills');
        assert.equal(new URL(page.url()).searchParams.get('status'), 'completed');
        assert.equal(await page.locator('[data-project-entry]:visible').count(), 20);
        assert.equal(await page.locator('[data-project-tree-node]:not([hidden])').count(), 20);
        assert.equal(await page.locator('[data-project-entry][data-status="completed"]').count(), 37);
        assert.equal(await page.locator('[data-project-status] option[value="unknown"]').count(), 0);
        assert.equal(await page.locator('[data-project-unknown-marker]').count(), 0);
        await page.locator('[data-project-query]').fill('zzx-no-hit');
        assert.equal(await page.locator('[data-project-entry]:visible').count(), 0);
        assert.equal(await page.locator('[data-project-category-group]:visible').count(), 0);
        await page.getByText('没有符合条件的项目。', { exact: true }).first().waitFor();

        await page.locator('[data-project-category]').selectOption('');
        await page.locator('[data-project-status]').selectOption('');
        await page.locator('[data-project-query]').fill('');

        const viewport = page.locator('[data-project-tree-viewport]');
        const defaultZoom = await page.locator('[data-project-zoom-level]').innerText();
        const initialFit = await viewport.evaluate((element) => {
          const svg = element.querySelector('svg');
          return `${Math.round(Math.min(1, Math.max(0.34, element.clientWidth / svg.viewBox.baseVal.width)) * 100)}%`;
        });
        assert.equal(defaultZoom, initialFit, '桌面首次显示必须等价于适配按钮');
        assert.notEqual(defaultZoom, '100%');
        await viewport.scrollIntoViewIfNeeded();
        const viewportBox = await viewport.boundingBox();
        assert.ok(viewportBox);
        const beforePan = await viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]);
        await page.mouse.move(viewportBox.x + 220, viewportBox.y + 180);
        await page.mouse.down();
        await page.mouse.move(viewportBox.x + 160, viewportBox.y + 135, { steps: 5 });
        await page.mouse.up();
        const afterPan = await viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]);
        assert.notDeepEqual(afterPan, beforePan, '拖动画布应改变内部滚动位置');

        await page.locator('[data-project-zoom="in"]').click();
        assert.equal(
          await page.locator('[data-project-zoom-level]').innerText(),
          `${Math.min(160, Number.parseInt(defaultZoom, 10) + 15)}%`,
        );
        await page.locator('[data-project-zoom="fit"]').click();
        assert.equal(await page.locator('[data-project-zoom-level]').innerText(), defaultZoom);
        await page.locator('[data-project-zoom="reset"]').click();
        assert.equal(await page.locator('[data-project-zoom-level]').innerText(), '100%');

        await page.locator('[data-project-overview-link][data-project-id="storage-guardian"]').click();
        await page.waitForFunction(() => document.querySelector('[data-project-tree-viewport]').scrollTop > 0);
        assert.equal(
          await page.locator('[data-project-tree-link][data-project-id="storage-guardian"]').getAttribute('aria-current'),
          'true',
        );

        await page.locator('[data-project-overview-link][data-project-id="hue-loom"]').click();
        await page.locator('[data-project-selection-content]').getByText('HueLoom', { exact: true }).waitFor();
        assert.equal(
          await page.locator('[data-project-tree-link][data-project-id="hue-loom"]').getAttribute('aria-current'),
          'true',
        );
        assert.equal(await page.locator('.project-selected-content a[href="https://github.com/xie480/HueLoom"]').count(), 1);

        // Real pointer clicks must not be swallowed by drag capture.
        const differentNode = page.locator('[data-project-tree-link][data-project-id="creator-pulse"]');
        await page.locator('[data-project-overview]').evaluate((element) => {
          element.scrollTop = 0;
        });
        await differentNode.locator('circle').click();
        await page.waitForFunction(() => {
          const selected = document.querySelector('[data-project-entry][data-project-id="creator-pulse"]');
          const panel = document.querySelector('[data-project-overview]');
          const row = selected.getBoundingClientRect();
          const bounds = panel.getBoundingClientRect();
          return selected.hasAttribute('data-selected') && row.top >= bounds.top && row.bottom <= bounds.bottom;
        });
        assert.equal(await differentNode.getAttribute('aria-current'), 'true');
        await page.locator('[data-project-selection-content]').getByText('CreatorPulse', { exact: true }).waitFor();

        // The last lane's title must remain within the SVG scrollable bounds.
        assert.equal(
          await page.locator('[data-project-tree-svg]').evaluate((svg) =>
            Array.from(svg.querySelectorAll('.project-tree-node-title,.project-tree-node-date')).every((label) => {
              const bounds = label.getBBox();
              return bounds.x >= 0 && bounds.x + bounds.width <= svg.viewBox.baseVal.width;
            }),
          ),
          true,
        );

        const treeNode = page.locator('[data-project-tree-link][data-project-id="hue-loom"]');
        await treeNode.focus();
        await page.keyboard.press('Enter');
        assert.equal(await treeNode.evaluate((element) => element.matches(':focus-visible')), true);

        // The shared site header hides on downward scrolling; restore its normal top-of-page state.
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.getByRole('button', { name: '切换主题' }).scrollIntoViewIfNeeded();
        const catalogColorBefore = await page
          .locator('[data-project-catalog]')
          .evaluate((element) => getComputedStyle(element).color);
        await page.getByRole('button', { name: '切换主题' }).click();
        const catalogColorAfter = await page
          .locator('[data-project-catalog]')
          .evaluate((element) => getComputedStyle(element).color);
        assert.notEqual(catalogColorAfter, catalogColorBefore);
        await page.getByRole('button', { name: '切换主题' }).click();
        assert.equal(
          await page.locator('[data-project-catalog]').evaluate((element) => getComputedStyle(element).color),
          catalogColorBefore,
        );

        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
        assert.equal(await viewport.evaluate((element) => getComputedStyle(element).scrollBehavior), 'auto');
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });

    await t.test('移动端切换与总览定位', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await context.newPage();

      try {
        await openProjectCatalog(page);
        assert.equal(await page.locator('[data-project-layout]').getAttribute('data-view'), 'overview');
        assert.equal(
          await page.locator('[data-project-tree-panel]').evaluate((element) => getComputedStyle(element).display),
          'none',
        );
        const toolbarOverlapsOverview = await page.evaluate(() => {
          const overview = document.querySelector('[data-project-overview]').getBoundingClientRect();
          return Array.from(document.querySelectorAll('body div')).some((element) => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return (
              style.position === 'fixed' &&
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              Number(style.opacity) > 0 &&
              rect.width > 0 &&
              rect.height > 0 &&
              rect.left < overview.right &&
              rect.right > overview.left &&
              rect.top < overview.bottom &&
              rect.bottom > overview.top
            );
          });
        });
        assert.equal(toolbarOverlapsOverview, false, '共享悬浮工具栏不应盖住项目总览');
        await page.locator('[data-project-view="tree"]').click();
        assert.equal(
          await page.locator('[data-project-overview]').evaluate((element) => getComputedStyle(element).display),
          'none',
        );

        const viewport = page.locator('[data-project-tree-viewport]');
        assert.equal(await page.locator('[data-project-zoom-level]').textContent(), '90%', '手机首次切换树视图自动适配');
        await page.locator('[data-project-zoom="in"]').click();
        assert.equal(await page.locator('[data-project-zoom-level]').textContent(), '105%');
        await page.locator('[data-project-view="overview"]').click();
        await page.locator('[data-project-view="tree"]').click();
        assert.equal(await page.locator('[data-project-zoom-level]').textContent(), '105%', '切换视图不得覆盖手动缩放');
        await page.locator('[data-project-zoom="fit"]').click();
        assert.equal(await page.locator('[data-project-zoom-level]').textContent(), '90%');
        assert.equal(await page.locator('[data-project-tree-navigation-hint]').isVisible(), true);
        assert.equal(
          await viewport.evaluate((element) => element.scrollWidth > element.clientWidth),
          true,
          '手机端适配后保留可读字号，并允许横向探索树枝',
        );
        await viewport.scrollIntoViewIfNeeded();
        const viewportBox = await viewport.boundingBox();
        assert.ok(viewportBox);
        const beforeTouchPan = await viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]);
        const touchSession = await context.newCDPSession(page);
        await touchSession.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: viewportBox.x + 220, y: viewportBox.y + 180 }],
        });
        await touchSession.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: viewportBox.x + 165, y: viewportBox.y + 230 }],
        });
        await touchSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        const afterTouchPan = await viewport.evaluate((element) => [element.scrollLeft, element.scrollTop]);
        assert.notDeepEqual(afterTouchPan, beforeTouchPan, '触摸拖动应改变树画布内部滚动位置');
        await touchSession.detach();

        await page.locator('[data-project-view="overview"]').click();
        await page.locator('[data-project-overview-link][data-project-id="kspark"]').click();
        assert.equal(await page.locator('[data-project-layout]').getAttribute('data-view'), 'tree');
        assert.equal(
          await page.locator('[data-project-tree-node][data-project-id="kspark"]').getAttribute('data-selected'),
          '',
        );
        await page.locator('[data-project-selection-content]').getByText('实习项目', { exact: true }).waitFor();
        assert.equal(await page.locator('.project-selected-content a[href="https://staging-youth.gevoo.cn/"]').count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
        await page.waitForFunction(() => {
          const top = document.querySelector('[data-project-tree-panel]').getBoundingClientRect().top;
          return top >= 0 && top < 200;
        });
        const panel = await page.locator('[data-project-tree-panel]').boundingBox();
        assert.ok(panel && panel.y >= 0 && panel.y < 200, '从目录定位后树画布应进入可视区');

        // Real touch tap on a node selects it, then returning to overview reveals the same row.
        const tapped = page.locator('[data-project-tree-link][data-project-id="creator-pulse"]');
        // Wait for the preceding smooth centering to finish, then bring the target into view.
        // Otherwise a synthetic touch can land on a moving node rather than the intended circle.
        await viewport.evaluate(async (element) => {
          let last = '';
          let stableFrames = 0;
          const deadline = performance.now() + 2500;
          while (stableFrames < 8 && performance.now() < deadline) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const position = `${element.scrollLeft}:${element.scrollTop}:${window.scrollY}`;
            stableFrames = position === last ? stableFrames + 1 : 0;
            last = position;
          }
        });
        await tapped.locator('circle').tap();
        assert.equal(await tapped.getAttribute('aria-current'), 'true');
        await page.locator('[data-project-selection-content]').getByText('CreatorPulse', { exact: true }).waitFor();
        await page.locator('[data-project-view="overview"]').click();
        await page.waitForFunction(() => {
          const selected = document.querySelector('[data-project-entry][data-project-id="creator-pulse"]');
          const bounds = selected.getBoundingClientRect();
          return selected.hasAttribute('data-selected') && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
        });
      } finally {
        await context.close();
      }
    });

    await t.test('无脚本时全部项目描述仍可读', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
      const page = await context.newPage();

      try {
        await page.goto(new URL('/projects', origin).href, { waitUntil: 'domcontentloaded' });
        assert.equal(await page.locator('[data-project-catalog]').getAttribute('data-enhanced'), null);
        assert.equal(await page.locator('[data-project-entry]').count(), 37);
        assert.equal(await page.locator('[data-project-controls]').isHidden(), true);
        assert.equal(await page.locator('[data-project-view-switcher]').isHidden(), true);
        assert.equal(await page.locator('.project-overview-details:visible').count(), 37);
        assert.equal(await page.locator('.project-overview-details a[href="https://staging-youth.gevoo.cn/"]').count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
});
