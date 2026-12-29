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
    strokes.push({ path: blossom(x, y, 30 + (i % 3) * 9), delay: 650 + i * 96, duration: 350, width: 2, length: 88 });
  return strokes;
}

/** 在水彩下方保留尚未染色的线条。已被颜料盖住的部分不改变原画颜色。 */
export function drawSketch(ctx: CanvasRenderingContext2D, strokes: Awaited<ReturnType<typeof nightSketch>>, time: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.strokeStyle = '#f1cfae';
  for (const { path, delay, duration, width, length } of strokes) {
    if (time <= delay) continue;
    ctx.lineWidth = width;
    ctx.setLineDash(time >= delay + duration ? [] : [(length * (time - delay)) / duration, length + 1]);
    ctx.stroke(path);
  }
  ctx.restore();
}
