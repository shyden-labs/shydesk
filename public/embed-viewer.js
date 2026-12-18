/// <reference lib="dom" />
/**
 * The read-only media viewer (shyden-labs/shydesk#25; plan Task 11), used by
 * the staff desk and by the shared piece's ticket view. It opens a ticket's
 * photos and videos full size with zoom, rotate and next/previous, and has no
 * control that changes a file: files only ever come from the read routes.
 *
 * A plain module, typed with JSDoc and checked by `tsc`, so it ships as written.
 */

/** @typedef {0 | 90 | 180 | 270} Rotation */
/** @typedef {{ index: number, zoom: number, rotation: Rotation, panX: number, panY: number }} ViewerState */

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

/**
 * A tap on a video: a paused one is asked to play, a playing one pauses. When the browser refuses
 * the play, the reason stays on the element as `data-play-refused`, so a video left paused says
 * why (shyden-labs/shydesk#188).
 * @param {{ paused: boolean, dataset: Record<string, string | undefined>, play: () => Promise<void>, pause: () => void }} video
 * @returns {Promise<void>}
 */
export async function togglePlay(video) {
  if (!video.paused) {
    video.pause();
    return;
  }
  delete video.dataset.playRefused;
  try {
    await video.play();
  } catch (error_) {
    video.dataset.playRefused = String(error_); // an Error reads "Name: message"
  }
}

/** A file opened fresh: unzoomed, upright and centred. */
export const START = /** @type {ViewerState} */ (Object.freeze({ index: 0, zoom: 1, rotation: 0, panX: 0, panY: 0 }));

/**
 * The zoom times `factor`, held to 1-8, keeping the picture's point under
 * (`cx`, `cy`) (measured from the stage's centre) where it is. Back at 1 the
 * picture is centred again.
 * @param {ViewerState} s
 * @param {number} factor
 * @param {number} cx
 * @param {number} cy
 * @returns {ViewerState}
 */
export function zoomBy(s, factor, cx, cy) {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s.zoom * factor));
  if (zoom === MIN_ZOOM) return { ...s, zoom, panX: 0, panY: 0 };
  const scale = zoom / s.zoom;
  return { ...s, zoom, panX: cx - (cx - s.panX) * scale, panY: cy - (cy - s.panY) * scale };
}

/**
 * A quarter turn clockwise (1) or anticlockwise (-1).
 * @param {ViewerState} s
 * @param {1 | -1} dir
 * @returns {ViewerState}
 */
export function rotate(s, dir) {
  return { ...s, rotation: /** @type {Rotation} */ ((s.rotation + 90 * dir + 360) % 360) };
}

/**
 * The next of `count` files, after the last the first, opened fresh.
 * @param {ViewerState} s
 * @param {number} count
 * @returns {ViewerState}
 */
export function next(s, count) {
  return { ...START, index: (s.index + 1) % count };
}

/**
 * The previous of `count` files, before the first the last, opened fresh.
 * @param {ViewerState} s
 * @param {number} count
 * @returns {ViewerState}
 */
export function prev(s, count) {
  return { ...START, index: (s.index - 1 + count) % count };
}

/** Wheel travel, in px, that zooms by one step (a usual mouse notch). */
const NOTCH_PX = 120;
/** How much one notch zooms. */
const NOTCH_ZOOM = 1.25;
/** A line of wheel travel, in px, for a wheel that reports lines. */
const LINE_PX = 16;

/**
 * How much a wheel event zooms: in proportion to how far the wheel turned, so
 * a notch zooms the same whether the browser sends it as one event or several.
 * Toward the screen (negative) zooms in.
 * @param {number} deltaY the event's deltaY
 * @param {number} deltaMode 0 for px, 1 for lines, 2 for pages
 * @param {number} pageHeight the stage's height, which a page of travel is
 */
export function wheelFactor(deltaY, deltaMode, pageHeight) {
  /** @type {Record<number, number>} */
  const unitPx = { 1: LINE_PX, 2: pageHeight };
  const px = deltaY * (unitPx[deltaMode] ?? 1);
  return NOTCH_ZOOM ** (-px / NOTCH_PX);
}

/** Everything the viewer says; public/embed-text.js has each line in the other languages (shyden-labs/shydesk#309). */
const WORDS = {
  viewer: 'Attachment viewer',
  status: 'Viewer status',
  stage: 'Viewer stage',
  previous: 'Previous',
  next: 'Next',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  rotateLeft: 'Rotate left',
  rotateRight: 'Rotate right',
  close: 'Close viewer',
  photoState: 'Photo {n} of {count}, zoom {zoom}%, rotated {angle}°',
  videoState: 'Video {n} of {count}, zoom {zoom}%, rotated {angle}°',
  photoName: 'Photo {n} full size',
  videoName: 'Video {n} full size',
  photoFailed: 'Photo {n} full size could not be loaded.',
  videoFailed: 'Video {n} full size could not be loaded.',
};

