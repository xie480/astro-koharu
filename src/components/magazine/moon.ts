// Offline source for scripts/render-night-intro.mjs; never imported by the live cover.
import { composeNight } from './plate';
import { drawSketch, INK_STRETCH, nightSketch } from './sketch';

// 原签名的横笔、撇捺、连写各用一条导线。
const horizontal = [
  'M76 254H193M133 252L204 382L135 493H85M135 493H203',
  'M420 208Q321 208 199 390',
  'M340 299L312 353L270 458Q280 494 452 249L352 460Q362 497 508 356Q562 340 442 412Q410 513 586 357L546 460Q680 275 632 439Q605 504 737 358Q849 334 705 457Q666 498 798 353L770 452L828 438',
];
const vertical = [
  'M150 127H250M197 127L262 242L211 337H155M211 337H268',
  'M450 96Q373 92 258 243',
  'M380 174L328 299Q331 349 475 118L395 305Q420 333 521 218Q590 214 467 269Q445 355 598 218L559 312Q708 139 627 303Q663 330 741 219Q810 209 700 300Q661 337 787 218L762 304L805 279',
];
const INK_END = 1600 * INK_STRETCH;
const COLOR_START = INK_END + 420;
const WASH_DURATION = 1950;
const DURATION = COLOR_START + WASH_DURATION;
const MAX_STEP = 1000 / 45;
const MAX_EXTENSION = 350;

/** 将横稿四笔叠加后的有效扩散区间铺满时间轴，放慢中段，缩短末尾静止。 */
function landscapeWash(elapsed: number) {
  const t = Math.min(1, elapsed / WASH_DURATION);
  // 原稿 1600ms 左右已经铺满。三次曲线按覆盖率采样拟合，避免四笔同时加速。
  return 1600 * t + t * (1 - t) * (1400 - 2000 * t);
}

/** 将单次落笔或洇染的时间映射到平滑的局部进度。 */
function progress(time: number, start: number, length: number) {
  const t = Math.max(0, Math.min(1, (time - start) / length));
  return t * t * (3 - 2 * t);
}

/** 一次生成带细碎水痕的笔刷。复用同一张透明度图，避免每帧重新采样纸纹。 */
function pigment() {
  const brush = document.createElement('canvas');
  const side = 384;
  brush.width = brush.height = side;
  const ctx = brush.getContext('2d');
  if (!ctx) return brush;
  const dots = ctx.createImageData(side, side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const u = (2 * x) / side - 1;
      const v = (2 * y) / side - 1;
      const tide =
        0.095 * Math.sin(8 * u + 3 * v) * Math.cos(12 * v - 4 * u) +
        0.044 * Math.cos(35 * u - 8 * v) * Math.sin(26 * v) +
        0.023 * Math.sin(105 * v + 32 * u) * Math.cos(127 * u);
      const distance = Math.hypot(u, v) + tide;
      dots.data[4 * (y * side + x) + 3] = 255 * (1 - progress(distance, 0.54, 0.3));
    }
  }
  ctx.putImageData(dots, 0, 0);
  return brush;
}

/** 分别从月牙、花枝和远山落色，沿画稿方向扩大湿边。 */
function bleed(ctx: CanvasRenderingContext2D, brush: HTMLCanvasElement, x: number, y: number, r: number) {
  if (r > 0) ctx.drawImage(brush, x - r, y - r, 2 * r, 2 * r);
}

