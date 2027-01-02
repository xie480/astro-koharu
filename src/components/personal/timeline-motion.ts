import type { TimelineType } from '@lib/personal';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const TIMELINE_TYPES: TimelineType[] = ['project', 'work', 'education', 'achievement'];
const READING_LINE_RATIO = 0.42;
const SCROLL_END_TOLERANCE_PX = 2;
const CURVE_CONTROL_DIVISOR = 6;

interface TimelinePoint {
  node: HTMLElement;
  type: TimelineType;
  x: number;
  y: number;
}

/** 将真实节点位置转换成相邻节点之间平滑连续的 SVG 曲线。 */
function getSegmentPath(points: TimelinePoint[], segmentIndex: number): string {
  const start = points[segmentIndex];
  const end = points[segmentIndex + 1];
  const previous = points[Math.max(0, segmentIndex - 1)];
  const next = points[Math.min(points.length - 1, segmentIndex + 2)];
  const firstControlX = start.x + (end.x - previous.x) / CURVE_CONTROL_DIVISOR;
  const firstControlY = start.y + (end.y - previous.y) / CURVE_CONTROL_DIVISOR;
  const secondControlX = end.x - (next.x - start.x) / CURVE_CONTROL_DIVISOR;
  const secondControlY = end.y - (next.y - start.y) / CURVE_CONTROL_DIVISOR;

  return ['M', start.x, start.y, 'C', firstControlX, firstControlY, secondControlX, secondControlY, end.x, end.y].join(' ');
}

/** 时间线滚动轨迹的浏览器端增强：按内容节点坐标绘制分类导轨与进度。 */
class TimelineMotion extends HTMLElement {
  private abort?: AbortController;
  private resizeObserver?: ResizeObserver;
  private timeline?: HTMLElement;
  private map?: SVGSVGElement;
  private nodeElements: HTMLElement[] = [];
  private points: TimelinePoint[] = [];
  private progressPaths: SVGPathElement[] = [];
  private frame = 0;

  /** 绑定非阻塞滚动和尺寸监听，并立即生成首次轨迹。 */
  connectedCallback(): void {
    this.abort = new AbortController();
    const timeline = this.querySelector<HTMLElement>('[data-timeline]');
    const map = this.querySelector<SVGSVGElement>('[data-timeline-map]');
    this.nodeElements = [...this.querySelectorAll<HTMLElement>('[data-timeline-node]')];

    if (!timeline || !map || this.nodeElements.length === 0) {
      return;
    }

    this.timeline = timeline;
    this.map = map;
    const { signal } = this.abort;
    window.addEventListener('scroll', this.scheduleProgress, { passive: true, signal });
    window.addEventListener('resize', this.scheduleLayout, { passive: true, signal });
    document.addEventListener('astro:before-swap', () => this.cleanup(), { once: true, signal });

    this.resizeObserver = new ResizeObserver(this.scheduleLayout);
    this.resizeObserver.observe(timeline);
    this.drawRoute();
    this.updateProgress();
  }

