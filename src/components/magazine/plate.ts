// 按原画半尺寸标注。实心区保留原色，外圈只从纸色中分离碎发和飘带。
const wide = {
  width: 836,
  height: 470,
  ink: [32, 102, 418, 255],
  fringe:
    'M480 193L522 151Q510 95 555 93Q600 8 700 36L785 152L779 200L815 243L772 251L836 301V470H250L165 418L230 353L414 317L487 264L540 220L489 233L516 202Z',
  body: 'M534 123Q537 96 560 107C590 39 655 26 672 44Q705 35 735 99L751 150Q779 145 768 185L749 199L754 246Q775 269 763 378L750 421L719 446L740 470H456L476 448L512 369Q515 284 572 276L590 276L609 257L616 241L605 217L582 190L563 215L581 172L553 151Z',
};
const tall = {
  width: 470,
  height: 835,
  ink: [70, 42, 411, 176],
  fringe:
    'M39 460L110 410L105 352L144 329Q245 205 333 258L401 380L437 405L430 469L469 512L435 545L470 585V764L371 835H80L0 735V586L110 490L55 503L87 465Z',
  body: 'M116 369Q117 331 150 347C155 303 251 224 298 265Q353 250 397 403Q426 381 425 438L399 469L380 514Q415 565 417 650L402 709Q360 739 315 802L323 835H132L97 759L76 709L85 637Q98 576 181 571L218 534L220 504L207 467L171 446L152 399L124 408Z',
};

/** 以原图分辨率合成空景和 Anima 原稿，避免脸部经过插值或调色。 */
export function composeNight(sky: HTMLImageElement, original: HTMLImageElement) {
  const plate = document.createElement('canvas');
  plate.width = original.naturalWidth;
  plate.height = original.naturalHeight;
  const ctx = plate.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height, ink, fringe, body } = plate.height > plate.width ? tall : wide;
  ctx.scale(plate.width / width, plate.height / height);
  ctx.drawImage(original, 0, 0, width, height);
  const layer = ctx.getImageData(0, 0, plate.width, plate.height);
  const pixels = layer.data;
  for (let y = 0; y < plate.height; y++) {
    const v = (y * height) / plate.height;
    for (let x = 0; x < plate.width; x++) {
      const u = (x * width) / plate.width;
      const i = (y * plate.width + x) * 4;
      const paper = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
      if (u > ink[0] && u < ink[2] && v > ink[1] && v < ink[3]) {
        // 只提取原签名的墨迹，不带入纸张和花瓣。
        pixels[i + 3] = (202 - pixels[i]) * 4;
        pixels[i] = 255;
        pixels[i + 1] = 217;
        pixels[i + 2] = 157;
      } else {
        pixels[i + 3] = (189 - paper) * 3.9;
      }
    }
  }
  ctx.putImageData(layer, 0, 0);
  ctx.save();
  const mask = new Path2D(fringe);
  mask.rect(ink[0], ink[1], ink[2] - ink[0], ink[3] - ink[1]);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fill(mask);
  // 只截取无底色的签名，避免宽笔刷提前擦出夜景。
  const signature = document.createElement('canvas');
  signature.width = Math.ceil((plate.width * ink[2]) / width);
  signature.height = Math.ceil((plate.height * ink[3]) / height);
  signature.getContext('2d')?.drawImage(plate, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  if (height > width) {
    // 竖稿的签名位于正上方，只延展空天，月牙落到签名与发顶之间。
    const horizon = 140;
    const offset = 100;
    ctx.drawImage(sky, 0, 0, sky.width, horizon, 0, 0, width, horizon / 2 + offset);
    ctx.drawImage(sky, 0, horizon, sky.width, sky.height - horizon, 0, horizon / 2 + offset, width, height - horizon / 2);
  } else {
    ctx.drawImage(sky, 0, 0, width, height);
  }
  ctx.restore();
  ctx.clip(new Path2D(body));
  ctx.drawImage(original, 0, 0, width, height);
  return { art: plate, signature };
}