/** 复用启动框的中断、超时和收尾。只在深色封面首访加载对应朝向的画稿。 */
export async function paintMoon(dialog: HTMLDialogElement, src: string) {
  const sky = new Image();
  const original = new Image();
  original.src = src.includes('moon-portrait') ? '/intro/portrait.webp' : '/intro/landscape.webp';
  sky.src = src;
  let strokes: Awaited<ReturnType<typeof nightSketch>>;
  try {
    [strokes] = await Promise.all([nightSketch(src.includes('moon-portrait')), sky.decode(), original.decode()]);
  } catch {
    dialog.dispatchEvent(new Event('moon-error'));
    return;
  }
  const paper = dialog.querySelector('span');
  if (!paper || !dialog.open) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const plate = composeNight(sky, original);
  if (!ctx || !plate) {
    dialog.dispatchEvent(new Event('moon-error'));
    return;
  }
  const { art, signature } = plate;
  const width = art.width;
  const height = art.height;
  const portrait = height > width;

  canvas.width = width;
  canvas.height = height;
  paper.replaceChildren(canvas);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const paths = (portrait ? vertical : horizontal).map((d, index) => {
    const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    guide.setAttribute('d', d);
    return {
      line: new Path2D(d),
      length: guide.getTotalLength(),
      start: [0, 250, 680][index],
      duration: [400, 760, 920][index],
      size: [52, 43, 78][index],
    };
  });
  dialog.classList.add('drawing');
  const brush = pigment();
  const sketch = canvas.cloneNode() as HTMLCanvasElement;
  const ink = sketch.getContext('2d');
  if (!ink) {
    dialog.dispatchEvent(new Event('moon-error'));
    return;
  }
  ink.lineCap = 'round';
  ink.lineJoin = 'round';
  dialog.dispatchEvent(new Event('moon-ready'));
  let start = performance.now();
  let previous = 0;
  let extension = 0;

  /** 在同一画布内先绘制笔触透明度，再将夜稿限制在已落笔区域。 */
  function frame(now: number) {
    if (!dialog.open || !canvas.isConnected || !ctx || !ink) return;
    // 偶发长帧时限制单步晕染距离，持续低帧率也不能无限推迟交接。
    if (!portrait && previous) {
      extension = Math.min(MAX_EXTENSION, extension + Math.max(0, now - previous - MAX_STEP));
    }
    const time = now - start - extension;
    if (canvas.dataset.phase === 'ink' && time <= COLOR_START) {
      requestAnimationFrame(frame);
      return;
    }
    const elapsed = time - COLOR_START;
    // 只缓存已画完的线稿，填色阶段无需逐帧重绘上千条原画路径。
    if (!canvas.dataset.phase) {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      for (const stroke of paths) {
        const amount = progress(time / 1.38, stroke.start, stroke.duration);
        if (!amount) continue;
        ctx.lineWidth = stroke.size;
        ctx.setLineDash([amount * stroke.length, stroke.length + 1]);
        ctx.stroke(stroke.line);
      }
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(signature, 0, 0);
      drawSketch(ctx, ink, strokes, time);
      if (time >= INK_END) {
        ink.clearRect(0, 0, width, height);
        ink.drawImage(canvas, 0, 0);
        canvas.dataset.phase = 'ink';
        // 慢设备上也要实际展示完整线稿，再计时进入铺色。
        start = now - INK_END;
      }
    } else if (!portrait && time >= DURATION) {
      // 交接的最后一帧直接使用未缩放的原画。
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(art, 0, 0);
    } else {
      if (canvas.dataset.phase !== 'wash') canvas.dataset.phase = 'wash';
      previous = now;
      const wash = portrait ? elapsed : landscapeWash(elapsed);
      // 横稿第一笔直接替换上一帧的遮罩，省去独立的全画幅清空。
      if (portrait) ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = portrait ? 'source-over' : 'copy';
      bleed(ctx, brush, portrait ? 356 : 941, portrait ? 481 : 213, 980 * progress(wash, 0, 1330));
      ctx.globalCompositeOperation = 'source-over';
      bleed(ctx, brush, portrait ? 197 : 308, portrait ? 1490 : 820, 895 * progress(wash, 330, 1370));
      bleed(ctx, brush, portrait ? 810 : 105, portrait ? 1240 : 50, 660 * progress(wash, 590, 1200));
      bleed(ctx, brush, width / 2, height / 2, 2120 * progress(wash, 680, 1260));
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(art, 0, 0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.drawImage(sketch, 0, 0);
    }
    if (time < DURATION) requestAnimationFrame(frame);
    else dialog.dispatchEvent(new Event('moon-painted'));
  }
  requestAnimationFrame(frame);
}
