/// <reference lib="dom" />
/**
 * The shared piece's media code (shyden-labs/shydesk#21), imported from ShyDesk
 * on the first file a customer picks, so a form with no attachments stays small.
 * Photos and videos shrink in the browser. The video library, Mediabunny
 * (MPL-2.0, unmodified, source at https://github.com/Vanilagy/mediabunny), loads
 * on the first video only, being far bigger than everything else here.
 *
 * A plain module, typed with JSDoc and checked by `tsc`, so it ships as written.
 */

const FAILED = 'The file could not be uploaded. Try again.';
const THUMBNAIL_EDGE = 320;
/** A browser that never reports on a file gets no answer, not an endless wait. */
const MEDIA_WAIT_MS = 5000;
/** A video no browser will finish shrinking in time is sent as it is. */
const VIDEO_WAIT_MS = 120_000;
const AUDIO_BITRATE = 128_000;
/** Enough of the video to tell its frame rate without reading all of it. */
const PACKETS_TO_MEASURE = 100;

/** The size a photo is sent at: long edge at most 2560 px, shape kept, never bigger. */
export function planImage(/** @type {number} */ w, /** @type {number} */ h) {
  const scale = Math.min(1, 2560 / Math.max(w, h));
  return { w: Math.round(w * scale), h: Math.round(h * scale), quality: 0.85 };
}

const even = (/** @type {number} */ n) => Math.floor(n / 2) * 2;

/** The size a video is sent at: long edge at most 1920 px, even, at most 30 fps, never bigger. */
export function planVideo(/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ fps) {
  const scale = Math.min(1, 1920 / Math.max(w, h));
  return { w: even(w * scale), h: even(h * scale), fps: Math.min(30, fps), bitrate: 5_000_000 };
}

/**
 * @param {Blob} original
 * @param {Blob | null} compressed
 * @returns {Blob}
 */
export function pickSmaller(original, compressed) {
  return compressed !== null && compressed.size < original.size ? compressed : original;
}

/**
 * How a file of this type goes to the server, which keeps only JPEG, WebP and
 * MP4. Any other photo the browser can draw is converted. A QuickTime video,
 * as iPhones record, shares MP4's container. Null: this type cannot be sent.
 * @param {string} type
 * @returns {{ kind: 'image' | 'video', mime: string, mustConvert: boolean } | null}
 */
export function uploadShape(type) {
  if (type === 'image/jpeg' || type === 'image/webp') return { kind: 'image', mime: type, mustConvert: false };
  if (type.startsWith('image/')) return { kind: 'image', mime: 'image/jpeg', mustConvert: true };
  if (type === 'video/mp4' || type === 'video/quicktime') return { kind: 'video', mime: 'video/mp4', mustConvert: false };
  return null;
}

export const kilobytes = (/** @type {number} */ bytes) => Math.ceil(bytes / 1000);

/**
 * @param {CanvasImageSource} source
 * @param {number} w
 * @param {number} h
 * @param {number} quality
 * @returns {Promise<Blob | null>}
 */
function jpegOf(source, w, h, quality) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  // A software canvas: Safari with no usable GPU gives a default canvas no pixels, so no JPEG (measured, shyden-labs/shydesk#21).
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return Promise.resolve(null);
  context.drawImage(source, 0, 0, w, h);
  return new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
}

/**
 * The photo as a JPEG at its planned size, or null if this browser cannot draw it.
 * @param {Blob} file
 * @returns {Promise<Blob | null>}
 */
export async function shrinkImage(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const { w, h, quality } = planImage(bitmap.width, bitmap.height);
    return await jpegOf(bitmap, w, h, quality);
  } catch {
    return null;
  }
}

