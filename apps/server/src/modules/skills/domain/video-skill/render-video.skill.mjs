#!/usr/bin/env node
// Renders video.json into an mp4 with the browser and ffmpeg installed on this machine.
//   node render-video.mjs video.json [output.mp4]
// Every scene is an HTML page. Its CSS animations are set to the exact time of each frame, so the
// result does not depend on how fast the machine is. See SKILL.md for the format.
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CACHE_ROOT = path.join(tmpdir(), 'aiteam-video');
const CACHE_DAYS = 7;
const SHEET_NAME = 'xem-nhanh.jpg';
const MAX_SCENES = 60;
const MAX_TOTAL_SECONDS = 20 * 60;
/** Reading speed used when there is no voice. */
const SILENT_CHARACTERS_PER_SECOND = 15;
const PAUSE_AFTER_SPEECH_SECONDS = 0.5;
const CAPTION_LENGTH = 70;

class VideoError extends Error {}

// ---- The description -----------------------------------------------------------------------

function readVideoFile(videoPath) {
  if (videoPath === undefined) throw new VideoError('Cách dùng: node render-video.mjs video.json');
  let video;
  try {
    video = JSON.parse(readFileSync(videoPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new VideoError(`Không đọc được ${videoPath}: ${error.message}`);
  }
  const { width = 1920, height = 1080, fps = 30, language = 'vi-VN', captions = true } = video;
  requireNumber('width', width, 160, 3840);
  requireNumber('height', height, 160, 3840);
  requireNumber('fps', fps, 5, 60);
  if (width % 2 !== 0 || height % 2 !== 0) throw new VideoError('width và height phải là số chẵn');
  if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language)) {
    throw new VideoError('language phải có dạng vi-VN');
  }
  if (!Array.isArray(video.scenes) || video.scenes.length === 0) {
    throw new VideoError('scenes phải là mảng có ít nhất một cảnh');
  }
  if (video.scenes.length > MAX_SCENES) throw new VideoError(`Tối đa ${MAX_SCENES} cảnh`);
  const folder = path.dirname(path.resolve(videoPath));
  const requireFile = (label, relativePath) => {
    const absolutePath = path.resolve(folder, String(relativePath));
    if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
      throw new VideoError(`${label}: không có file ${relativePath}`);
    }
    return absolutePath;
  };
  const scenes = video.scenes.map((scene, index) => {
    const label = `Cảnh ${index + 1}`;
    const { narration = '', seconds = 2 } = scene;
    requireNumber(`${label}: seconds`, seconds, 0.2, 600);
    if (typeof narration !== 'string') throw new VideoError(`${label}: narration phải là chữ`);
    return {
      label,
      htmlPath: requireFile(label, scene.html),
      narration: narration.replace(/\s+/g, ' ').trim(),
      audioPath: scene.audio === undefined ? null : requireFile(label, scene.audio),
      seconds,
    };
  });
  const music =
    video.music === undefined
      ? null
      : { path: requireFile('music', video.music.file), volume: video.music.volume ?? 0.15 };
  if (music !== null) requireNumber('music.volume', music.volume, 0, 1);
  return { width, height, fps, language, captions: captions !== false, scenes, music, folder };
}

function requireNumber(label, value, min, max) {
  if (typeof value !== 'number' || !(value >= min && value <= max)) {
    throw new VideoError(`${label} phải là số từ ${min} đến ${max}`);
  }
}

// ---- Programs of this machine --------------------------------------------------------------

function findBrowser() {
  const { env, platform } = process;
  const candidates =
    platform === 'win32'
      ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
          .filter((root) => root !== undefined)
          .flatMap((root) => [
            path.join(root, 'Google/Chrome/Application/chrome.exe'),
            path.join(root, 'Microsoft/Edge/Application/msedge.exe'),
          ])
      : platform === 'darwin'
        ? ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(
            (name) => `/Applications/${name}.app/Contents/MacOS/${name}`,
          )
        : (env.PATH ?? '')
            .split(path.delimiter)
            .flatMap((directory) =>
              ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map((name) =>
                path.join(directory, name),
              ),
            );
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new VideoError('Máy chưa có Chrome, Edge hoặc Chromium. Người dùng cần cài một cái.');
  }
  return found;
}

function runTool(tool, toolArguments, options = {}) {
  const result = spawnSync(tool, toolArguments, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error?.code === 'ENOENT') {
    throw new VideoError(`Máy chưa có ${tool}. Người dùng cần cài ffmpeg và thêm vào PATH.`);
  }
  if (result.status !== 0) {
    throw new VideoError(`${tool} lỗi: ${(result.stderr ?? '').trim().slice(-800)}`);
  }
  return result.stdout;
}

