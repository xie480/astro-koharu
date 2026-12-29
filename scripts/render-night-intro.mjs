import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';
import ts from 'typescript';

// Offline asset renderer: the actual approved illustration and drawing code are reused.
// Run from the project root with Chrome and FFmpeg installed; no network is required.
const root = process.cwd();
const intro = path.join(root, 'public', 'intro');
const modules = new Set(['moon', 'plate', 'sketch']);
const artwork = new Set(['moon-landscape.webp', 'moon-portrait.webp']);
const html = '<!doctype html><dialog open><span></span></dialog>';
const server = createServer(async (req, res) => {
  try {
    const name = new URL(req.url, 'http://localhost').pathname;
    if (name === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
    const module = name.slice(1).replace(/\.js$/, '');
    if (modules.has(module)) {
      const source = await readFile(path.join(root, 'src/components/magazine', `${module}.ts`), 'utf8');
      const result = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      });
      return res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(result.outputText);
    }
    const base = name.split('/').pop();
    if (artwork.has(base))
      return res
        .writeHead(200, { 'Content-Type': 'image/webp' })
        .end(await readFile(path.join(root, 'src/assets/magazine', base)));
    if (/^\/intro\/(?:landscape|portrait)\.(svg|webp)$/.test(name)) {
      return res
        .writeHead(200, { 'Content-Type': name.endsWith('.svg') ? 'image/svg+xml' : 'image/webp' })
        .end(await readFile(path.join(intro, base)));
    }
    res.writeHead(404).end();
  } catch (error) {
    console.error(error);
    res.writeHead(500).end();
  }
});

const spawnEncoder = (file) => {
  const encoder = spawn(
    process.env.FFMPEG || 'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      '60',
      '-vcodec',
      'mjpeg',
      '-i',
      'pipe:0',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
      '-an',
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuv420p',
      '-b:v',
      '0',
      '-crf',
      '35',
      '-deadline',
      'good',
      '-cpu-used',
      '4',
      '-row-mt',
      '1',
      file,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  );
  const exited = once(encoder, 'exit');
  return { encoder, exited };
};

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const orientation of ['landscape', 'portrait']) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const images = await page.evaluate(async (orientation) => {
      const [{ composeNight }, { paintMoon }] = await Promise.all([import('/plate'), import('/moon')]);
      const sky = new Image(),
        original = new Image();
      sky.src = `/moon-${orientation}.webp`;
      original.src = `/intro/${orientation}.webp`;
      await Promise.all([sky.decode(), original.decode()]);
      const plate = composeNight(sky, original);
      if (!plate) throw new Error('Missing composite');
      // The paper color must be identical to the browser's letterbox.
      const out = document.createElement('canvas');
      out.width = plate.art.width;
      out.height = plate.art.height;
      const paint = out.getContext('2d');
      const composite = (art) => {
        paint.fillStyle = '#171628';
        paint.fillRect(0, 0, out.width, out.height);
        paint.drawImage(art, 0, 0);
      };
      composite(plate.art);
      const final = out.toDataURL('image/webp', 0.94);
      if (orientation === 'portrait') return { final };
      let now = 0,
        queued = [];
      Object.defineProperty(performance, 'now', { value: () => now, configurable: true });
      window.requestAnimationFrame = (callback) => {
        queued.push(callback);
        return queued.length;
      };
      const dialog = document.querySelector('dialog');
      await paintMoon(dialog, sky.src);
      const canvas = dialog.querySelector('canvas');
      if (!canvas) throw new Error('Missing canvas');
      let finished = false;
      dialog.addEventListener('moon-painted', () => {
        finished = true;
      });
      // Compress the approved 5.57s drawing into 139 frames (2.317s). Step the
      // original timeline at 60fps to preserve its dry-stroke accumulation.
      window.renderNightFrame = (frame) => {
        const target = (frame * 5570) / 138;
        while (now < target && queued.length) {
          now = Math.min(target, now + 1000 / 60);
          const callbacks = queued;
          queued = [];
          for (const callback of callbacks) callback(now);
        }
        if (frame === 138 && !finished) {
          now += 1000 / 60;
          const callbacks = queued;
          queued = [];
          for (const callback of callbacks) callback(now);
        }
        if (frame === 138 && !finished) throw new Error('Final painting did not complete');
        composite(canvas);
        return out.toDataURL('image/jpeg', 0.94).split(',')[1];
      };
      return { final };
    }, orientation);
    await writeFile(path.join(intro, `moon-${orientation}.webp`), Buffer.from(images.final.split(',')[1], 'base64'));
    // Slow/unsupported video uses the same original timed paths in warm moonlight
    // and the prerendered independent night composition as the color layer.
    const original = await readFile(path.join(intro, `${orientation}.svg`), 'utf8');
    const sketch = original.replaceAll('#573639', '#f4d5b0');
    if (sketch === original) throw new Error('Missing original ink color');
    await writeFile(path.join(intro, `moon-${orientation}.svg`), sketch);
    if (orientation === 'landscape') {
      const { encoder, exited } = spawnEncoder(path.join(intro, 'moon-landscape.webm'));
      for (let frame = 0; frame < 139; frame++) {
        const encoded = await page.evaluate((frame) => window.renderNightFrame(frame), frame);
        if (!encoder.stdin.write(Buffer.from(encoded, 'base64'))) await once(encoder.stdin, 'drain');
      }
      encoder.stdin.end();
      const [code] = await exited;
      if (code !== 0) throw new Error(`FFmpeg failed: ${code}`);
    }
    await page.close();
    console.log(`Rendered ${orientation}`);
  }
} finally {
  await browser.close();
  server.close();
}
