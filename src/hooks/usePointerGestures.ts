import { useCallback, useRef } from 'react';

/** A point in client (viewport) pixels. */
export interface GesturePoint {
  x: number;
  y: number;
}

/** One step of a two-finger gesture. */
export interface PinchFrame {
  /** Midpoint of the two pointers now. */
  center: GesturePoint;
  /** Midpoint at the previous frame. Panning is the move from prevCenter to center. */
  prevCenter: GesturePoint;
  /** Finger distance now divided by the distance at the previous frame. */
  scale: number;
}

export interface PointerGestureOptions {
  /** Return false to ignore a pointer entirely, e.g. accept only touch. Default: accept all. */
  accept?: (e: React.PointerEvent) => boolean;
  /** A one-pointer gesture started. Return false to decline it. */
  onStart?: (p: GesturePoint, e: React.PointerEvent) => boolean | void;
  /** The pointer moved. `dragging` turns true once it has moved past the tap slop. */
  onMove?: (p: GesturePoint, e: React.PointerEvent, dragging: boolean) => void;
  /** The one-pointer gesture finished. `tap` means it was short and never left the slop. */
  onEnd?: (p: GesturePoint, e: React.PointerEvent, tap: boolean) => void;
  /** The one-pointer gesture was abandoned: a second finger landed, or the browser cancelled it. */
  onCancel?: () => void;
  /** A second tap close in time and place to the first. Fires after that tap's onEnd. */
  onDoubleTap?: (p: GesturePoint, e: React.PointerEvent) => void;
  /** A mouse or pen moved without being pressed. */
  onHover?: (p: GesturePoint, e: React.PointerEvent) => void;
  onPinchStart?: (center: GesturePoint) => void;
  onPinch?: (frame: PinchFrame) => void;
  onPinchEnd?: () => void;
}

const TAP_SLOP_TOUCH = 10;
const TAP_SLOP_MOUSE = 4;
const TAP_MAX_MS = 500;
/** Measured lift to lift, so it includes the second press (Android allows 300 ms lift to press). */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_DIST = 40;

const midpoint = (a: GesturePoint, b: GesturePoint): GesturePoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: GesturePoint, b: GesturePoint) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pointer Events gesture recognizer: one pointer drags or taps, two pointers
 * pinch-zoom and pan. Spread the returned handlers onto the element and give
 * it `touch-action: none` so the browser doesn't scroll or zoom the page.
 *
 * After a pinch, the finger left on the screen is ignored until it lifts, so
 * ending a pinch never starts a stroke or a drag by accident.
 */
export function usePointerGestures(options: PointerGestureOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const pointersRef = useRef(new Map<number, GesturePoint>());
  const singleRef = useRef<{ id: number; start: GesturePoint; t0: number; dragging: boolean; slop: number } | null>(null);
  const pinchRef = useRef<{ center: GesturePoint; dist: number } | null>(null);
  const lastTapRef = useRef<{ t: number; p: GesturePoint } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const o = optionsRef.current;
    if (o.accept && !o.accept(e)) return;
    const pointers = pointersRef.current;
    const p = { x: e.clientX, y: e.clientY };

    if (pointers.size === 0) {
      if (o.onStart?.(p, e) === false) return;
      pointers.set(e.pointerId, p);
      singleRef.current = {
        id: e.pointerId,
        start: p,
        t0: performance.now(),
        dragging: false,
        slop: e.pointerType === 'mouse' ? TAP_SLOP_MOUSE : TAP_SLOP_TOUCH,
      };
    } else if (pointers.size === 1 && e.pointerType === 'touch') {
      pointers.set(e.pointerId, p);
      if (singleRef.current) {
        singleRef.current = null;
        o.onCancel?.();
      }
      lastTapRef.current = null;
      const [a, b] = [...pointers.values()];
      pinchRef.current = { center: midpoint(a, b), dist: Math.max(1, distance(a, b)) };
      o.onPinchStart?.(pinchRef.current.center);
    } else {
      return; // a third finger, or a second mouse/pen pointer: ignore
    }
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone; nothing to capture.
    }
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const o = optionsRef.current;
    const pointers = pointersRef.current;
    const p = { x: e.clientX, y: e.clientY };
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType !== 'touch' && e.buttons === 0 && (!o.accept || o.accept(e))) o.onHover?.(p, e);
      return;
    }
    pointers.set(e.pointerId, p);

    const pinch = pinchRef.current;
    if (pinch) {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()];
      const center = midpoint(a, b);
      const dist = Math.max(1, distance(a, b));
      pinchRef.current = { center, dist };
      o.onPinch?.({ center, prevCenter: pinch.center, scale: dist / pinch.dist });
      return;
    }

    const single = singleRef.current;
    if (!single || single.id !== e.pointerId) return;
    if (!single.dragging && distance(p, single.start) > single.slop) single.dragging = true;
    o.onMove?.(p, e, single.dragging);
  }, []);

  const finish = useCallback((e: React.PointerEvent, cancelled: boolean) => {
    const o = optionsRef.current;
    const pointers = pointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    if (pinchRef.current) {
      if (pointers.size < 2) {
        pinchRef.current = null;
        o.onPinchEnd?.();
      }
      return;
    }

    const single = singleRef.current;
    if (!single || single.id !== e.pointerId) return;
    singleRef.current = null;
    if (cancelled) {
      o.onCancel?.();
      return;
    }
    const p = { x: e.clientX, y: e.clientY };
    const now = performance.now();
    const tap = !single.dragging && now - single.t0 < TAP_MAX_MS;
    o.onEnd?.(p, e, tap);
    if (!tap) {
      lastTapRef.current = null;
      return;
    }
    const last = lastTapRef.current;
    if (last && now - last.t < DOUBLE_TAP_MS && distance(p, last.p) < DOUBLE_TAP_DIST) {
      lastTapRef.current = null;
      o.onDoubleTap?.(p, e);
    } else {
      lastTapRef.current = { t: now, p };
    }
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent) => finish(e, false), [finish]);
  const onPointerCancel = useCallback((e: React.PointerEvent) => finish(e, true), [finish]);
  // Capture is also released after pointerup; by then the pointer is gone and this is a no-op.
  // Losing it any other way would otherwise leave a stuck pointer behind.
  const onLostPointerCapture = onPointerCancel;

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture };
}
