// 坐标取自两张独立画稿的原始像素。用笔尖路径逐段显影，不用字体替换画上的金箔。
const horizontal = [
  'M209 295C62 359 151 183 252 244C304 271 261 371 310 355',
  'M491 211C356 193 277 503 129 490C58 474 130 370 235 422Q478 544 564 484Q763 443 728 503',
  'M411 311L392 321M391 340Q295 485 415 390Q581 159 490 295Q343 497 487 393Q584 309 505 348Q427 459 555 409L606 339L564 418Q727 243 632 397Q619 450 697 387Q810 288 758 365Q666 476 715 373Q820 280 770 391Q741 465 825 376',
  'M1167 13C936 4 807 220 960 344',
];
const vertical = [
  'M236 177C81 234 183 58 290 126Q318 146 338 235',
  'M527 94C403 84 314 390 159 351C55 288 226 233 309 298Q474 386 628 345Q784 303 783 369',
  'M449 187L430 200M423 214Q321 386 482 233Q611 64 524 166Q356 376 534 257Q638 155 526 245Q461 350 647 222L601 290Q758 129 674 272Q653 335 761 219Q860 178 782 257Q688 369 735 242Q837 156 806 253Q778 331 869 239',
  'M411 371C123 342 11 602 167 745',
];

const DURATION = 3050;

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

/** 分别从眼睛、花枝和远山落色，沿画稿方向扩大湿边。 */
function bleed(ctx: CanvasRenderingContext2D, brush: HTMLCanvasElement, x: number, y: number, r: number) {
  if (r > 0) ctx.drawImage(brush, x - r, y - r, 2 * r, 2 * r);
}

/** 复用启动框的中断、超时和收尾。只在深色封面首访加载对应朝向的画稿。 */
export async function paintMoon(dialog: HTMLDialogElement, src: string) {
  const art = new Image();
  art.src = src;
  try {
    await art.decode();
  } catch {
    dialog.dispatchEvent(new Event('moon-error'));
    return;
  }
  const paper = dialog.querySelector('span');
  if (!paper || !dialog.open) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    dialog.dispatchEvent(new Event('moon-error'));
    return;
  }
  const width = art.naturalWidth;
  const height = art.naturalHeight;
  const portrait = height > width;
  const scale = Math.min(1, (paper.clientWidth * devicePixelRatio) / width);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  paper.replaceChildren(canvas);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const paths = (portrait ? vertical : horizontal).map((d, index) => {
    const guide = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    guide.setAttribute('d', d);
    return {
      line: new Path2D(d),
      length: guide.getTotalLength(),
      start: [0, 250, 680, 840][index],
      duration: [400, 760, 920, 940][index],
      size: [52, 43, 78, 104][index],
    };
  });
  dialog.classList.add('drawing');
  const brush = pigment();
  const start = performance.now();

  /** 在同一画布内先绘制笔触透明度，再将夜稿限制在已落笔区域。 */
  function frame(now: number) {
    if (!dialog.open || !canvas.isConnected || !ctx) return;
    const time = now - start;
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    for (const stroke of paths) {
      const amount = progress(time, stroke.start, stroke.duration);
      if (!amount) continue;
      ctx.lineWidth = stroke.size;
      ctx.setLineDash([amount * stroke.length, stroke.length + 1]);
      ctx.stroke(stroke.line);
    }
    bleed(ctx, brush, portrait ? 452 : 1250, portrait ? 745 : 316, 730 * progress(time, 700, 1610));
    bleed(ctx, brush, portrait ? 197 : 308, portrait ? 1490 : 820, 895 * progress(time, 1120, 1590));
    bleed(ctx, brush, portrait ? 810 : 105, portrait ? 1240 : 50, 660 * progress(time, 1450, 1330));
    bleed(ctx, brush, width / 2, height / 2, 2120 * progress(time, 1580, 1460));
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(art, 0, 0, width, height);
    if (time < DURATION) requestAnimationFrame(frame);
    else dialog.dispatchEvent(new Event('moon-painted'));
  }
  requestAnimationFrame(frame);
}