  /** 将重新测得的长内容和视口布局合并到一个绘制帧中。 */
  private scheduleLayout = (): void => {
    if (this.frame) {
      window.cancelAnimationFrame(this.frame);
    }

    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.isConnected) {
        return;
      }
      this.drawRoute();
      this.updateProgress();
    });
  };

  /** 以被动滚动监听刷新轨迹显示状态，不改变浏览器滚动行为。 */
  private scheduleProgress = (): void => {
    if (this.frame) {
      return;
    }

    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      this.updateProgress();
    });
  };

  /** 按当前布局重建四条类别导轨、底色路径和逐条着色曲线。 */
  private drawRoute(): void {
    const timeline = this.timeline;
    const map = this.map;
    if (!timeline || !map) {
      return;
    }

    const bounds = timeline.getBoundingClientRect();
    const mapBounds = map.getBoundingClientRect();
    const points = this.nodeElements.map((node) => {
      const nodeBounds = node.getBoundingClientRect();
      const type = node.dataset.eventType as TimelineType;
      return {
        node,
        type,
        x: nodeBounds.left + nodeBounds.width / 2 - mapBounds.left,
        y: nodeBounds.top + nodeBounds.height / 2 - bounds.top,
      };
    });

    map.setAttribute('viewBox', `0 0 ${mapBounds.width} ${bounds.height}`);
    map.setAttribute('preserveAspectRatio', 'none');

    const guides = map.querySelector<SVGGElement>('[data-timeline-guides]');
    const base = map.querySelector<SVGGElement>('[data-timeline-base]');
    const progress = map.querySelector<SVGGElement>('[data-timeline-progress]');
    if (!guides || !base || !progress) {
      return;
    }

    if (points.length > 1) {
      const firstY = points[0].y;
      const lastY = points[points.length - 1].y;
      const guideElements = TIMELINE_TYPES.map((type, index) => {
        const guide = document.createElementNS(SVG_NAMESPACE, 'path');
        const laneX = mapBounds.width * ((index + 0.5) / TIMELINE_TYPES.length);
        guide.setAttribute('class', 'timeline-route-guide');
        guide.setAttribute('data-event-type', type);
        guide.setAttribute('d', `M ${laneX} ${firstY} V ${lastY}`);
        return guide;
      });
      guides.replaceChildren(...guideElements);
    } else {
      guides.replaceChildren();
    }

    const routeSegments = points.slice(0, -1).map((_, index) => getSegmentPath(points, index));
    const basePath = document.createElementNS(SVG_NAMESPACE, 'path');
    basePath.setAttribute('class', 'timeline-route-base');
    basePath.setAttribute('d', routeSegments.join(' '));
    base.replaceChildren(basePath);

    const progressElements = points.slice(1).map((point, index) => {
      const path = document.createElementNS(SVG_NAMESPACE, 'path');
      path.setAttribute('class', 'timeline-route-progress');
      path.setAttribute('data-event-type', point.type);
      path.setAttribute('d', routeSegments[index]);
      const length = path.getTotalLength();
      path.style.strokeDasharray = String(length);
      path.style.strokeDashoffset = String(length);
      return path;
    });
    progress.replaceChildren(...progressElements);
    this.points = points;
    this.progressPaths = progressElements;
  }

  /** 根据阅读线更新已经过的轨迹、当前节点和年份导航状态。 */
  private updateProgress(): void {
    const timeline = this.timeline;
    if (!timeline || this.points.length === 0) {
      return;
    }

    const timelineTop = timeline.getBoundingClientRect().top;
    const scrollingElement = document.scrollingElement;
    const atScrollEnd =
      scrollingElement !== null &&
      scrollingElement.scrollHeight > scrollingElement.clientHeight &&
      scrollingElement.scrollHeight - scrollingElement.clientHeight - scrollingElement.scrollTop <= SCROLL_END_TOLERANCE_PX;
    const defaultReadingLine = window.innerHeight * READING_LINE_RATIO;
    // At the page end, the last node may be below the normal reading line.
    const lastPoint = this.points[this.points.length - 1];
    const defaultRelativeReadingLine = defaultReadingLine - timelineTop;
    const relativeReadingLine = atScrollEnd ? Math.max(defaultRelativeReadingLine, lastPoint.y) : defaultRelativeReadingLine;
    const readingLine = relativeReadingLine + timelineTop;
    let currentIndex = 0;

    for (let index = 0; index < this.points.length; index += 1) {
      if (this.points[index].y > relativeReadingLine) {
        break;
      }
      currentIndex = index;
    }

    this.points.forEach((point, index) => {
      const state = index === currentIndex ? 'current' : index < currentIndex ? 'past' : 'future';
      point.node.dataset.nodeState = state;
    });

    this.progressPaths.forEach((path, index) => {
      const startY = this.points[index].y;
      const endY = this.points[index + 1].y;
      const fraction =
        relativeReadingLine <= startY ? 0 : relativeReadingLine >= endY ? 1 : (relativeReadingLine - startY) / (endY - startY);
      path.style.strokeDashoffset = String(path.getTotalLength() * (1 - fraction));
    });

    const sections = [...this.querySelectorAll<HTMLElement>('[data-year]')];
    const yearLinks = [...this.querySelectorAll<HTMLAnchorElement>('[data-year-link]')];
    let currentYear = sections[0]?.dataset.year;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= readingLine) {
        currentYear = section.dataset.year;
      }
    }
    for (const link of yearLinks) {
      if (link.dataset.yearLink === currentYear) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  /** 释放路由监听器、尺寸观察器和未完成的绘制帧。 */
  private cleanup(): void {
    this.abort?.abort();
    this.abort = undefined;
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.timeline = undefined;
    this.map = undefined;
    this.nodeElements = [];
    this.points = [];
    this.progressPaths = [];
  }

  /** 在 Astro 页面切换或元素卸载时清理滚动监听和 SVG 节点引用。 */
  disconnectedCallback(): void {
    this.cleanup();
  }
}

if (!customElements.get('personal-timeline')) {
  customElements.define('personal-timeline', TimelineMotion);
}
