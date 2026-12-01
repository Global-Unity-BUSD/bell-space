export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;

export function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.max(min, Math.min(max, value));
}

export function fitMap(width: number, height: number, mapWidth: number, mapHeight: number, maxPadding = 24) {
  const padding = Math.min(maxPadding, width / 10, height / 10);
  const scale = Math.min((width - padding * 2) / mapWidth, (height - padding * 2) / mapHeight);
  return { width: mapWidth * scale, height: mapHeight * scale };
}

export function boundPan(offset: number, mapSize: number, viewportSize: number, zoom: number) {
  'worklet';
  const limit = Math.max(0, (mapSize * zoom - viewportSize) / 2);
  return clamp(offset, -limit, limit);
}

// Coordinates are relative to the viewport's center. Keep the map point under
// the initial focal point under the moving focal point at the new zoom.
export function focalOffset(startOffset: number, startFocal: number, focal: number, ratio: number) {
  'worklet';
  return focal - (startFocal - startOffset) * ratio;
}

export type MapCamera = { zoom: number; rotation: number; x: number; y: number };
type TouchPoint = { id: number; x: number; y: number };
export type TouchFrame = {
  count: number;
  firstId: number;
  secondId: number;
  x: number;
  y: number;
  distance: number;
  angle: number;
};

export function normalizeAngle(angle: number) {
  'worklet';
  const turn = Math.PI * 2;
  return ((angle + Math.PI) % turn + turn) % turn - Math.PI;
}

// Pointer IDs, not event-array order, determine the pair's direction. On UP,
// some platforms include the departing pointer in allTouches; exclude it by ID.
export function touchFrame(touches: readonly TouchPoint[], width: number, height: number,
  released?: readonly TouchPoint[]): TouchFrame | null {
  'worklet';
  let first: TouchPoint | undefined;
  let second: TouchPoint | undefined;
  let count = 0;
  for (const touch of touches) {
    let lifted = false;
    if (released) {
      for (const release of released) {
        if (touch.id === release.id) { lifted = true; break; }
      }
    }
    if (lifted) continue;
    count++;
    if (!first || touch.id < first.id) { second = first; first = touch; }
    else if (!second || touch.id < second.id) second = touch;
  }
  if (!first) return null;
  const dx = second ? second.x - first.x : 0;
  const dy = second ? second.y - first.y : 0;
  return {
    count, firstId: first.id, secondId: second?.id ?? -1,
    x: (second ? (first.x + second.x) / 2 : first.x) - width / 2,
    y: (second ? (first.y + second.y) / 2 : first.y) - height / 2,
    distance: second ? Math.sqrt(dx * dx + dy * dy) : 0,
    angle: second ? Math.atan2(dy, dx) : 0,
  };
}

export function rotatedSize(width: number, height: number, rotation: number) {
  'worklet';
  const c = Math.abs(Math.cos(rotation));
  const s = Math.abs(Math.sin(rotation));
  return { width: width * c + height * s, height: width * s + height * c };
}

// One camera update per touch event combines scale, twist, and translation.
// Incremental rebasing makes reversing at a zoom/pan limit respond immediately.
// Bounds take precedence over focal anchoring at the map's edges.
// With `allowRotation` off, two fingers still pinch and translate, but twist is ignored.
export type ZoomLimits = { min: number; max: number };
export function moveCamera(camera: MapCamera, previous: TouchFrame | null, current: TouchFrame,
  mapWidth: number, mapHeight: number, width: number, height: number, allowRotation = true,
  limits: ZoomLimits = { min: MIN_ZOOM, max: MAX_ZOOM }): MapCamera {
  'worklet';
  if (!previous || current.count > 2 || previous.count !== current.count
    || previous.firstId !== current.firstId || previous.secondId !== current.secondId) return camera;
  let zoom = camera.zoom;
  let delta = 0;
  if (current.count === 2) {
    // Rebase near coincident fingers rather than dividing by a tiny distance.
    if (previous.distance < 2 || current.distance < 2) return camera;
    zoom = clamp(camera.zoom * current.distance / previous.distance, limits.min, limits.max);
    delta = allowRotation ? normalizeAngle(current.angle - previous.angle) : 0;
  }
  const ratio = zoom / camera.zoom;
  const c = Math.cos(delta);
  const s = Math.sin(delta);
  const dx = previous.x - camera.x;
  const dy = previous.y - camera.y;
  const rotation = camera.rotation + delta;
  const extent = rotatedSize(mapWidth, mapHeight, rotation);
  return {
    zoom, rotation,
    x: boundPan(current.x - ratio * (c * dx - s * dy), extent.width, width, zoom),
    y: boundPan(current.y - ratio * (s * dx + c * dy), extent.height, height, zoom),
  };
}