/**
 * What this file uses of the video library, written out because the package's
 * own types clash with TypeScript's DOM types. The e2e suite proves the real one.
 * @typedef {{
 *   ALL_FORMATS: unknown,
 *   BlobSource: new (blob: Blob) => unknown,
 *   BufferTarget: new () => { buffer: ArrayBuffer | null },
 *   Conversion: { init(options: object): Promise<{ isValid: boolean, discardedTracks: { reason: string }[], execute(): Promise<void>, cancel(): Promise<void> }> },
 *   Input: new (options: { source: unknown, formats: unknown }) => {
 *     getPrimaryVideoTrack(): Promise<{
 *       getDisplayWidth(): Promise<number>,
 *       getDisplayHeight(): Promise<number>,
 *       computePacketStats(packets: number): Promise<{ averagePacketRate: number }>,
 *     } | null>,
 *   },
 *   Mp4OutputFormat: new () => unknown,
 *   Output: new (options: { format: unknown, target: unknown }) => unknown,
 *   VideoSample: VideoSampleClass,
 *   registerVideoSampleTransformer(transformer: (sample: Frame, box: FrameBox) => unknown): void,
 * }} VideoTools
 */

/**
 * A decoded frame, as the video library hands it over.
 * @typedef {{
 *   displayWidth: number,
 *   displayHeight: number,
 *   rotation: number,
 *   flip: boolean,
 *   timestamp: number,
 *   duration: number,
 *   draw(context: object, dx: number, dy: number, dWidth: number, dHeight: number): void,
 * }} Frame
 */

/**
 * What the library asks a frame to become.
 * @typedef {{
 *   width: number,
 *   height: number,
 *   fit: 'fill' | 'contain' | 'cover',
 *   rotation: number,
 *   flip: boolean,
 *   crop: { left: number, top: number, width: number, height: number },
 * }} FrameBox
 */

/** @typedef {new (data: unknown, init: { timestamp: number, duration: number, rotation: number, flip: boolean }) => unknown} VideoSampleClass */

/**
 * @typedef {{ fillStyle: string | CanvasGradient | CanvasPattern, fillRect(x: number, y: number, w: number, h: number): void }} DrawingContext
 * @typedef {(w: number, h: number) => { canvas: unknown, context: DrawingContext } | null} CanvasMaker
 */

/**
 * A canvas whose pixels live in memory: Safari with no usable GPU gives a default
 * canvas no pixels, so no frame can be made from it (measured, shyden-labs/shydesk#88).
 * @type {CanvasMaker}
 */
function softwareCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return context === null ? null : { canvas, context };
}

/**
 * Resizes each frame on a software canvas instead of the video library's own, which
 * is GPU-backed. It takes only what the planned shrink asks for: the whole frame,
 * turned and flipped as it is shown, filled or contained in the box. Anything else
 * gives null, which leaves the frame to the library.
 * @param {VideoSampleClass} VideoSample
 * @param {CanvasMaker} [makeCanvas]
 */
export function softwareResizer(VideoSample, makeCanvas = softwareCanvas) {
  /** @type {{ canvas: unknown, context: DrawingContext, w: number, h: number } | null} */
  let held = null;
  return (/** @type {Frame} */ sample, /** @type {FrameBox} */ box) => {
    const { crop } = box;
    const whole = crop.left === 0 && crop.top === 0 && crop.width === sample.displayWidth && crop.height === sample.displayHeight;
    if (!whole || box.fit === 'cover' || box.rotation !== sample.rotation || box.flip !== sample.flip) return null;
    if (held?.w !== box.width || held.h !== box.height) {
      const made = makeCanvas(box.width, box.height);
      if (made === null) return null;
      held = { ...made, w: box.width, h: box.height };
    }
    const { canvas, context } = held;
    let w = box.width;
    let h = box.height;
    if (box.fit === 'contain') {
      // The edge that meets the box is set exactly, so no float error leaves a sliver or draws past it.
      if (box.width * sample.displayHeight > box.height * sample.displayWidth) {
        w = (sample.displayWidth * box.height) / sample.displayHeight;
      } else {
        h = (sample.displayHeight * box.width) / sample.displayWidth;
      }
    }
    context.fillStyle = 'black';
    context.fillRect(0, 0, box.width, box.height);
    sample.draw(context, (box.width - w) / 2, (box.height - h) / 2, w, h);
    return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration, rotation: 0, flip: false });
  };
}