/** @typedef {(english: string) => string} Translate a line in the viewer's language */

/** @type {Translate} */
const inEnglish = (english) => english;

/**
 * `line` with each `{name}` slot filled.
 * @param {string} line
 * @param {Record<string, number>} values
 */
const fill = (line, values) => line.replace(/\{(\w+)\}/g, (_slot, /** @type {string} */ name) => String(values[name]));

/**
 * What the viewer shows, in words, for its status line.
 * @param {ViewerState} s
 * @param {number} count
 * @param {'Photo' | 'Video'} kind
 * @param {Translate} [translate]
 */
export function stateLine(s, count, kind, translate = inEnglish) {
  const line = translate(kind === 'Video' ? WORDS.videoState : WORDS.photoState);
  return fill(line, { n: s.index + 1, count, zoom: Math.round(s.zoom * 100), angle: s.rotation });
}

/** One wheel notch, or one press of a zoom control, zooms by this much. */
const ZOOM_STEP = 1.25;
/** A one-pointer move this far sideways (and more sideways than up or down), unzoomed, changes file. */
const SWIPE_PX = 50;
/** How far a press may wander and still count as a click on a video's picture. */
const CLICK_PX = 10;
/**
 * The height left free along the bottom of a video for the browser's own controls (shyden-labs/shydesk#108):
 * the drag layer stops this far above the picture's bottom edge. Chrome draws its button row centred
 * 48 px up, so the row's top is 72 px up.
 */
const CONTROLS_BAR_PX = 80;
/**
 * The height left free along the top of a video, on every browser, for Safari's two pills drawn 28 px
 * below the picture's top (Shyden's ruling (a), 2026-11-18, shyden-labs/shydesk#108).
 */
const TOP_PILLS_PX = 56;

const VIEWER_CSS = `
.shydesk-viewer{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;background:rgba(0,0,0,.92);color:#fff;font:16px/1.4 system-ui,sans-serif}
.shydesk-viewer .controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px}
.shydesk-viewer button{min-width:44px;min-height:44px;padding:0 12px;border:1px solid #fff;border-radius:8px;background:#222;color:#fff;font:inherit;cursor:pointer}
.shydesk-viewer button:focus-visible{outline:3px solid #8cf;outline-offset:2px}
.shydesk-viewer .line{flex:1 1 14em;margin:0 8px}
.shydesk-viewer .stage{position:relative;flex:1;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none}
.shydesk-viewer .stage>img,.shydesk-viewer .stage>video{max-width:100%;max-height:100%;transform-origin:center;user-select:none;-webkit-user-select:none}
.shydesk-viewer .drag-layer{position:absolute}
`;

/**
 * @typedef {object} ViewerFile
 * @property {string} mime the stored type; a video plays with the browser's own controls
 * @property {() => Promise<string>} load the address to show it from, asked for when it is shown
 */

/**
 * Opens the read-only viewer over the page on `items[start]`. The wheel, two
 * fingers and the zoom controls zoom; `r`, `R` and the rotate controls turn;
 * the arrow keys, a sideways drag or swipe, and the controls move between
 * files; Esc and "Close viewer" close it and give focus back. Nothing in it
 * can change a file.
 * @param {{ doc: Document, host: Node, items: ViewerFile[], start: number, onClose?: () => void, translate?: Translate }} options
 *   `host` holds the overlay: the page's body, or the shared piece's shadow root.
 * @returns {{ close: () => void }}
 */
