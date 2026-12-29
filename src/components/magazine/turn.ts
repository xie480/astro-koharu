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

/** 只等待当前阶段的两条纸面动画，忽略旁边持续飘落的花瓣。 */
async function moveSheets(cover: HTMLElement, phase: 'closing' | 'covered') {
  cover.dataset.cross = phase;
  const sheets = cover.querySelector('.sheets');
  const motion = sheets?.getAnimations({ subtree: true }) ?? [];
  await Promise.allSettled(motion.map((animation) => animation.finished));
}

/** 点击后先合纸，让首页挂载的长帧落在完全遮挡区间内。 */
export async function closeSheets(cover: HTMLElement) {
  const style = getComputedStyle(cover);
  const upper = style.getPropertyValue('--upper');
  const lower = style.getPropertyValue('--lower');
  cover.style.setProperty('--down-edge', paperPolygon(upper, lower, true));
  cover.style.setProperty('--up-edge', paperPolygon(lower, upper, false));
  await moveSheets(cover, 'closing');
  cover.dataset.cross = 'waiting';
}

/** 首页首图准备好后沿原方向退出。等待态与退出首帧共用同一位移。 */
export function crossSheets(cover: HTMLElement) {
  // 首页就绪时只读一次合成层当前位置，避免重新从闭合点开始或逐帧触发布局。
  const sheet = cover.querySelector('.sheets');
  if (sheet) {
    const style = getComputedStyle(sheet, '::before');
    const offset = new DOMMatrixReadOnly(style.transform).m42;
    cover.style.setProperty('--cross-stop', (offset * 100) / Number.parseFloat(style.height) + '%');
  }
  return moveSheets(cover, 'covered');
}
