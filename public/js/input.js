const MOVE = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], KeyD: [1, 0],
};
const TAP_PX = 7;
const LOOK_TOUCH = 0.0055;
// in ring radii: walking never spills into running
const [RUN_ON, RUN_OFF, FOLLOW] = [1.4, 1.15, 1.6];

/** on: { draw, fire, coo, mute, pulse, cycle(dir), help(show|undefined), run }. mode: 'off' | 'play' | 'watch'. */
export function createInput(canvas, on) {
  const keys = new Set();
  const stick = { id: null, x: 0, y: 0, cx: 0, cy: 0, homeX: 0, homeY: 0, run: false };
  const zone = document.getElementById('stick');
  const knob = document.getElementById('knob');
  let mode = 'off';
  let peckHeld = false;
  let peckTap = false;
  let drag = null;
  let everLocked = false;
  let refused = !canvas.requestPointerLock;

  const api = {
    yaw: 0,
    pitch: 0.3,
    // slower look while aiming
    aiming: false,
    get locked() { return document.pointerLockElement === canvas; },
    get refused() { return refused; },
    setMode(next) {
      mode = next;
      api.release();
      if (next !== 'play' && api.locked) document.exitPointerLock();
    },
    release() {
      keys.clear();
      peckHeld = peckTap = false;
      dropStick();
      drag = null;
    },
    /** Camera-relative move, plus a peck latch so a tap between two ticks still counts. */
    read() {
      let x = stick.x;
      let y = stick.y;
      for (const k of keys) if (MOVE[k]) { x += MOVE[k][0]; y += MOVE[k][1]; }
      const len = Math.hypot(x, y);
      const run = stick.id === null ? keys.has('ShiftLeft') || keys.has('ShiftRight') : stick.run;
      const peck = peckHeld || peckTap;
      peckTap = false;
      return { moving: len > 0.2, angle: Math.atan2(x, y), run, peck };
    },
    /** Arrow keys turn the camera, for playing without a mouse. */
    turn(dt) {
      const dir = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
      if (dir && mode === 'play') look(dir * dt, 0, api.aiming ? 0.9 : 2.4);
    },
    lock() {
      if (refused || api.locked || document.body.classList.contains('touch')) return Promise.resolve(api.locked);
      return Promise.resolve(canvas.requestPointerLock())
        .then(() => new Promise((r) => { setTimeout(() => r(api.locked), 60); }))
        .catch(() => false);
    },
  };

  const look = (dx, dy, k) => {
    // +z forward puts +x on screen left
    api.yaw -= dx * k;
    api.pitch = Math.max(-0.04, Math.min(1.1, api.pitch + dy * k));
  };
  const touchLook = (dx, dy) => look(dx, dy, LOOK_TOUCH * (api.aiming ? 0.55 : 1));
  const typing = (e) => e.target.closest?.('input, dialog, button, a');

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, dialog')) return;
    if (e.code === 'KeyM' && !e.repeat) on.mute();
    if (mode === 'watch' && !e.repeat) {
      if (e.code === 'KeyQ' || e.code === 'ArrowLeft') on.cycle(-1);
      if (e.code === 'KeyE' || e.code === 'ArrowRight') on.cycle(1);
    }
    if (mode !== 'play') return;
    if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (MOVE[e.code]) setTouch(false);
    keys.add(e.code);
    if (e.repeat) return;
    if (e.code === 'KeyE') peckHeld = peckTap = true;
    if (e.code === 'KeyQ') on.coo();
    if (e.code === 'Space') on.draw();
    if (e.code === 'Enter' && !typing(e)) on.fire();
    if (e.code === 'Tab') on.pulse();
    if (e.code === 'KeyH') on.help();
    if (e.code === 'Escape') on.help(false);
  });
  addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'KeyE') peckHeld = false;
    // focused button would click on space release
    if (mode === 'play' && e.code === 'Space' && typing(e)) e.preventDefault();
  });
  addEventListener('blur', api.release);

  document.addEventListener('pointerlockchange', () => {
    if (api.locked) everLocked = true;
    // browser swallows Esc while the mouse is locked
    else if (mode === 'play' && document.hasFocus()) on.help(false);
  });
  addEventListener('mousemove', (e) => { if (api.locked && mode === 'play') look(e.movementX, e.movementY, api.aiming ? 0.0014 : 0.0023); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    if (mode === 'off' || e.button !== 0) return;
    if (api.locked) { on.fire(); return; }
    if (e.pointerType === 'touch' && mode === 'play' && stick.id === null && e.clientX < innerWidth * 0.45) { grabStick(e); return; }
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, touch: e.pointerType === 'touch' };
    // synthetic pointers have no capture target
    try { canvas.setPointerCapture(e.pointerId); } catch { /* keep dragging without capture */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId === stick.id) { moveStick(e); return; }
    if (drag?.id !== e.pointerId || api.locked) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.touch) touchLook(dx, dy); else look(dx, dy, LOOK_TOUCH);
  });
  canvas.addEventListener('pointerup', async (e) => {
    if (e.pointerId === stick.id) { dropStick(); return; }
    if (drag?.id !== e.pointerId) return;
    const { moved, touch } = drag;
    drag = null;
    if (moved > TAP_PX) return;
    if (mode === 'watch') { on.cycle(1); return; }
    if (touch) return;
    if (!refused && await api.lock()) return;
    // relock right after Esc fails too; only a first refusal is final
    if (!everLocked) refused = true;
    if (refused) on.fire();
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerId === stick.id) dropStick();
    else if (drag?.id === e.pointerId) drag = null;
  });

  function moveStick(e) {
    const ring = zone.clientWidth / 2;
    const r = ring * 0.64;
    let dx = e.clientX - stick.cx;
    let dy = e.clientY - stick.cy;
    const far = Math.hypot(dx, dy) || 1;
    // base trails the thumb, so turning back answers at once
    const pull = Math.max(0, 1 - (ring * FOLLOW) / far);
    stick.cx += dx * pull;
    stick.cy += dy * pull;
    dx -= dx * pull;
    dy -= dy * pull;
    const run = far > ring * (stick.run ? RUN_OFF : RUN_ON);
    if (run && !stick.run) on.run();
    stick.run = run;
    zone.classList.toggle('run', run);
    const k = Math.min(1, r / far / (1 - pull));
    stick.x = (dx * k) / r;
    stick.y = (-dy * k) / r;
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    zone.style.translate = `${stick.cx - stick.homeX}px ${stick.cy - stick.homeY}px`;
  }
  function grabStick(e) {
    const box = zone.getBoundingClientRect();
    Object.assign(stick, {
      id: e.pointerId, cx: e.clientX, cy: e.clientY, homeX: box.left + box.width / 2, homeY: box.top + box.height / 2,
    });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    zone.classList.add('on');
    moveStick(e);
  }
  function dropStick() {
    Object.assign(stick, { id: null, x: 0, y: 0, run: false });
    knob.style.transform = zone.style.translate = '';
    zone.classList.remove('on', 'run');
  }

  // every button also drags the camera; `up` runs on release only
  const press = (id, down, up, cancel = up) => {
    const el = document.getElementById(id);
    let at = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (mode !== 'play' || at) return;
      at = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      down?.();
    });
    el.addEventListener('pointermove', (e) => {
      if (at?.id !== e.pointerId) return;
      touchLook(e.clientX - at.x, e.clientY - at.y);
      Object.assign(at, { x: e.clientX, y: e.clientY });
    });
    const end = (act) => (e) => {
      if (at?.id !== e.pointerId) return;
      at = null;
      act?.();
    };
    el.addEventListener('pointerup', end(up));
    el.addEventListener('pointercancel', end(cancel));
    el.addEventListener('lostpointercapture', end(cancel));
  };
  press('t-peck', () => { peckHeld = peckTap = true; }, () => { peckHeld = false; });
  press('t-coo', () => on.coo());
  press('t-gun', () => on.draw());
  press('t-fire', null, () => { if (mode === 'play') on.fire(); }, null);

  const setTouch = (yes) => document.body.classList.toggle('touch', yes);
  const handheld = matchMedia('(hover: none) and (pointer: coarse)').matches;
  setTouch(handheld);
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') setTouch(true);
    // tap-emulated mouse must not hide the pad on phones
    else if (e.pointerType === 'mouse' && !handheld) setTouch(false);
  }, true);
  return api;
}