export function openViewer({ doc, host, items, start, onClose, translate = inEnglish }) {
  const count = items.length;
  // Inside the piece's shadow root, the document only knows the piece itself has focus.
  const returnFocus = host instanceof ShadowRoot ? host.activeElement : doc.activeElement;
  /** @type {ViewerState} */
  let state = { ...START, index: start };
  /** The drag layer over a shown video, its video and what keeps it placed; null while a photo is shown. */
  /** @type {{ over: HTMLElement, video: HTMLVideoElement, watch: ResizeObserver } | null} */
  let layer = null;
  /** @type {HTMLImageElement | HTMLVideoElement | null} */
  let shown = null;

  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {Record<string, string>} attributes
   * @returns {HTMLElementTagNameMap[K]}
   */
  const el = (tag, attributes = {}) => {
    const element = doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  };

  const overlay = el('div', {
    class: 'shydesk-viewer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': translate(WORDS.viewer),
    tabindex: '-1',
  });
  // A constructed sheet, which a page CSP without style-src 'unsafe-inline' still applies, added
  // beside the sheets of the root that holds the overlay (the page, or the piece's shadow root,
  // which a page sheet does not reach) and taken away on close (shyden-labs/shydesk#266).
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(VIEWER_CSS);
  const styled = host instanceof ShadowRoot ? host : doc;
  styled.adoptedStyleSheets = [...styled.adoptedStyleSheets, sheet];
  const controls = el('div', { class: 'controls' });
  const line = el('p', { class: 'line', role: 'status', 'aria-label': translate(WORDS.status) });
  const stage = el('div', { class: 'stage', 'aria-label': translate(WORDS.stage) });

  const kindOf = (/** @type {number} */ index) => (items[index]?.mime.startsWith('video/') ? 'Video' : 'Photo');

  /** Applies `target` to what is shown and to the status line. */
  const apply = (/** @type {ViewerState} */ target) => {
    state = target;
    line.textContent = stateLine(state, count, kindOf(state.index), translate);
    if (shown !== null) {
      shown.style.transform = `translate(${String(state.panX)}px, ${String(state.panY)}px) scale(${String(state.zoom)}) rotate(${String(state.rotation)}deg)`;
    }
  };

  /** Shows the file `target` points at, fresh. */
  const showFile = (/** @type {ViewerState} */ target) => {
    const file = items[target.index];
    if (file === undefined) return;
    const isVideo = kindOf(target.index) === 'Video';
    const name = fill(translate(isVideo ? WORDS.videoName : WORDS.photoName), { n: target.index + 1 });
    const failed = fill(translate(isVideo ? WORDS.videoFailed : WORDS.photoFailed), { n: target.index + 1 });
    // preload=auto: WebKit never loads a WebKit-shrunk video under preload=metadata (shyden-labs/shydesk#188).
    const media = file.mime.startsWith('video/')
      ? el('video', { controls: '', playsinline: '', preload: 'auto', 'aria-label': name, draggable: 'false' })
      : el('img', { alt: name, 'aria-label': name, draggable: 'false' });
    shown = media;
    stage.replaceChildren(media);
    layer?.watch.disconnect();
    layer = null;
    if (media instanceof HTMLVideoElement) {
      // Firefox's own video controls keep a press from the page (shyden-labs/shydesk#108), so a layer over the
      // picture takes drags and clicks; the browser's controls along the bottom and the top are left free.
      const over = el('div', { class: 'drag-layer', 'aria-hidden': 'true' });
      const place = () => {
        over.style.left = `${String(media.offsetLeft)}px`;
        over.style.top = `${String(media.offsetTop + TOP_PILLS_PX)}px`;
        over.style.width = `${String(media.offsetWidth)}px`;
        over.style.height = `${String(Math.max(0, media.offsetHeight - TOP_PILLS_PX - CONTROLS_BAR_PX))}px`;
      };
      // The picture's size changes as its metadata loads and as the window resizes.
      const watch = new ResizeObserver(place);
      watch.observe(media);
      stage.append(over);
      layer = { over, video: media, watch };
      place();
    }
    apply(target);
    file.load().then(
      (address) => {
        if (shown !== media) return;
        if (media instanceof HTMLVideoElement) reloadOnceIfRefused(media, failed);
        media.src = address;
      },
      () => {
        if (shown === media) line.textContent = failed;
      },
    );
  };

  /**
   * WebKit's media player now and then refuses a blob: copy the page already holds, at once or by
   * stalling with nothing loaded; loading the same copy again plays it (shyden-labs/shydesk#188). The
   * video is loaded once more, and a second refusal says it could not be loaded.
   */
  /** HTMLMediaElement.HAVE_NOTHING: no data at all yet. */
  const HAVE_NOTHING = 0;
  const reloadOnceIfRefused = (/** @type {HTMLVideoElement} */ media, /** @type {string} */ failed) => {
    let reloaded = false;
    const refused = () => {
      if (shown !== media) return;
      if (reloaded) {
        line.textContent = failed;
        return;
      }
      reloaded = true;
      media.load();
    };
    media.addEventListener('error', refused);
    media.addEventListener('stalled', () => {
      if (media.readyState === HAVE_NOTHING) refused();
    });
  };

  const zoomStep = (/** @type {number} */ factor) => {
    apply(zoomBy(state, factor, 0, 0));
  };
  /** @type {[string, () => void][]} */
  const actions = [
    [
      WORDS.previous,
      () => {
        showFile(prev(state, count));
      },
    ],
    [
      WORDS.next,
      () => {
        showFile(next(state, count));
      },
    ],
    [
      WORDS.zoomOut,
      () => {
        zoomStep(1 / ZOOM_STEP);
      },
    ],
    [
      WORDS.zoomIn,
      () => {
        zoomStep(ZOOM_STEP);
      },
    ],
    [
      WORDS.rotateLeft,
      () => {
        apply(rotate(state, -1));
      },
    ],
    [
      WORDS.rotateRight,
      () => {
        apply(rotate(state, 1));
      },
    ],
    [
      WORDS.close,
      () => {
        close();
      },
    ],
  ];
  for (const [label, act] of actions) {
    const button = el('button', { type: 'button' });
    button.textContent = translate(label);
    button.addEventListener('click', act);
    controls.append(button);
  }
  controls.append(line);
  overlay.append(controls, stage);

  /** A point on screen, measured from the middle of the stage, where zooming keeps the picture still. */
  const fromMiddle = (/** @type {number} */ x, /** @type {number} */ y) => {
    const box = stage.getBoundingClientRect();
    return { x: x - box.left - box.width / 2, y: y - box.top - box.height / 2 };
  };

  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const at = fromMiddle(event.clientX, event.clientY);
      apply(zoomBy(state, wheelFactor(event.deltaY, event.deltaMode, stage.clientHeight), at.x, at.y));
    },
    { passive: false },
  );

  /** Pointers down on the stage (fingers or a mouse button), where each last was. */
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map();
  /** Where a one-pointer drag on an unzoomed file began; null once it cannot be a swipe. */
  /** @type {{ x: number, y: number } | null} */
  let swipeStart = null;
  /** Whether the one pointer down began on a video's drag layer, where a click plays or pauses it. */
  let pressOnLayer = false;

  stage.addEventListener('pointerdown', (event) => {
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    swipeStart = pointers.size === 1 && state.zoom === 1 ? { x: event.clientX, y: event.clientY } : null;
    pressOnLayer = pointers.size === 1 && layer !== null && event.target === layer.over;
  });

  stage.addEventListener('pointermove', (event) => {
    const last = pointers.get(event.pointerId);
    if (last === undefined) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, now);
    if (pointers.size === 2) {
      for (const [id, other] of pointers) {
        if (id === event.pointerId) continue;
        const before = Math.hypot(last.x - other.x, last.y - other.y);
        if (before === 0) return;
        const middle = fromMiddle((now.x + other.x) / 2, (now.y + other.y) / 2);
        apply(zoomBy(state, Math.hypot(now.x - other.x, now.y - other.y) / before, middle.x, middle.y));
      }
    } else if (pointers.size === 1 && state.zoom > 1) {
      apply({ ...state, panX: state.panX + now.x - last.x, panY: state.panY + now.y - last.y });
    }
  });

  const lift = (/** @type {PointerEvent} */ event) => {
    if (!pointers.delete(event.pointerId)) return;
    const from = swipeStart;
    // A second pointer down has already ruled out a swipe.
    if (pointers.size > 0 || from === null || event.type === 'pointercancel') return;
    swipeStart = null;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      showFile(dx < 0 ? next(state, count) : prev(state, count));
    } else if (pressOnLayer && layer !== null && Math.hypot(dx, dy) < CLICK_PX) {
      void togglePlay(layer.video);
    }
  };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);

  /** @type {Partial<Record<string, () => void>>} */
  const keys = {
    Escape: () => {
      close();
    },
    ArrowRight: () => {
      showFile(next(state, count));
    },
    ArrowLeft: () => {
      showFile(prev(state, count));
    },
    '+': () => {
      zoomStep(ZOOM_STEP);
    },
    '=': () => {
      zoomStep(ZOOM_STEP);
    },
    '-': () => {
      zoomStep(1 / ZOOM_STEP);
    },
    r: () => {
      apply(rotate(state, 1));
    },
    R: () => {
      apply(rotate(state, -1));
    },
  };
  overlay.addEventListener('keydown', (event) => {
    const act = keys[event.key];
    if (act === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  });

  function close() {
    layer?.watch.disconnect();
    overlay.remove();
    styled.adoptedStyleSheets = styled.adoptedStyleSheets.filter((one) => one !== sheet);
    onClose?.();
    if (returnFocus instanceof HTMLElement) returnFocus.focus();
  }

  host.appendChild(overlay);
  showFile(state);
  overlay.focus();
  return { close };
}
