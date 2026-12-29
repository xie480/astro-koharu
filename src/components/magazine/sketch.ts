// 原画笔迹约 1.5 秒，横竖稿共用同一时间倍率。
export const INK_STRETCH = 2;

/** 在枝梢添加五瓣花，复用同一个局部坐标系。 */
function blossom(x: number, y: number, r: number) {
  const flower = new Path2D();
  const petal = new Path2D('M0 0C-15 -12 -8 -27 0 -22C9 -27 14 -12 0 0');
  for (let i = 0; i < 5; i++)
    flower.addPath(
      petal,
      new DOMMatrix()
        .translate(x, y)
        .rotate(i * 72)
        .scale(r / 24),
    );
  return flower;
}

/** 读取原画中分组的落笔时间，并增加只属于夜景的花枝，月亮留在水彩背景中。 */
export async function nightSketch(tall: boolean) {
  const res = await fetch(tall ? '/intro/portrait.svg' : '/intro/landscape.svg');
  if (!res.ok) throw new Error('无法读取人物线稿');
  const svg = new DOMParser().parseFromString(await res.text(), 'image/svg+xml');
  const timing = new Map<string, number[]>();
  for (const [, id, start, duration, width] of (svg.querySelector('style')?.textContent ?? '').matchAll(
    /\.(s\d+)\{animation-delay:(\d+)ms;animation-duration:(\d+)ms;stroke-width:([\d.]+)/g,
  )) {
    timing.set(id, [Number(start), Number(duration), Number(width)]);
  }
  const strokes = [];
  for (const node of svg.querySelectorAll<SVGPathElement>('g[stroke] path')) {
    const schedule = timing.get(node.getAttribute('class') ?? '');
    const d = node.getAttribute('d');
    if (!schedule || !d) throw new Error('原稿笔画数据不完整');
    const [delay, duration, width] = schedule;
    strokes.push({ path: new Path2D(d), delay, duration, width, length: node.getTotalLength() });
  }
  const branch = tall
    ? 'M0 1600Q121 1570 214 1668M712 1669Q786 1588 940 1564'
    : 'M0 143Q63 54 213 38L437 48M1400 938Q1616 849 1672 532';
  strokes.push({ path: new Path2D(branch), delay: 460, duration: 700, width: 2.4, length: 530 });
  const flowers = tall
    ? [
        [37, 1601],
        [108, 1624],
        [819, 1590],
        [903, 1573],
      ]
    : [
        [49, 95],
        [145, 59],
        [217, 103],
        [336, 54],
        [1500, 882],
        [1580, 822],
        [1644, 700],
      ];
  for (const [i, [x, y]] of flowers.entries())
    strokes.push({ path: blossom(x, y, 30 + (i % 3) * 9), delay: 650 + i * 96, duration: 350, width: 2, length: 310 });
  return strokes.map((stroke) => ({ ...stroke, dry: false }));
}

/** 将干透的线条留在底稿上。活动笔画只绘制到当前帧，不重复叠加抗锯齿边缘。 */
export function drawSketch(
  ctx: CanvasRenderingContext2D,
  ink: CanvasRenderingContext2D,
  strokes: Awaited<ReturnType<typeof nightSketch>>,
  time: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  const penTime = time / INK_STRETCH;
  for (const stroke of strokes) {
    const { path, delay, duration, width, length } = stroke;
    if (stroke.dry || penTime <= delay) continue;
    const fraction = Math.min(1, (penTime - delay) / duration);
    stroke.dry = fraction === 1;
    const pen = stroke.dry ? ink : ctx;
    // 长线两端略慢，短线和发丝细于外轮廓，保留原稿线宽的相对层次。
    const travel = fraction * (1.15 - 0.15 * fraction);
    pen.strokeStyle = width < 1.6 ? '#dda8a0' : '#f4d5b0';
    pen.lineWidth = width * (length < 36 ? 0.76 : 0.93);
    if (!stroke.dry) pen.setLineDash([length * travel, length + 1]);
    pen.stroke(path);
  }
  ctx.drawImage(ink.canvas, 0, 0);
  ctx.restore();
}