/** Where the video library is: beside this file, wherever it was imported from, built from the pinned package (scripts/build-api-docs.ts). */
export function videoToolsUrl() {
  return new URL('embed-video.js', import.meta.url).href;
}

/** @returns {Promise<VideoTools>} */
function loadVideoTools() {
  return /** @type {Promise<VideoTools>} */ (import(/* @vite-ignore */ videoToolsUrl()));
}

/**
 * Says in the console why a video goes unshrunk (shyden-labs/shydesk#420): the step and the reason only.
 * @param {string} step
 * @param {string} reason
 * @returns {null}
 */
function unshrunk(step, reason) {
  console.warn(`ShyDesk sends this video as it is, not shrunk. ${step}: ${reason}`);
  return null;
}

/**
 * The video as an MP4 at its planned size, or null if this browser cannot make
 * one with its sound, or takes too long: the original is sent instead.
 * @param {Blob} file
 * @param {() => Promise<VideoTools>} [load]
 * @returns {Promise<Blob | null>}
 */
export async function shrinkVideo(file, load = loadVideoTools) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let step = 'loading the video tools';
  try {
    const tools = await load();
    step = 'reading the video';
    const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } = tools;
    tools.registerVideoSampleTransformer(softwareResizer(tools.VideoSample));
    const track = await new Input({ source: new BlobSource(file), formats: ALL_FORMATS }).getPrimaryVideoTrack();
    if (track === null) return unshrunk(step, 'it has no video track');
    const { averagePacketRate } = await track.computePacketStats(PACKETS_TO_MEASURE);
    const plan = planVideo(await track.getDisplayWidth(), await track.getDisplayHeight(), averagePacketRate);
    let lost = '';
    // AAC at the planned rate, or the sound as it is where this browser cannot encode AAC (Firefox).
    for (const audio of [{ codec: 'aac', bitrate: AUDIO_BITRATE }, { codec: 'aac' }]) {
      step = 'planning the video';
      const target = new BufferTarget();
      const conversion = await Conversion.init({
        input: new Input({ source: new BlobSource(file), formats: ALL_FORMATS }),
        output: new Output({ format: new Mp4OutputFormat(), target }),
        video: {
          width: plan.w,
          height: plan.h,
          fit: 'contain',
          frameRate: plan.fps,
          codec: 'avc',
          bitrate: plan.bitrate,
          forceTranscode: true,
        },
        audio,
        showWarnings: false,
      });
      lost = conversion.discardedTracks.map((discarded) => discarded.reason).join(', ');
      if (!conversion.isValid || lost !== '') continue;
      step = 'encoding the video';
      const stopped = new Promise((_, reject) => {
        timer = setTimeout(() => {
          void conversion.cancel();
          reject(new Error('the video took too long to shrink'));
        }, VIDEO_WAIT_MS);
      });
      await Promise.race([conversion.execute(), stopped]);
      return target.buffer === null ? unshrunk(step, 'it gave no bytes') : new Blob([target.buffer], { type: 'video/mp4' });
    }
    return unshrunk(step, lost || 'this browser cannot make it');
  } catch (error) {
    return unshrunk(step, String(error));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `use` on a video element holding the file, once `event` has fired; null
 * if the browser reports an error or nothing within MEDIA_WAIT_MS.
 * @template T
 * @param {Blob} file
 * @param {string} event
 * @param {(video: HTMLVideoElement) => T | Promise<T>} use
 * @returns {Promise<T | null>}
 */
async function withVideo(file, event, use) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    /** @type {boolean} */
    const ready = await new Promise((/** @type {(value: boolean) => void} */ resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, MEDIA_WAIT_MS);
      video.addEventListener(event, () => {
        resolve(true);
      });
      video.addEventListener('error', () => {
        resolve(false);
      });
      video.src = url;
    });
    return ready ? await use(video) : null;
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
}

