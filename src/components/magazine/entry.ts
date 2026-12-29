import { navigate } from 'astro:transitions/client';
import { paintMoon } from './moon';
import { closeSheets, crossSheets } from './turn';

const HOME = '/';
const ENTRY_TIMEOUT = 8000;
const REVEAL_LIMIT = 2500;

/** 预读本站真实首页。失败保留封面，下一次点击重新请求。 */
async function prepareHome(signal: AbortSignal) {
  const response = await fetch(HOME, { signal: AbortSignal.any([signal, AbortSignal.timeout(ENTRY_TIMEOUT)]) });
  if (!response.ok) throw new Error('首页加载失败');
  const home = new DOMParser().parseFromString(await response.text(), 'text/html');
  if (!home.querySelector('[data-app-shell]')) throw new Error('未收到博客首页');
  for (const node of home.querySelectorAll('noscript')) node.remove();
  // 让首页的样式与首图在用户阅读封面时进入缓存，不提前执行页面脚本。
  for (const asset of home.querySelectorAll<HTMLLinkElement | HTMLImageElement>('link[rel="stylesheet"], #banner-box img')) {
    const preload = document.createElement('link');
    preload.rel = 'preload';
    preload.as = asset instanceof HTMLLinkElement ? 'style' : 'image';
    preload.href = asset instanceof HTMLLinkElement ? asset.href : asset.src;
    document.head.append(preload);
  }
  return home;
}