function measureSeconds(mediaPath) {
  const printed = runTool('ffprobe', [
    ...['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0'],
    mediaPath,
  ]);
  const seconds = Number(printed.trim());
  if (!(seconds > 0)) throw new VideoError(`Không đọc được thời lượng của ${mediaPath}`);
  return seconds;
}

// ---- Voice ---------------------------------------------------------------------------------

/** Exit code 3: no voice for the language. Text and paths come in the environment, never as code. */
const WINDOWS_SPEECH = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media,ContentType=WindowsRuntime]
$voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
  Where-Object { $_.Language -eq $env:SPEECH_LANGUAGE } | Select-Object -First 1
if ($null -eq $voice) { exit 3 }
$synthesizer = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$synthesizer.Voice = $voice
$text = [IO.File]::ReadAllText($env:SPEECH_TEXT, [Text.Encoding]::UTF8)
$asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
$streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream]
$task = $asTask.MakeGenericMethod($streamType).Invoke($null, @($synthesizer.SynthesizeTextToStreamAsync($text)))
$task.Wait()
$source = [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
$target = [IO.File]::Create($env:SPEECH_OUTPUT)
$source.CopyTo($target)
$target.Close()
`;

/** Speaks with a voice of the operating system; null when it has none for the language. */
function speak(text, language, outputBase) {
  const textPath = `${outputBase}.txt`;
  writeFileSync(textPath, text, 'utf8');
  const options = { encoding: 'utf8', windowsHide: true, timeout: 120_000 };
  if (process.platform === 'win32') {
    const outputPath = `${outputBase}.wav`;
    const encoded = Buffer.from(WINDOWS_SPEECH, 'utf16le').toString('base64');
    const { status, stderr } = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        ...options,
        env: {
          ...process.env,
          SPEECH_LANGUAGE: language,
          SPEECH_TEXT: textPath,
          SPEECH_OUTPUT: outputPath,
        },
      },
    );
    if (status === 0) return outputPath;
    if (status !== 3) console.warn(`Giọng đọc Windows lỗi: ${(stderr ?? '').slice(0, 300)}`);
    return null;
  }
  if (process.platform === 'darwin') {
    const outputPath = `${outputBase}.aiff`;
    const voices = spawnSync('say', ['-v', '?'], options).stdout ?? '';
    const line = voices.split('\n').find((row) => row.includes(` ${language.replace('-', '_')} `));
    const voice = /^(.+?)\s+[a-z]{2,3}_[A-Z]{2}\s/.exec(line ?? '')?.[1];
    if (voice === undefined) return null;
    const spoken = spawnSync('say', ['-v', voice, '-o', outputPath, '-f', textPath], options);
    return spoken.status === 0 ? outputPath : null;
  }
  const outputPath = `${outputBase}.wav`;
  const voice = language.split('-')[0].toLowerCase();
  const spoken = spawnSync('espeak-ng', ['-v', voice, '-w', outputPath, '-f', textPath], options);
  return spoken.status === 0 ? outputPath : null;
}

/** Captions with their start time, as long on screen as their share of the text. */
function planCaptions(narration, spokenSeconds) {
  const lines = [''];
  for (const word of narration.split(' ')) {
    const current = lines.at(-1);
    const isFull = current.length + word.length + 1 > CAPTION_LENGTH;
    const endsSentence = /[.!?…]$/.test(current);
    if (current !== '' && (isFull || endsSentence)) lines.push(word);
    else lines[lines.length - 1] = current === '' ? word : `${current} ${word}`;
  }
  const characters = lines.reduce((sum, line) => sum + line.length, 0);
  let start = 0;
  return lines.map((text) => {
    const caption = { text, start };
    start += (text.length / characters) * spokenSeconds;
    return { ...caption, end: start };
  });
}

// ---- Browser (DevTools protocol over a pipe: no port, no library) ---------------------------

async function startBrowser() {
  const profile = mkdtempSync(path.join(tmpdir(), 'aiteam-video-browser-'));
  const child = spawn(
    findBrowser(),
    [
      '--headless=new',
      '--remote-debugging-pipe',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--hide-scrollbars',
      '--mute-audio',
      // With the GPU every screenshot takes a whole second in headless Chrome and Edge.
      '--disable-gpu',
      '--force-color-profile=srgb',
      '--allow-file-access-from-files',
      // Everything a scene shows is a local file: the same input always gives the same video.
      '--host-resolver-rules=MAP * ~NOTFOUND',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  const [, , , requests, answers] = child.stdio;
  const waiting = new Map();
  const listeners = new Set();
  let nextId = 0;
  let buffered = Buffer.alloc(0);
  const failAll = (reason) => {
    for (const { reject } of waiting.values()) reject(new VideoError(reason));
    waiting.clear();
  };
  child.once('error', (error) => failAll(`Không mở được trình duyệt: ${error.message}`));
  child.once('exit', () => failAll('Trình duyệt đã tắt giữa chừng'));
  requests.on('error', () => undefined);
  const pieces = [];
  answers.on('data', (chunk) => {
    let start = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      pieces.push(chunk.subarray(start, end));
      buffered = Buffer.concat(pieces.splice(0));
      start = end + 1;
      const message = JSON.parse(buffered.toString('utf8'));
      if (message.id === undefined) {
        for (const listener of [...listeners]) listener(message);
        continue;
      }
      const request = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error === undefined) request?.resolve(message.result);
      else request?.reject(new VideoError(`Trình duyệt: ${message.error.message}`));
    }
    pieces.push(chunk.subarray(start));
  });
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      waiting.set(nextId, { resolve, reject });
      requests.write(`${JSON.stringify({ id: nextId, method, params, sessionId })}\0`);
    });
  const close = async () => {
    const hasExited = child.exitCode !== null || child.signalCode !== null;
    const exit = hasExited ? Promise.resolve() : once(child, 'exit');
    send('Browser.close').catch(() => undefined);
    const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
    await exit;
    clearTimeout(timer);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A helper process still holds a file: the system cleans its temporary folder.
    }
  };
  return { send, listeners, close };
}

/** Runs in the page: puts everything at one moment. */
const PAGE_SETUP = `(async (captions) => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)));
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8%;right:8%;bottom:6%;z-index:2147483647;text-align:center;pointer-events:none';
  const line = document.createElement('span');
  line.style.cssText = 'display:inline-block;padding:.25em .7em;border-radius:.3em;background:rgba(0,0,0,.72);color:#fff;font:600 4.2vmin/1.35 system-ui,sans-serif';
  box.append(line);
  if (captions.length > 0) document.documentElement.append(box);
  window.__showMoment = async (seconds) => {
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = seconds * 1000;
    }
    const caption = captions.find((one) => seconds >= one.start && seconds < one.end);
    line.textContent = caption?.text ?? '';
    box.style.display = caption === undefined ? 'none' : 'block';
    if (typeof window.renderFrame === 'function') await window.renderFrame(seconds);
  };
})`;

async function openScene(browser, scene, video) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => browser.send(method, params, sessionId);
  const problems = [];
  const requestUrls = new Map();
  let announceLoad;
  const loaded = new Promise((resolve) => (announceLoad = resolve));
  const listener = ({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === 'Page.loadEventFired') announceLoad();
    if (method === 'Network.requestWillBeSent') {
      requestUrls.set(params.requestId, params.request.url);
    }
    if (method === 'Network.loadingFailed') {
      problems.push(`không tải được ${requestUrls.get(params.requestId) ?? 'một file'}`);
    }
    if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      problems.push(`lỗi JavaScript: ${exception?.description ?? text}`);
    }
  };
  browser.listeners.add(listener);
  const evaluate = async (expression) => {
    const answer = await call('Runtime.evaluate', { expression, awaitPromise: true });
    if (answer.exceptionDetails !== undefined) {
      const { exception, text } = answer.exceptionDetails;
      throw new VideoError(`${scene.label}: lỗi JavaScript: ${exception?.description ?? text}`);
    }
  };
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: video.width,
    height: video.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: pathToFileURL(scene.htmlPath).href });
  const timer = setTimeout(announceLoad, 30_000);
  await loaded;
  clearTimeout(timer);
  await evaluate(`${PAGE_SETUP}(${JSON.stringify(scene.captions)})`);
  return {
    async captureFrame(seconds) {
      await evaluate(`window.__showMoment(${seconds})`);
      if (problems.length > 0) {
        throw new VideoError(`${scene.label} (${path.basename(scene.htmlPath)}): ${problems[0]}`);
      }
      const { data: image } = await call('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 92,
        optimizeForSpeed: true,
      });
      return Buffer.from(image, 'base64');
    },
    async close() {
      browser.listeners.delete(listener);
      await browser.send('Target.closeTarget', { targetId });
    },
  };
}

// ---- Scenes --------------------------------------------------------------------------------

async function renderScene(browser, scene, video, files) {
  const frameCount = Math.max(1, Math.round(scene.length * video.fps));
  const partPath = `${files.video}.part.mp4`;
  const encoder = spawn(
    'ffmpeg',
    [
      ...['-y', '-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg'],
      ...['-framerate', String(video.fps), '-i', 'pipe:0'],
      ...(scene.soundPath === null
        ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
        : ['-i', scene.soundPath]),
      ...['-map', '0:v', '-map', '1:a', '-af', 'apad', '-t', String(frameCount / video.fps)],
      ...['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
      ...[
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '19',
        '-video_track_timescale',
        '90000',
      ],
      ...['-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2'],
      partPath,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true },
  );
  let complaint = '';
  encoder.stderr.on('data', (chunk) => (complaint = (complaint + chunk).slice(-800)));
  encoder.stdin.on('error', () => undefined);
  const ended = new Promise((resolve) => {
    encoder.once('error', () => resolve(-1));
    encoder.once('close', resolve);
  });
  let page = null;
  try {
    page = await openScene(browser, scene, video);
    for (let frame = 0; frame < frameCount; frame += 1) {
      const image = await page.captureFrame(frame / video.fps);
      if (frame === Math.floor(frameCount / 2)) writeFileSync(files.still, image);
      if (!encoder.stdin.write(image)) {
        await Promise.race([once(encoder.stdin, 'drain'), ended]);
      }
      if (encoder.exitCode !== null) break;
    }
    encoder.stdin.end();
    if ((await ended) !== 0) throw new VideoError(`ffmpeg lỗi: ${complaint.trim()}`);
  } catch (error) {
    encoder.kill();
    await ended;
    throw error;
  } finally {
    await page?.close().catch(() => undefined);
  }
  // Only a finished scene gets its final name, so an interrupted one is never reused.
  renameSync(partPath, files.video);
}

/** Changes whenever anything the scene may show changes: every file beside its page counts. */
function fingerprintScene(scene, video, folderFingerprint) {
  const sound = scene.audioPath === null ? '' : hashFile(scene.audioPath);
  const { width, height, fps, language, captions } = video;
  return createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .update(JSON.stringify([width, height, fps, language, captions, scene.narration]))
    .update(JSON.stringify([scene.seconds, sound, hashFile(scene.htmlPath), folderFingerprint]))
    .digest('hex')
    .slice(0, 32);
}

const hashFile = (filePath) => createHash('sha256').update(readFileSync(filePath)).digest('hex');

/** Images, styles, fonts… next to the scenes (not the scenes themselves, they count one by one). */
function fingerprintAssets(video) {
  const scenePaths = new Set(video.scenes.map((scene) => scene.htmlPath));
  const folders = new Set(video.scenes.map((scene) => path.dirname(scene.htmlPath)));
  const parts = [];
  const visit = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', SHEET_NAME].includes(entry.name)) continue;
      const entryPath = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (entry.isFile() && !scenePaths.has(entryPath) && !/\.(json|mp4)$/i.test(entry.name)) {
        const { size, mtimeMs } = statSync(entryPath);
        parts.push(`${entryPath}|${size}|${mtimeMs}`);
      }
    }
  };
  for (const folder of folders) visit(folder);
  return createHash('sha256').update(parts.sort().join('\n')).digest('hex');
}

function removeOldCaches() {
  const oldest = Date.now() - CACHE_DAYS * 24 * 60 * 60_000;
  for (const name of readdirSync(CACHE_ROOT)) {
    const filePath = path.join(CACHE_ROOT, name);
    try {
      if (statSync(filePath).mtimeMs < oldest) rmSync(filePath, { recursive: true, force: true });
    } catch {
      // Another render removed or uses it.
    }
  }
}

// ---- Putting it together -------------------------------------------------------------------

function joinScenes(video, sceneFiles, outputPath, workFolder) {
  const listPath = path.join(workFolder, 'list.txt');
  const quote = (filePath) => `file '${filePath.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;
  writeFileSync(listPath, sceneFiles.map((files) => quote(files.video)).join('\n'));
  const joinedPath = path.join(workFolder, 'joined.mp4');
  const input = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listPath];
  const music =
    video.music === null
      ? ['-c', 'copy']
      : [
          ...['-stream_loop', '-1', '-i', video.music.path, '-filter_complex'],
          `[1:a]volume=${video.music.volume}[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]`,
          ...['-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k'],
        ];
  runTool('ffmpeg', [...input, ...music, '-movflags', '+faststart', joinedPath]);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  copyFileSync(joinedPath, outputPath);
}

