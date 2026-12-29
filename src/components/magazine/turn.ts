const CROSS_MS = 1680;
const LEAD_MS = 130;
const TRAVEL = 1.96;
const OVERLAP = 0.38;
const EDGE_MARGIN = 8;

/** 根据封面的原始撕边生成双倍高度的纸。背沿采用另一张纸的轮廓，反向退出后仍有纤维起伏。 */
function paperPolygon(front: string, back: string, down: boolean) {
  const origin = down ? 100 : 0;
  // 后沿关于对侧的视窗边界镜像，额外压住 8% 屏高。前沿抵达边界后，对方后沿才进入画面。
  const boundary = down ? -EDGE_MARGIN : 200 + EDGE_MARGIN;
  /** 把视窗坐标映射到纸张本地百分比，反向连接后沿。 */
  function points(edge: string, trailing: boolean) {
    return edge.split(',').map((pair) => {
      const [x, y] = pair.trim().split(/\s+/);
      const edgeY = Number.parseFloat(y);
      const localY = (origin + (trailing ? boundary - edgeY : edgeY)) / 2;
      return x + ' ' + localY + '%';
    });
  }
  return 'polygon(' + [...points(front, false), ...points(back, true).reverse()].join(',') + ')';
}

/** 首页挂载稳定后才开始。交错时仅隐藏画芯，原有纸层始终连续运动。 */
export function crossSheets(cover: HTMLElement) {
  const style = getComputedStyle(cover);
  const upper = style.getPropertyValue('--upper');
  const lower = style.getPropertyValue('--lower');
  cover.style.setProperty('--down-edge', paperPolygon(upper, lower, true));
  cover.style.setProperty('--up-edge', paperPolygon(lower, upper, false));
  cover.dataset.cross = 'closing';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let previous = performance.now() + LEAD_MS;
  let elapsed = 0;
  return new Promise<void>((resolve) => {
    /** 限制掉帧时的单步推进，避免跳过完全遮挡的交接区间。 */
    function advance(now: number) {
      if (!cover.isConnected || reduced.matches) {
        resolve();
        return;
      }
      if (now >= previous) {
        elapsed += Math.min(now - previous, 48);
        previous = now;
      }
      const t = Math.min(1, elapsed / CROSS_MS);
      const offset = TRAVEL * t * t * (3 - 2 * t);
      cover.style.setProperty('--travel', offset * 50 + '%');
      // 两条边最宽的间距不足 42% 屏高，此时双向合拢已达 76%，背沿也尚未相遇。
      if (offset >= OVERLAP && cover.dataset.cross === 'closing') cover.dataset.cross = 'covered';
      if (t === 1) resolve();
      else requestAnimationFrame(advance);
    }
    requestAnimationFrame(advance);
  });
}
