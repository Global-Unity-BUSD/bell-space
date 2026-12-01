// A minimal PDF viewer for announcement files, opened by the app on Android (whose
// WebView cannot show PDFs; iPhone shows them natively). Same origin as the API, so
// it works with the server's security headers and loads nothing from elsewhere.
// Only announcement files: /pdf-viewer.html?file=/v1/updates/files/<name>.pdf
// It tells the app when it has loaded or failed (window.ReactNativeWebView).
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

const FILE = /^\/v1\/updates\/files\/[a-z0-9-]{8,80}\.pdf$/;
declare global { interface Window { ReactNativeWebView?: { postMessage(message: string): void } } }
const tell = (message: 'loaded' | 'failed') => window.ReactNativeWebView?.postMessage(message);

async function show() {
  const file = new URLSearchParams(location.search).get('file') ?? '';
  if (!FILE.test(file)) throw new Error('Not an announcement file.');
  const pdf = await getDocument({
    url: file,
    // Fonts and image decoders from this server (copied at build, see vite.config.ts).
    // No WebAssembly: the security policy does not allow it; the JavaScript decoders are used.
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    useWasm: false,
  }).promise;
  const box = document.getElementById('pages')!;
  // Draw each page at the screen's pixel density (times 2 for pinch zoom), as it nears the screen.
  const scaleFor = (width: number) => ((box.clientWidth - 16) / width) * Math.min(window.devicePixelRatio || 1, 2) * 2;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
  const draw = new Map<Element, () => void>();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      draw.get(e.target)?.();
    }
  }, { rootMargin: '100% 0px' });
  for (const page of pages) {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scaleFor(base.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.aspectRatio = `${base.width} / ${base.height}`;
    box.appendChild(canvas);
    draw.set(canvas, () => { void page.render({ canvas, viewport }).promise; });
    seen.observe(canvas);
  }
  tell('loaded');
}

show().catch(() => tell('failed'));
