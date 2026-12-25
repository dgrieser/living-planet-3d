/**
 * Canvas gestures the simulations share.
 *
 *   one finger    rotates the view, or moves the object under it
 *   two fingers   zoom – always, also when the first one lies on an object
 *   double tap    moves in, a second one moves back out
 *   tap           whatever the demo does with it (pin a place, fly to the Sun)
 */
const TOUCH_SLOP = 8; // px a finger may travel before a press becomes a drag
const MOUSE_SLOP = 3;
const DOUBLE_TAP_MS = 280; // between the first release and the second press
const DOUBLE_TAP_PX = 32;
const TAP_WAIT_MS = DOUBLE_TAP_MS + 10; // a single tap waits until no second one can make it a double tap
const TAP_MAX_MS = 450; // a finger resting longer than this is not a tap
const ZOOM_IN = 0.55; // of the camera's distance
const ZOOM_MS = 380;

const slopOf = (e) => (e.pointerType === 'mouse' ? MOUSE_SLOP : TOUCH_SLOP);

/**
 * Pick up and move an object in the scene without getting in the way of the camera.
 *
 * A press on an object is kept from OrbitControls, so the view stays still under it. When a second
 * finger lands, the drag is called off and the first finger is handed over to OrbitControls at its
 * present position, so the two of them are an ordinary pinch from there on.
 *
 * Without `onStart` every press belongs to the camera, and only `onTap` and `onHover` are reported.
 *
 * @template Hit
 * @param {{
 *   canvas: HTMLElement,
 *   controls: { enabled: boolean },
 *   pick: (e: PointerEvent) => Hit | null,          what lies under the pointer
 *   canDrag?: (hit: Hit) => boolean,                false: a drag that starts here turns the view
 *   onStart?: (e: PointerEvent, hit: Hit) => void,  after the slop; `origin` holds where the press began
 *   onMove?: (e: PointerEvent, hit: Hit) => void,
 *   onEnd?: (e: PointerEvent, hit: Hit) => void,
 *   onCancel?: (hit: Hit) => void,                  put back what onStart found
 *   onTap?: (e: PointerEvent, hit: Hit | null) => void,
 *   onHover?: (hit: Hit | null, e: PointerEvent) => void,
 * }} opts
 */
export function createObjectDrag({ canvas, controls, pick, canDrag, onStart, onMove, onEnd, onCancel, onTap, onHover }) {
  const down = new Map(); // every pointer on the canvas: id → last event
  let press = null; // the one press that may become a drag or a tap
  let hovered = null;
  let tapTimer = 0;
  let lastTap = null;

  function setHover(hit, e) {
    if (hit === hovered) return;
    hovered = hit;
    canvas.classList.toggle('is-grab', !!hit);
    onHover?.(hit, e);
  }

  function release() {
    if (press?.held) controls.enabled = true;
    if (press && canvas.hasPointerCapture?.(press.id)) canvas.releasePointerCapture(press.id);
    canvas.classList.remove('is-dragging');
    press = null;
  }

  function cancel() {
    if (!press) return;
    const { dragging, hit } = press;
    release();
    if (dragging) onCancel?.(hit);
  }

  /** The finger that held an object joins the camera's gesture: OrbitControls sees it land where it is now. */
  function handOver(e) {
    canvas.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, bubbles: true,
      button: 0, buttons: 1, clientX: e.clientX, clientY: e.clientY,
    }));
  }

  const onPointerDown = (e) => {
    if (!e.isTrusted && down.has(e.pointerId)) return; // our own hand-over
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const first = down.size === 0;
    down.set(e.pointerId, e);
    clearTimeout(tapTimer);
    if (!first) {
      const held = press?.held ? down.get(press.id) : null;
      cancel();
      if (held) handOver(held);
      return;
    }
    const again = lastTap && e.timeStamp - lastTap.time < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX;
    lastTap = null;
    const hit = pick(e);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, hit, held: false, dragging: false, moved: false, again };
    if (hit && onStart && (canDrag?.(hit) ?? true)) {
      press.held = true;
      controls.enabled = false; // this listener runs in the capture phase, so OrbitControls finds itself switched off
      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        /* a pointer that is already gone: the drag just cannot leave the canvas */
      }
    }
  };

  const onPointerMove = (e) => {
    if (down.has(e.pointerId)) down.set(e.pointerId, e);
    if (!press) {
      if (e.pointerType === 'mouse' && down.size === 0) setHover(pick(e), e);
      return;
    }
    if (e.pointerId !== press.id) return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > slopOf(e)) {
      press.moved = true;
      if (press.held) {
        press.dragging = true;
        canvas.classList.add('is-dragging');
        onStart(e, press.hit);
      }
    }
    if (press?.dragging) onMove?.(e, press.hit);
  };

  const onPointerUp = (e) => {
    down.delete(e.pointerId);
    if (!press || e.pointerId !== press.id) return;
    const { hit, dragging, moved, time, again } = press;
    release();
    if (dragging) {
      onEnd?.(e, hit);
      return;
    }
    if (moved || !onTap) return;
    if (e.pointerType === 'mouse') {
      onTap(e, hit);
      return;
    }
    if (e.timeStamp - time > TAP_MAX_MS || again) return; // a long press, or the second half of a double tap
    lastTap = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    tapTimer = setTimeout(() => onTap(e, hit), TAP_WAIT_MS);
  };

  const onPointerCancel = (e) => {
    down.delete(e.pointerId);
    if (press && e.pointerId === press.id) cancel();
  };

  const onPointerLeave = (e) => {
    if (e.pointerType === 'mouse' && !press) setHover(null, e);
  };

  canvas.addEventListener('pointerdown', onPointerDown, { capture: true });
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);

  return {
    /** An object is being moved right now. */
    get active() {
      return !!press?.dragging;
    },
    /** What is held (or hovered with a mouse), or null. */
    get hit() {
      return press?.held ? press.hit : hovered;
    },
    /** Where the press began, in client pixels. */
    get origin() {
      return press ? { x: press.x, y: press.y } : null;
    },
    /** Call the drag off from outside, as a second finger would. */
    cancel,
    dispose() {
      clearTimeout(tapTimer);
      release();
      canvas.classList.remove('is-grab');
      canvas.removeEventListener('pointerdown', onPointerDown, { capture: true });
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    },
  };
}

