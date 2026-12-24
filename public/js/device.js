const nav = navigator;
let declined = false;
let awake = false;
let lock = null;

// iOS Safari has no vibration: no-op there
export const buzz = (pattern) => { try { nav.vibrate?.(pattern); } catch { /* blocked before first tap */ } };

document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) declined = true; });

/** Call from a tap. Leaving once by hand means no more asking. */
export function fullscreen() {
  if (declined || document.fullscreenElement || !document.body.classList.contains('touch')) return;
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
}

// needs https or localhost; elsewhere the screen may still dim
async function hold() {
  if (!awake || lock || document.hidden || !nav.wakeLock) return;
  try {
    lock = await nav.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
    if (!awake) lock.release();
  } catch { lock = null; }
}
export function keepAwake(yes) {
  awake = yes;
  if (yes) hold();
  else lock?.release();
}
document.addEventListener('visibilitychange', hold);