/**
 * The video's length in seconds, or null if the browser cannot tell: the server still checks.
 * @param {Blob} file
 * @returns {Promise<number | null>}
 */
export function videoSeconds(file) {
  return withVideo(file, 'loadedmetadata', (video) => (Number.isFinite(video.duration) ? video.duration : null));
}

/**
 * A small JPEG preview: the photo, or the video's first frame. Null if it cannot be made.
 * @param {Blob} file
 * @param {'image' | 'video'} kind
 * @returns {Promise<Blob | null>}
 */
export async function thumbnailOf(file, kind) {
  const fit = (/** @type {number} */ w, /** @type {number} */ h) => {
    const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
  };
  try {
    if (kind === 'image') {
      const bitmap = await createImageBitmap(file);
      const { w, h } = fit(bitmap.width, bitmap.height);
      return await jpegOf(bitmap, w, h, 0.8);
    }
    return await withVideo(file, 'loadeddata', (video) => {
      const { w, h } = fit(video.videoWidth, video.videoHeight);
      return jpegOf(video, w, h, 0.8);
    });
  } catch {
    return null;
  }
}

/**
 * The answer's JSON, or throws the server's own reason, or plain words if it gave none.
 * @param {Response} response
 * @returns {Promise<Record<string, unknown>>}
 */
async function answerOf(response) {
  /** @type {Record<string, unknown>} */
  let body;
  try {
    const raw = /** @type {unknown} */ (await response.json());
    body = /** @type {Record<string, unknown>} */ (raw);
  } catch {
    throw new Error(FAILED);
  }
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : FAILED);
  return body;
}

/**
 * Sends one file straight to ShyDesk, one part at a time.
 * @param {{ host: string, product: string, file: Blob, kind: string, mime: string, thumbnail: Blob | null, fetcher?: typeof fetch, onProgress?: (done: number) => void }} upload
 * @returns {Promise<{ id: string, bytes: number }>}
 */
export async function uploadAttachment({ host, product, file, kind, mime, thumbnail, fetcher = fetch, onProgress }) {
  const url = (/** @type {string} */ path) => `${host}/support-api/uploads${path}?product=${encodeURIComponent(product)}`;
  /** A request that cannot connect throws the browser's own words, which mean nothing to a customer. */
  const ask = async (/** @type {string} */ address, /** @type {RequestInit} */ init) => {
    try {
      return await fetcher(address, init);
    } catch {
      throw new Error(FAILED);
    }
  };
  const started = await answerOf(
    await ask(url(''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, mime, bytes: file.size }),
    }),
  );
  const { id, partSize, parts: count, thumbId } = /** @type {{ id: string, partSize: number, parts: number, thumbId: string }} */ (started);
  /** @type {{ n: number, etag: unknown }[]} */
  const parts = [];
  // Parts go one at a time on purpose: progress reads in order and only one part is in memory (shyden-labs/shydesk#185).
  // Each part's step starts the next, so no loop awaits (shyden-labs/shydesk#291).
  /** @param {number} n */
  const sendFrom = async (n) => {
    if (n > count) return;
    const end = Math.min(n * partSize, file.size);
    const body = file.slice((n - 1) * partSize, end);
    const sent = await answerOf(await ask(url(`/${id}/parts/${String(n)}`), { method: 'PUT', body }));
    parts.push({ n, etag: sent.etag });
    onProgress?.(end / file.size);
    await sendFrom(n + 1);
  };
  await sendFrom(1);
  await answerOf(
    await ask(url(`/${id}/complete`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts }),
    }),
  );
  if (thumbnail !== null) {
    // Only a preview: the desk shows a plain icon without one, so the file still counts as sent.
    await fetcher(url(`/${thumbId}`), { method: 'PUT', body: thumbnail }).catch(() => null);
  }
  return { id, bytes: file.size };
}
