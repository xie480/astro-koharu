type Point = [number, number];
const TURN_MS = 1450;
const THREAD_LEAD = 220;

/** 按纸张矩形与折痕的交点裁出正面和背面，反射背面产生右下角翻开的几何形状。 */
function fold(width: number, height: number, t: number) {
  const angle = ((48 - 40 * t) * Math.PI) / 180;
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  const depth = width * nx + height * ny;
  const crease = depth * (1 - t);
  const corners: Point[] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  const front: Point[] = [];
  const back: Point[] = [];
  for (const [index, [x, y]] of corners.entries()) {
    const [u, v] = corners[(index + 1) % corners.length];
    const d = x * nx + y * ny - crease;
    const next = u * nx + v * ny - crease;
    if (d <= 0) front.push([x, y]);
    if (d >= 0) back.push([x - 2 * d * nx, y - 2 * d * ny]);
    if (d * next < 0) {
      const ratio = d / (d - next);
      const crossing: Point = [x + ratio * (u - x), y + ratio * (v - y)];
      front.push(crossing);
      back.push(crossing);
    }
  }
  return { front, back, axis: 90 + (angle * 180) / Math.PI, crease };
}

/** 将纸张顶点转换为 CSS 裁剪路径，退化至一条边时不再绘制。 */
function contour(points: Point[]) {
  if (points.length < 3) return 'inset(100%)';
  return 'polygon(' + points.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',') + ')';
}

/** 从右下角揭开单张扉页。正面始终保持原始坐标，只有纸背绕折痕翻动。 */
export function turnLeaf(cover: HTMLElement) {
  const reverse = document.createElement('div');
  reverse.className = 'leaf-back';
  reverse.setAttribute('aria-hidden', 'true');
  cover.after(reverse);
  const started = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  return new Promise<void>((resolve) => {
    /** 先给红线收紧的时间，再用缓入缓出推进折线。 */
    function render(now: number) {
      const linear = Math.max(0, (now - started - THREAD_LEAD) / TURN_MS);
      if (linear >= 1 || !cover.isConnected || reduced.matches) {
        resolve();
        return;
      }
      const t = linear * linear * (3 - 2 * linear);
      const { front, back, axis, crease } = fold(innerWidth, innerHeight, t);
      cover.style.clipPath = contour(front);
      reverse.style.clipPath = contour(back);
      reverse.style.setProperty('--axis', axis + 'deg');
      reverse.style.setProperty('--crease', crease + 'px');
      requestAnimationFrame(render);
    }
    requestAnimationFrame(render);
  });
}