// ---------------------------------------------------------------- physics
// While the fingers are down, the gesture keeps a "raw" camera that ignores the edges
// and zoom limits; what is shown is that camera passed through rubber bands, so the map
// gives a little past an edge instead of stopping dead. On release it glides (momentum)
// and springs back into bounds (InteractiveMap.tsx). All of this is arithmetic that runs
// on the UI thread.

/**
 * How far content moves when pulled `over` past an edge: about half the pull at first, then
 * with growing resistance, never more than `dimension` (the scroll-view rubber band).
 */
export function rubberBand(over: number, dimension: number, k = 0.55) {
  'worklet';
  if (over <= 0 || dimension <= 0) return 0;
  return (1 - 1 / (over * k / dimension + 1)) * dimension;
}

/** The pull that gives a shown overshoot `shown` (the inverse of rubberBand). */
export function rubberBandInverse(shown: number, dimension: number, k = 0.55) {
  'worklet';
  if (shown <= 0 || dimension <= 0) return 0;
  const r = Math.min(shown / dimension, 0.999);
  return (1 / (1 - r) - 1) * dimension / k;
}

function panLimit(mapSize: number, viewportSize: number, zoom: number) {
  'worklet';
  return Math.max(0, (mapSize * zoom - viewportSize) / 2);
}

/** A raw pan offset as shown: free inside the bounds, rubber-banded past them. */
export function elasticPan(raw: number, mapSize: number, viewportSize: number, zoom: number) {
  'worklet';
  const limit = panLimit(mapSize, viewportSize, zoom);
  const over = Math.abs(raw) - limit;
  if (over <= 0) return raw;
  return Math.sign(raw) * (limit + rubberBand(over, viewportSize));
}

/** The raw pan offset for a shown one (so a new touch continues without a jump). */
export function unelasticPan(shown: number, mapSize: number, viewportSize: number, zoom: number) {
  'worklet';
  const limit = panLimit(mapSize, viewportSize, zoom);
  const over = Math.abs(shown) - limit;
  if (over <= 0) return shown;
  return Math.sign(shown) * (limit + rubberBandInverse(over, viewportSize));
}

// Past a zoom limit the map gives at most about 25% (measured on a log scale).
const ZOOM_GIVE = 0.22;
/** A raw zoom as shown: free inside the limits, rubber-banded past them. */
export function elasticZoom(raw: number, min: number, max: number) {
  'worklet';
  if (raw > max) return max * Math.exp(rubberBand(Math.log(raw / max), ZOOM_GIVE, 1));
  if (raw < min) return min / Math.exp(rubberBand(Math.log(min / raw), ZOOM_GIVE, 1));
  return raw;
}

/** The raw zoom for a shown one. */
export function unelasticZoom(shown: number, min: number, max: number) {
  'worklet';
  if (shown > max) return max * Math.exp(rubberBandInverse(Math.log(shown / max), ZOOM_GIVE, 1));
  if (shown < min) return min / Math.exp(rubberBandInverse(Math.log(min / shown), ZOOM_GIVE, 1));
  return shown;
}

/** Raw camera (ignores bounds) and what is shown for it. Rotation stays off. */
export type ElasticCamera = { rawZoom: number; rawX: number; rawY: number; zoom: number; x: number; y: number };

export function elasticCamera(rawZoom: number, rawX: number, rawY: number, mapWidth: number, mapHeight: number,
  width: number, height: number, limits: ZoomLimits): ElasticCamera {
  'worklet';
  const zoom = elasticZoom(rawZoom, limits.min, limits.max);
  return {
    rawZoom, rawX, rawY, zoom,
    x: elasticPan(rawX, mapWidth, width, zoom),
    y: elasticPan(rawY, mapHeight, height, zoom),
  };
}

/** The elastic camera for a shown camera (the start of a new touch). */
export function grabCamera(zoom: number, x: number, y: number, mapWidth: number, mapHeight: number,
  width: number, height: number, limits: ZoomLimits): ElasticCamera {
  'worklet';
  return {
    rawZoom: unelasticZoom(zoom, limits.min, limits.max),
    rawX: unelasticPan(x, mapWidth, width, zoom),
    rawY: unelasticPan(y, mapHeight, height, zoom),
    zoom, x, y,
  };
}