/** 避开初次挂载首页岛屿的长帧，最多等待一段有限的绘制时间。 */
function waitForPaint() {
  const frameBudget = 40;
  const deadline = performance.now() + 900;
  return new Promise<void>((resolve) => {
    let previous = performance.now();
    let steady = 0;
    /** 以连续绘制间隔判断主线程是否已经空闲。 */
    function sample(now: number) {
      steady = now - previous < frameBudget ? steady + 1 : 0;
      previous = now;
      if (steady >= 4 || now >= deadline) resolve();
      else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
}

/** 首页首图解码后揭纸。超时仍允许阅读，避免图片失败锁住入口。 */
async function revealHome(stage: HTMLElement) {
  const banner = document.querySelector<HTMLImageElement>('#banner-box img');
  const shell = document.querySelector<HTMLElement>('[data-app-shell]');
  if (banner) {
    await Promise.race([banner.decode().catch(() => false), new Promise((resolve) => setTimeout(resolve, REVEAL_LIMIT))]);
  }
  if (!stage.isConnected) return;
  if (!document.documentElement.classList.contains('motion-off') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await waitForPaint();
    const cover = stage.querySelector<HTMLElement>('.folio');
    if (!cover || !stage.isConnected) return;
    stage.classList.add('opening');
    if (document.documentElement.dataset.edition === 'slit') {
      await crossSheets(cover);
    } else {
      // 仅一线沿斜口分层。纸隙的人像永远保留在同一张纸上。
      const upper = cover.cloneNode(true) as HTMLElement;
      upper.setAttribute('aria-hidden', 'true');
      upper.classList.add('upper-half');
      cover.before(upper);
      await Promise.allSettled([upper, cover].flatMap((node) => node.getAnimations().map((animation) => animation.finished)));
    }
  }
  if (!stage.isConnected) return;
  stage.remove();
  const root = document.documentElement;
  delete root.dataset.edition;
  root.classList.remove('portrait-ready', 'cover-motion');
  if (shell) {
    shell.inert = false;
    shell.tabIndex = -1;
    shell.focus({ preventScroll: true });
  }
}

/** 绑定一次封面生命周期。Astro 返回时重新读取实际主题，不重播开场。 */
function mountCover() {
  const stage = document.querySelector<HTMLElement>('[data-magazine]');
  if (!stage || stage.dataset.bound) return;
  stage.dataset.bound = 'true';
  const controller = new AbortController();
  const { signal } = controller;
  const link = stage.querySelector<HTMLAnchorElement>('.enter');
  const status = stage.querySelector<HTMLElement>('output');
  const root = document.documentElement;
  const face = stage.querySelector<HTMLImageElement>('.face');
  const silk = stage.querySelector('.silk');
  if (!link || !status || !face || !silk) return;
  const curtain = document.querySelector<HTMLDialogElement>('#yilena-intro[open]');
  if (curtain && root.dataset.moonArt) void paintMoon(curtain, root.dataset.moonArt);
  if (curtain) curtain.append(silk.cloneNode(true));

  /** 只装载当前主题的特写。旧请求被系统换色打断时忽略过时结果。 */
  const illuminate = async () => {
    const url = root.classList.contains('dark') ? face.dataset.night : face.dataset.day;
    if (!url) return;
    if (face.getAttribute('src') === url) return;
    face.src = url;
    try {
      await face.decode();
    } catch {
      if (face.getAttribute('src') === url) face.hidden = true;
      return;
    }
    if (signal.aborted || face.getAttribute('src') !== url) return;
    face.hidden = false;
    if (curtain && !curtain.classList.contains('painted')) root.classList.add('cover-motion');
    root.classList.add('portrait-ready');
  };
  void illuminate();
  const theme = new MutationObserver(illuminate);
  theme.observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  /** 预取错误在用户真正请求进入时显示，链接始终保留原生 href。 */
  const shell = stage.hasAttribute('data-home-cover') ? document.querySelector<HTMLElement>('[data-app-shell]') : null;
  if (shell) shell.inert = true;
  const load = () => prepareHome(signal).catch(() => null);
  let prepared: ReturnType<typeof load> | undefined = shell ? undefined : load();
  let entering = false;

  document.addEventListener(
    'astro:before-swap',
    (event) => {
      theme.disconnect();
      controller.abort();
      if (shell || !entering || event.to.pathname !== HOME) return;
      // 自定义揭纸接管画面，主动跳过原生快照时 ready 按规范拒绝。
      event.viewTransition.ready?.catch((error) => {
        if (error.name !== 'AbortError') throw error;
      });
      event.viewTransition.skipTransition();
      const edition = root.dataset.edition;
      const swap = event.swap;
      event.swap = () => {
        swap();
        root.dataset.edition = edition;
        root.classList.add('portrait-ready');
        stage.inert = true;
        stage.classList.add('holding');
        document.body.append(stage);
        const shell = document.querySelector<HTMLElement>('[data-app-shell]');
        if (shell) shell.inert = true;
        // 等当前路由完成挂载。外部脚本离线时也必须让用户进入内容页。
        const ready = new AbortController();
        /** 正常加载和超时路径只启动一次揭纸动画。 */
        const beginReveal = () => {
          ready.abort();
          clearTimeout(limit);
          void revealHome(stage);
        };
        const limit = window.setTimeout(beginReveal, REVEAL_LIMIT);
        document.addEventListener('astro:page-load', beginReveal, { once: true, signal: ready.signal });
      };
    },
    { once: true },
  );

  link.addEventListener(
    'click',
    async (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      if (entering) return;
      entering = true;
      link.setAttribute('aria-busy', 'true');
      status.textContent = '';
      const home = shell ? document : await (prepared ?? load());
      if (signal.aborted) return;
      if (!home) {
        entering = false;
        link.removeAttribute('aria-busy');
        status.textContent = '首页加载失败，请再次点击';
        prepared = undefined;
        return;
      }
      const cover = stage.querySelector<HTMLElement>('.folio');
      if (cover && !root.classList.contains('motion-off') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        stage.classList.add('pulling');
        if (root.dataset.edition === 'slit') await closeSheets(cover);
        if (signal.aborted) return;
      }
      if (shell) {
        // 正式首页已在纸下挂载，直接揭开，避免二次导航、重复下载和多一条历史记录。
        theme.disconnect();
        controller.abort();
        stage.inert = true;
        stage.classList.add('holding');
        delete root.dataset.moonArt;
        await revealHome(stage);
        return;
      }
      // 交给 Astro 原生交换与历史管理，避免再次请求同一份首页。
      document.addEventListener(
        'astro:before-preparation',
        (event) => {
          event.loader = async () => {
            event.newDocument = home;
          };
        },
        { once: true, signal },
      );
      await navigate(HOME);
    },
    { signal },
  );
}

mountCover();
document.addEventListener('astro:page-load', mountCover);
