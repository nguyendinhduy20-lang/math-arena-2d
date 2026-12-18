import './style.css';
import { AppController } from './ui/AppController';

declare global {
  interface Window {
    __MATH_ARENA_BOOTED__?: boolean;
    __bootDiag?: (title: string, extra?: string) => void;
  }
}

const appRoot = document.querySelector<HTMLElement>('#app');
if (!appRoot) {
  throw new Error('Missing #app container');
}

let controller: AppController | null = null;
try {
  controller = new AppController(appRoot);
  window.__MATH_ARENA_BOOTED__ = true;
} catch (err) {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  console.error('[MATH-ARENA] Boot failed', err);
  window.__bootDiag?.('⚠ Trò chơi gặp lỗi khi khởi động', msg);
}

if (controller) {
  const ctrl = controller;
  // Landscape Fullscreen button inside Portrait Guard overlay
  document.querySelector('#btn-force-landscape')?.addEventListener('click', () => {
    ctrl.requestLandscapeFullscreen();
  });

  // Embedded preview panes may report a 0×0 viewport at boot and resize without a
  // reliable 'resize' event → re-measure via ResizeObserver, visibility & a short poll.
  const rescale = () => ctrl.updateViewportScale();
  try {
    new ResizeObserver(rescale).observe(document.documentElement);
  } catch {
    /* ResizeObserver unavailable */
  }
  document.addEventListener('visibilitychange', rescale);
  let polls = 0;
  const pollId = window.setInterval(() => {
    rescale();
    if (++polls >= 20) window.clearInterval(pollId);
  }, 500);
}

// Cleanly unregister any legacy Service Worker caches so updated bundles always load cleanly.
try {
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
} catch {
  /* sandboxed iframe: serviceWorker access may throw */
}
