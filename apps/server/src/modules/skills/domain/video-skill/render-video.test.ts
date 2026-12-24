import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VIDEO_SKILL } from './video-skill';

const SCRIPT_PATH = path.join(import.meta.dirname, 'render-video.skill.mjs');
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'aiteam-video-test-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

function render(video: object): Promise<{ exitCode: number; output: string }> {
  writeFileSync(path.join(folder, 'video.json'), JSON.stringify(video));
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [SCRIPT_PATH, path.join(folder, 'video.json'), path.join(folder, 'out', 'video.mp4')],
      (error, stdout, stderr) =>
        resolve({ exitCode: error === null ? 0 : 1, output: stdout + stderr }),
    );
  });
}

describe('the video skill', () => {
  it('ships its script', () => {
    expect(VIDEO_SKILL.files?.[0]?.text).toContain('#!/usr/bin/env node');
  });

  it.each([
    [{ scenes: [] }, 'ít nhất một cảnh'],
    [{ scenes: [{ html: 'khong-co.html' }] }, 'Cảnh 1: không có file khong-co.html'],
    [{ width: 1921, scenes: [{ html: 'a.html' }] }, 'số chẵn'],
  ])('explains a wrong video.json (%j)', async (video, message) => {
    const { exitCode, output } = await render(video);
    expect([exitCode, output]).toEqual([1, expect.stringContaining(message)]);
  });
});

const hasFfmpeg = spawnSync('ffprobe', ['-version'], { windowsHide: true }).status === 0;
const hasBrowser = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].some((candidate) => existsSync(candidate));

// Real browser and ffmpeg: only where both are installed.
describe.runIf(hasFfmpeg && hasBrowser)('rendering a video', { timeout: 60_000 }, () => {
  it('renders the scenes, reuses the unchanged ones and names a broken file', async () => {
    const page = (color: string) =>
      `<!doctype html><!-- ${folder} --><body style="margin:0;background:${color}"><style>
        p{animation:a 1s linear both}@keyframes a{from{opacity:0}}</style><p>x</p>`;
    const logo = path.join(folder, 'chung', 'logo.svg');
    const drawLogo = (color: string) =>
      writeFileSync(
        logo,
        `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path fill="${color}" d="M0 0h9v9z"/></svg>`,
      );
    mkdirSync(path.dirname(logo));
    drawLogo('red');
    writeFileSync(path.join(folder, 'a.html'), page('#0a0'));
    writeFileSync(path.join(folder, 'b.html'), `${page('#00a')}<img src="chung/logo.svg">`);
    const video = {
      width: 320,
      height: 180,
      fps: 10,
      scenes: [
        { html: 'a.html', seconds: 1 },
        { html: 'b.html', seconds: 0.5 },
      ],
    };
    const first = await render(video);
    expect(first.output).toContain('XONG');
    expect(existsSync(path.join(folder, 'out', 'xem-nhanh.jpg'))).toBe(true);
    const probe = spawnSync(
      'ffprobe',
      [
        ...['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height'],
        ...['-of', 'json', path.join(folder, 'out', 'video.mp4')],
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const { streams, format } = JSON.parse(probe.stdout) as {
      streams: object[];
      format: { duration: string };
    };
    expect(streams).toMatchObject([
      { codec_name: 'h264', width: 320, height: 180 },
      { codec_name: 'aac' },
    ]);
    expect(Math.abs(Number(format.duration) - 1.5)).toBeLessThan(0.2);

    // Another picture under the same name: only the scene that shows it is rendered again.
    drawLogo('blue');
    const redrawn = await render(video);
    expect(redrawn.output).toContain('Cảnh 1: dùng lại');
    expect(redrawn.output).toMatch(/Cảnh 2: .*dựng mất/);

    writeFileSync(path.join(folder, 'b.html'), `${page('#a00')}<img src="thieu.png">`);
    const second = await render(video);
    expect(second.output).toContain('Cảnh 1: dùng lại');
    expect(second.output).toMatch(/Cảnh 2 \(b\.html\): không tải được .*thieu\.png/);
    expect(second.exitCode).toBe(1);
  });
});