function buildContactSheet(sceneFiles, sheetPath, workFolder) {
  sceneFiles.forEach((files, index) =>
    copyFileSync(files.still, path.join(workFolder, `still-${String(index).padStart(3, '0')}.jpg`)),
  );
  const columns = Math.min(3, sceneFiles.length);
  const rows = Math.ceil(sceneFiles.length / columns);
  runTool('ffmpeg', [
    ...['-y', '-v', 'error', '-i', path.join(workFolder, 'still-%03d.jpg')],
    ...['-vf', `scale=480:-2,tile=${columns}x${rows}:padding=8`, '-frames:v', '1', sheetPath],
  ]);
}

async function main() {
  const video = readVideoFile(process.argv[2]);
  const outputPath = path.resolve(process.argv[3] ?? '.aiteam-outbox/video.mp4');
  runTool('ffmpeg', ['-version']);
  mkdirSync(CACHE_ROOT, { recursive: true });
  removeOldCaches();
  const workFolder = mkdtempSync(path.join(CACHE_ROOT, 'work-'));
  let browser = null;
  try {
    let hasVoice = true;
    for (const [index, scene] of video.scenes.entries()) {
      scene.soundPath = scene.audioPath;
      if (scene.audioPath === null && scene.narration !== '' && hasVoice) {
        const outputBase = path.join(workFolder, `voice-${index}`);
        scene.soundPath = speak(scene.narration, video.language, outputBase);
        if (scene.soundPath === null) {
          hasVoice = false;
          console.warn(
            `CẢNH BÁO: máy không có giọng đọc ${video.language}, video chỉ có phụ đề. ` +
              'Ghi điều này vào báo cáo. Người dùng có thể thêm giọng trong cài đặt của hệ điều hành.',
          );
        }
      }
      const spokenSeconds =
        scene.soundPath === null
          ? scene.narration.length / SILENT_CHARACTERS_PER_SECOND
          : measureSeconds(scene.soundPath);
      scene.length = Math.max(
        scene.seconds,
        spokenSeconds === 0 ? 0 : spokenSeconds + PAUSE_AFTER_SPEECH_SECONDS,
      );
      scene.captions =
        video.captions && scene.narration !== ''
          ? planCaptions(scene.narration, spokenSeconds)
          : [];
    }
    const totalSeconds = video.scenes.reduce((sum, scene) => sum + scene.length, 0);
    if (totalSeconds > MAX_TOTAL_SECONDS) {
      throw new VideoError(
        `Video dài ${Math.round(totalSeconds)} giây, tối đa ${MAX_TOTAL_SECONDS}`,
      );
    }

    const assets = fingerprintAssets(video);
    const sceneFiles = [];
    for (const scene of video.scenes) {
      const fingerprint = fingerprintScene(scene, video, assets);
      // Another voice (one was installed since) is another scene.
      const base = path.join(CACHE_ROOT, `${fingerprint}-${scene.soundPath === null ? 0 : 1}`);
      const files = { video: `${base}.mp4`, still: `${base}.jpg` };
      sceneFiles.push(files);
      if (existsSync(files.video) && existsSync(files.still)) {
        console.log(`${scene.label}: dùng lại, ${scene.length.toFixed(1)} giây`);
        continue;
      }
      const startedAt = Date.now();
      browser ??= await startBrowser();
      await renderScene(browser, scene, video, files);
      const spent = ((Date.now() - startedAt) / 1000).toFixed(0);
      console.log(`${scene.label}: ${scene.length.toFixed(1)} giây, dựng mất ${spent} giây`);
    }
    joinScenes(video, sceneFiles, outputPath, workFolder);
    const sheetPath = path.join(path.dirname(outputPath), SHEET_NAME);
    buildContactSheet(sceneFiles, sheetPath, workFolder);
    const megabytes = (statSync(outputPath).size / 1024 / 1024).toFixed(1);
    console.log(
      `XONG: ${outputPath} (${measureSeconds(outputPath).toFixed(1)} giây, ${megabytes} MB)\nẢnh xem nhanh: ${sheetPath}`,
    );
  } finally {
    await browser?.close();
    rmSync(workFolder, { recursive: true, force: true, maxRetries: 5 });
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof VideoError ? `LỖI: ${error.message}` : error);
  process.exitCode = 1;
}
