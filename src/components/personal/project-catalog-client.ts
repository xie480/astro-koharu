type ProjectView = 'tree' | 'overview';

const MIN_ZOOM = 0.34;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.15;
const DEFAULT_ZOOM = 1;
const MOBILE_MIN_READABLE_ZOOM = 0.9;
const MOBILE_QUERY = '(max-width: 767px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

interface PointerStart {
  pointerId: number;
  x: number;
  y: number;
  scrollLeft: number;
  scrollTop: number;
  moved: boolean;
}

/** 为静态项目目录添加筛选、节点定位、画布缩放和拖动交互。 */
export function setupProjectCatalog(root: HTMLElement): () => void {
  /** 查询组件约定节点，缺少节点时明确报告模板与脚本不匹配。 */
  function requireElement<T extends Element>(selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`项目目录缺少必要节点：${selector}`);
    return element;
  }

  const category = requireElement<HTMLSelectElement>('[data-project-category]');
  const status = requireElement<HTMLSelectElement>('[data-project-status]');
  const query = requireElement<HTMLInputElement>('[data-project-query]');
  const count = requireElement<HTMLElement>('[data-project-count]');
  const controls = requireElement<HTMLElement>('[data-project-controls]');
  const layout = requireElement<HTMLElement>('[data-project-layout]');
  const viewSwitcher = requireElement<HTMLElement>('[data-project-view-switcher]');
  const treeViewport = requireElement<HTMLElement>('[data-project-tree-viewport]');
  const overview = requireElement<HTMLElement>('[data-project-overview]');
  const treeSvg = requireElement<SVGSVGElement>('[data-project-tree-svg]');
  const treeEmpty = requireElement<HTMLElement>('[data-project-empty]');
  const overviewEmpty = requireElement<HTMLElement>('[data-project-overview-empty]');
  const selectionGuide = requireElement<HTMLElement>('[data-project-selection-guide]');
  const selectionContent = requireElement<HTMLElement>('[data-project-selection-content]');
  const zoomControls = requireElement<HTMLElement>('[data-project-zoom-controls]');
  const zoomLevel = requireElement<HTMLOutputElement>('[data-project-zoom-level]');
  const entries = Array.from(root.querySelectorAll<HTMLElement>('[data-project-entry]'));
  const entryById = new Map(entries.map((entry) => [entry.dataset.projectId ?? '', entry]));
  const overviewGroups = Array.from(root.querySelectorAll<HTMLElement>('[data-project-category-group]'));
  const nodes = Array.from(root.querySelectorAll<SVGGElement>('[data-project-tree-node]'));
  const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('[data-project-link]'));
  const sources = new Map(
    Array.from(root.querySelectorAll<HTMLElement>('[data-project-source]')).map((source) => [
      source.dataset.projectId ?? '',
      source,
    ]),
  );
  const nodeById = new Map(nodes.map((node) => [node.dataset.projectId ?? '', node]));
  const branchGroups = Array.from(root.querySelectorAll<SVGGElement>('[data-project-branch]'));
  const yearMarkers = Array.from(root.querySelectorAll<SVGGElement>('[data-project-year-marker]'));
  const unknownMarker = root.querySelector<SVGGElement>('[data-project-unknown-marker]');
  const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-project-view]'));
  const controller = new AbortController();
  const mobile = window.matchMedia(MOBILE_QUERY);
  const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY);
  const baseSize = treeSvg.viewBox.baseVal;
  let selectedId = '';
  let scale = 1;
  let initialFitApplied = false;
  let pointerStart: PointerStart | undefined;
  let suppressNextClick = false;
  let disposed = false;

  /** 切换窄屏上的树画布与目录视图。 */
  function setView(view: ProjectView) {
    layout.dataset.view = view;
    for (const button of viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.projectView === view));
    }
    // 移动端初始隐藏树，首次切换到树视图后才能取得有效宽度。
    // 只自动适配一次，后续切换面板不覆盖手动缩放和拖动。
    if (view === 'tree' && !initialFitApplied && treeViewport.clientWidth > 0) {
      fitTree();
      initialFitApplied = true;
    }
  }

  /** 清除已筛掉或被主动关闭的项目详情。 */
  function clearSelection() {
    selectedId = '';
    selectionContent.replaceChildren();
    selectionContent.hidden = true;
    selectionGuide.hidden = false;
    for (const link of links) link.removeAttribute('aria-current');
    for (const node of nodes) node.removeAttribute('data-selected');
    for (const entry of entries) entry.removeAttribute('data-selected');
  }

  /** 依据项目 ID 更新详情区和各视图的选中标记。 */
  function selectProject(id: string) {
    const source = sources.get(id);
    if (!source) return;
    selectedId = id;
    const detail = source.cloneNode(true) as HTMLElement;
    detail.className = 'project-selected-content';
    detail.removeAttribute('data-project-source');
    detail.removeAttribute('data-project-id');
    selectionContent.replaceChildren(detail);
    selectionContent.hidden = false;
    selectionGuide.hidden = true;

    for (const link of links) {
      if (link.dataset.projectId === id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const node of nodes) {
      if (node.dataset.projectId === id) node.setAttribute('data-selected', '');
      else node.removeAttribute('data-selected');
    }
    for (const entry of entries) {
      if (entry.dataset.projectId === id) entry.setAttribute('data-selected', '');
      else entry.removeAttribute('data-selected');
    }
  }

  /** 仅在树视图内滚动画布，使目标节点进入可见区域。 */
  function centerNode(id: string) {
    const node = nodeById.get(id);
    if (!node) return;
    const nodeRect = node.getBoundingClientRect();
    const viewportRect = treeViewport.getBoundingClientRect();
    const left = treeViewport.scrollLeft + nodeRect.left - viewportRect.left - (treeViewport.clientWidth - nodeRect.width) / 2;
    const top = treeViewport.scrollTop + nodeRect.top - viewportRect.top - (treeViewport.clientHeight - nodeRect.height) / 2;
    treeViewport.scrollTo({ left, top, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }

  /** 仅在目录面板中定位树节点对应的项目条目。 */
  function centerOverview(id: string) {
    const entry = entryById.get(id);
    if (!entry || entry.hidden) return;
    const behavior = reducedMotion.matches ? 'auto' : 'smooth';
    if (mobile.matches) {
      if (layout.dataset.view === 'overview') entry.scrollIntoView({ block: 'center', behavior });
      return;
    }
    const bounds = overview.getBoundingClientRect();
    const target = entry.getBoundingClientRect();
    const headingHeight = overview.querySelector<HTMLElement>('.project-overview-heading')?.offsetHeight ?? 0;
    const availableHeight = overview.clientHeight - headingHeight;
    const top = overview.scrollTop + target.top - bounds.top - headingHeight - (availableHeight - target.height) / 2;
    overview.scrollTo({ top, behavior });
  }

  /** 设置画布缩放并尽量保持当前视口中心不变。 */
  function setZoom(nextScale: number) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextScale));
    const ratio = next / scale;
    const centerLeft = treeViewport.scrollLeft + treeViewport.clientWidth / 2;
    const centerTop = treeViewport.scrollTop + treeViewport.clientHeight / 2;
    treeSvg.style.width = `${baseSize.width * next}px`;
    treeSvg.style.height = `${baseSize.height * next}px`;
    treeViewport.scrollLeft = centerLeft * ratio - treeViewport.clientWidth / 2;
    treeViewport.scrollTop = centerTop * ratio - treeViewport.clientHeight / 2;
    scale = next;
    zoomLevel.value = `${Math.round(scale * 100)}%`;
  }

  /** 将画布缩放到视口宽度；手机端保留可读字号并允许横向探索。 */
  function fitTree() {
    const minimumScale = mobile.matches ? MOBILE_MIN_READABLE_ZOOM : MIN_ZOOM;
    const fitScale = Math.min(DEFAULT_ZOOM, Math.max(minimumScale, treeViewport.clientWidth / baseSize.width));
    setZoom(fitScale);
    treeViewport.scrollLeft = 0;
    treeViewport.scrollTop = 0;
  }

  /** 将当前筛选条件写入 URL，便于复制当前目录状态。 */
  function syncFilterUrl() {
    const url = new URL(window.location.href);
    const values = { category: category.value, status: status.value, q: query.value.trim() };
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, '', url);
  }

  /** 按当前筛选条件显示项目节点、总览行和对应的时间标记。 */
  function applyFilters(syncUrl: boolean) {
    const terms = query.value.trim().toLocaleLowerCase('zh-CN').split(/\s+/).filter(Boolean);
    const visibleById = new Map<string, boolean>();
    let visibleCount = 0;
    for (const entry of entries) {
      const searchable = (entry.dataset.search ?? '').toLocaleLowerCase('zh-CN');
      const isVisible =
        (!category.value || entry.dataset.category === category.value) &&
        (!status.value || entry.dataset.status === status.value) &&
        terms.every((term) => searchable.includes(term));
      entry.hidden = !isVisible;
      visibleById.set(entry.dataset.projectId ?? '', isVisible);
      if (isVisible) visibleCount++;
    }
    for (const group of overviewGroups) {
      const hasVisibleProject = Array.from(group.querySelectorAll<HTMLElement>('[data-project-entry]')).some(
        (entry) => !entry.hidden,
      );
      group.hidden = !hasVisibleProject;
    }
    for (const node of nodes) {
      const isVisible = visibleById.get(node.dataset.projectId ?? '') ?? false;
      if (isVisible) node.removeAttribute('hidden');
      else node.setAttribute('hidden', '');
    }
    for (const branch of branchGroups) {
      const branchNodes = Array.from(branch.querySelectorAll<SVGGElement>('[data-project-tree-node]'));
      const visibleNodes = branchNodes.filter((node) => !node.hasAttribute('hidden'));
      if (visibleNodes.length > 0) branch.removeAttribute('hidden');
      else branch.setAttribute('hidden', '');
      const spine = branch.querySelector<SVGLineElement>('[data-branch-spine]');
      if (spine && visibleNodes.length > 0) spine.setAttribute('y2', visibleNodes.at(-1)?.dataset.nodeY ?? '0');
    }
    for (const marker of yearMarkers) {
      const year = marker.dataset.year;
      const hasVisibleNode = nodes.some((node) => !node.hasAttribute('hidden') && node.dataset.year === year);
      if (hasVisibleNode) marker.removeAttribute('hidden');
      else marker.setAttribute('hidden', '');
    }
    const hasVisibleUnknown = nodes.some((node) => !node.hasAttribute('hidden') && !node.dataset.year);
    if (unknownMarker) {
      if (hasVisibleUnknown) unknownMarker.removeAttribute('hidden');
      else unknownMarker.setAttribute('hidden', '');
    }
    treeEmpty.hidden = visibleCount > 0;
    overviewEmpty.hidden = visibleCount > 0;
    count.textContent = `显示 ${visibleCount} / ${entries.length} 个项目`;
    if (selectedId && !visibleById.get(selectedId)) clearSelection();
    if (syncUrl) syncFilterUrl();
  }

  /** 从 URL 恢复有效筛选条件，并重新同步两种浏览视图。 */
  function restoreFilters() {
    const params = new URLSearchParams(window.location.search);
    const categoryValue = params.get('category') ?? '';
    const statusValue = params.get('status') ?? '';
    category.value = Array.from(category.options).some((option) => option.value === categoryValue) ? categoryValue : '';
    status.value = Array.from(status.options).some((option) => option.value === statusValue) ? statusValue : '';
    query.value = params.get('q') ?? '';
    applyFilters(false);
  }

  /** 处理树节点或总览项目链接的共同选中行为。 */
  function handleProjectClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('[data-project-link]') : null;
    if (!target) return;
    if (suppressNextClick) {
      event.preventDefault();
      suppressNextClick = false;
      return;
    }
    const id = target.dataset.projectId;
    if (!id) return;
    event.preventDefault();
    selectProject(id);
    if (target.hasAttribute('data-project-overview-link') && mobile.matches) {
      setView('tree');
      root.querySelector<HTMLElement>('[data-project-tree-panel]')?.scrollIntoView({
        behavior: reducedMotion.matches ? 'auto' : 'smooth',
        block: 'start',
      });
    }
    requestAnimationFrame(() => {
      centerNode(id);
      if (target.hasAttribute('data-project-tree-link')) centerOverview(id);
    });
  }

  /** 处理放大、缩小、适配和画布重置按钮。 */
  function handleZoomClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-project-zoom]') : null;
    if (!target) return;
    if (target.dataset.projectZoom === 'in') setZoom(scale + ZOOM_STEP);
    if (target.dataset.projectZoom === 'out') setZoom(scale - ZOOM_STEP);
    if (target.dataset.projectZoom === 'fit') fitTree();
    if (target.dataset.projectZoom === 'reset') {
      setZoom(DEFAULT_ZOOM);
      treeViewport.scrollLeft = 0;
      treeViewport.scrollTop = 0;
    }
  }

  /** 开始鼠标或触摸拖动画布，记录当前滚动位置。 */
  function handlePointerDown(event: PointerEvent) {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('[data-project-zoom]'))) return;
    pointerStart = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scrollLeft: treeViewport.scrollLeft,
      scrollTop: treeViewport.scrollTop,
      moved: false,
    };
    // Capture only after a drag starts; immediate capture retargets a normal node click.
  }

  /** 达到拖动阈值后移动画布，并阻止本次手势触发节点链接。 */
  function handlePointerMove(event: PointerEvent) {
    if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - pointerStart.x;
    const deltaY = event.clientY - pointerStart.y;
    if (Math.abs(deltaX) + Math.abs(deltaY) > 5) pointerStart.moved = true;
    if (!pointerStart.moved) return;
    if (!treeViewport.hasPointerCapture(event.pointerId)) treeViewport.setPointerCapture(event.pointerId);
    treeViewport.dataset.dragging = 'true';
    treeViewport.scrollLeft = pointerStart.scrollLeft - deltaX;
    treeViewport.scrollTop = pointerStart.scrollTop - deltaY;
  }

  /** 结束画布拖动并短暂抑制浏览器合成的点击事件。 */
  function finishPointer(event: PointerEvent) {
    if (!pointerStart || pointerStart.pointerId !== event.pointerId) return;
    if (pointerStart.moved) {
      suppressNextClick = true;
      window.setTimeout(() => {
        suppressNextClick = false;
      }, 0);
    }
    if (treeViewport.hasPointerCapture(event.pointerId)) treeViewport.releasePointerCapture(event.pointerId);
    pointerStart = undefined;
    delete treeViewport.dataset.dragging;
  }

  /** 处理筛选控件的输入变化并同步浏览器地址。 */
  function handleFilterChange() {
    applyFilters(true);
  }

  /** 让窄屏浏览切换按钮更新当前面板。 */
  function handleViewClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-project-view]') : null;
    if (target?.dataset.projectView === 'tree' || target?.dataset.projectView === 'overview') {
      setView(target.dataset.projectView);
      if (selectedId && target.dataset.projectView === 'overview') {
        requestAnimationFrame(() => centerOverview(selectedId));
      }
    }
  }

  /** 在视口跨过手机断点时同步提供单视图切换器。 */
  function handleViewportChange() {
    viewSwitcher.hidden = !mobile.matches;
    setView(mobile.matches ? 'overview' : 'tree');
  }

  /** 释放本页监听和拖动状态，供 Astro 页面切换时调用。 */
  function cleanup() {
    if (disposed) return;
    disposed = true;
    controller.abort();
    if (pointerStart && treeViewport.hasPointerCapture(pointerStart.pointerId)) {
      treeViewport.releasePointerCapture(pointerStart.pointerId);
    }
    delete root.dataset.enhanced;
    delete treeViewport.dataset.dragging;
    treeSvg.style.removeProperty('width');
    treeSvg.style.removeProperty('height');
  }

  root.dataset.enhanced = 'true';
  controls.hidden = false;
  viewSwitcher.hidden = !mobile.matches;
  zoomControls.hidden = false;
  setView(mobile.matches ? 'overview' : 'tree');
  restoreFilters();
  root.addEventListener('click', handleProjectClick, { signal: controller.signal });
  root.addEventListener('click', handleZoomClick, { signal: controller.signal });
  root.addEventListener('click', handleViewClick, { signal: controller.signal });
  category.addEventListener('change', handleFilterChange, { signal: controller.signal });
  status.addEventListener('change', handleFilterChange, { signal: controller.signal });
  query.addEventListener('input', handleFilterChange, { signal: controller.signal });
  window.addEventListener('popstate', restoreFilters, { signal: controller.signal });
  mobile.addEventListener('change', handleViewportChange, { signal: controller.signal });
  treeViewport.addEventListener('pointerdown', handlePointerDown, { signal: controller.signal });
  treeViewport.addEventListener('pointermove', handlePointerMove, { signal: controller.signal });
  window.addEventListener('pointerup', finishPointer, { signal: controller.signal });
  window.addEventListener('pointercancel', finishPointer, { signal: controller.signal });

  return cleanup;
}