/**
 * Double tap to move closer, double tap again to move back. Only the camera's distance changes, step by
 * step and relative to where it is, so it gets along with a view that is following a moving body.
 * Built into createScene().
 */
export function createDoubleTapZoom({ canvas, camera, controls, requestRender, reducedMotion }) {
  let start = null; // the running press
  let last = null; // the last finished tap
  let fingers = 0;
  let raf = 0;
  let zoomed = null; // { from, to } of the last zoom in, to find the way back

  const distance = () => camera.position.distanceTo(controls.target);

  function setDistance(next) {
    const offset = camera.position.clone().sub(controls.target);
    camera.position.copy(controls.target).add(offset.setLength(next));
    requestRender();
  }

  function stop() {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
    controls.dispatchEvent({ type: 'end' });
  }

  function glideTo(target) {
    stop();
    const goal = Math.min(controls.maxDistance, Math.max(controls.minDistance, target));
    controls.dispatchEvent({ type: 'start' }); // the visitor has taken over: autopilots let go
    const total = Math.log(goal / distance());
    if (reducedMotion()) {
      setDistance(goal);
      controls.dispatchEvent({ type: 'end' });
      return;
    }
    const begin = performance.now();
    let done = 0;
    const step = (now) => {
      const k = Math.min(1, Math.max(0, (now - begin) / ZOOM_MS));
      const eased = 1 - (1 - k) ** 3;
      setDistance(distance() * Math.exp(total * (eased - done)));
      done = eased;
      if (k < 1) raf = requestAnimationFrame(step);
      else {
        raf = 0;
        controls.dispatchEvent({ type: 'end' });
      }
    };
    raf = requestAnimationFrame(step);
  }

  function onDoubleTap() {
    const now = distance();
    if (zoomed && Math.abs(now / zoomed.to - 1) < 0.15) {
      glideTo(zoomed.from);
      zoomed = null;
      return;
    }
    const to = Math.max(controls.minDistance, now * ZOOM_IN);
    if (to > now * 0.97) return; // as close as it gets
    zoomed = { from: now, to };
    glideTo(to);
  }

  const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) < px;
  const onDown = (e) => {
    if (e.pointerType !== 'touch' || !e.isTrusted) return;
    fingers++;
    stop();
    start = fingers === 1 ? { x: e.clientX, y: e.clientY, time: e.timeStamp } : null;
    if (fingers > 1) last = null;
  };
  const onUp = (e) => {
    if (e.pointerType !== 'touch') return;
    fingers = Math.max(0, fingers - 1);
    const end = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    const tap = start && near(start, end, TOUCH_SLOP * 1.5) && end.time - start.time < TAP_MAX_MS;
    if (!tap) last = null;
    else if (last && start.time - last.time < DOUBLE_TAP_MS && near(last, end, DOUBLE_TAP_PX)) {
      last = null;
      onDoubleTap();
    } else last = end;
    start = null;
  };
  const onGone = (e) => {
    if (e.pointerType !== 'touch') return;
    fingers = Math.max(0, fingers - 1);
    start = last = null;
  };
  canvas.addEventListener('pointerdown', onDown, { capture: true });
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onGone);

  return {
    dispose() {
      stop();
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onGone);
    },
  };
}