/**
 * One touch update of the elastic camera: like moveCamera (pan with one finger, pinch
 * about the fingers' midpoint with two), but past the edges and zoom limits the map
 * gives with resistance instead of stopping.
 */
export function elasticMove(camera: ElasticCamera, previous: TouchFrame | null, current: TouchFrame,
  mapWidth: number, mapHeight: number, width: number, height: number, limits: ZoomLimits): ElasticCamera {
  'worklet';
  if (!previous || current.count > 2 || previous.count !== current.count
    || previous.firstId !== current.firstId || previous.secondId !== current.secondId) return camera;
  let rawZoom = camera.rawZoom;
  if (current.count === 2) {
    if (previous.distance < 2 || current.distance < 2) return camera;
    // A wild pinch cannot run away: the raw zoom stays within a sane range.
    rawZoom = clamp(rawZoom * current.distance / previous.distance, limits.min / 4, limits.max * 4);
  }
  const zoom = elasticZoom(rawZoom, limits.min, limits.max);
  // The map point under the fingers stays under them at the shown zoom.
  const ratio = zoom / camera.zoom;
  return elasticCamera(rawZoom, current.x - ratio * (previous.x - camera.rawX),
    current.y - ratio * (previous.y - camera.rawY), mapWidth, mapHeight, width, height, limits);
}

/**
 * Smoothed velocity (units per second) from the latest movement `delta` over `dtMs`.
 * Recent movement counts most, so a flick at the end of a slow drag still flings.
 */
export function nextVelocity(previous: number, delta: number, dtMs: number) {
  'worklet';
  if (dtMs <= 0) return previous;
  const instant = (delta / dtMs) * 1000;
  const weight = 1 - Math.exp(-dtMs / 40);
  return previous + weight * (instant - previous);
}

// A finger resting this long before lifting means no fling.
export const FLING_HOLD_MS = 80;
// Slower than this (px per second) is a stop, not a fling.
export const FLING_MIN_SPEED = 60;
// Fastest glide start (px per second), so a wild flick does not throw the map away.
export const FLING_MAX_SPEED = 6000;

/** Release velocity: none if the finger rested before lifting or barely moved; capped. */
export function releaseVelocity(velocity: number, msSinceLastMove: number) {
  'worklet';
  if (msSinceLastMove > FLING_HOLD_MS || Math.abs(velocity) < FLING_MIN_SPEED) return 0;
  return clamp(velocity, -FLING_MAX_SPEED, FLING_MAX_SPEED);
}

// A quick pinch keeps zooming a little after the fingers lift: at most this factor.
export const PINCH_GLIDE_MAX = 1.35;
/**
 * Zoom factor to glide by after a pinch, from the pinch speed in log-zoom per second.
 * Small and capped so the map settles quickly.
 */
export function pinchGlide(logZoomVelocity: number) {
  'worklet';
  if (Math.abs(logZoomVelocity) < 0.6) return 1;
  const max = Math.log(PINCH_GLIDE_MAX);
  return Math.exp(clamp(logZoomVelocity * 0.12, -max, max));
}

/**
 * Camera after zooming by `factor` about a screen point `focal` (relative to the
 * viewport centre): the map point under it stays put, within the limits and bounds.
 */
export function zoomAbout(camera: { zoom: number; x: number; y: number }, focal: { x: number; y: number },
  factor: number, mapWidth: number, mapHeight: number, width: number, height: number, limits: ZoomLimits) {
  'worklet';
  const zoom = clamp(camera.zoom * factor, limits.min, limits.max);
  const ratio = zoom / camera.zoom;
  return {
    zoom,
    x: boundPan(focal.x - (focal.x - camera.x) * ratio, mapWidth, width, zoom),
    y: boundPan(focal.y - (focal.y - camera.y) * ratio, mapHeight, height, zoom),
  };
}

// Two taps closer than this in time (ms) and distance (px) are a double tap.
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_SLOP = 32;
export function isDoubleTap(last: { x: number; y: number; time: number }, x: number, y: number, time: number) {
  'worklet';
  return time - last.time < DOUBLE_TAP_MS && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP_SLOP;
}

// Rotate the entire annotation group around the viewport center, then pan in
// screen coordinates. Individual labels do not subscribe to pan or rotation.
export function cameraMatrix(width: number, height: number, x: number, y: number, rotation: number) {
  'worklet';
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const cx = width / 2;
  const cy = height / 2;
  return [c, s, -s, c, cx + x - c * cx + s * cy, cy + y - s * cx - c * cy];
}
