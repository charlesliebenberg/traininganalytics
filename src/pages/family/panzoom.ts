import { useCallback, useEffect, useRef, useState } from 'react';

export interface View { x: number; y: number; k: number }

/**
 * Drag, wheel and pinch over an element, as a view (what's at the origin is drawn at x, y, at
 * scale k). A drag that starts on something clickable doesn't click it.
 */
export function usePanZoom(min: number, max: number) {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const now = useRef(view);
  now.current = view;
  const frame = useRef(0);
  const clamp = useCallback((k: number) => Math.min(max, Math.max(min, k)), [min, max]);
  const put = useCallback((v: View) => {
    now.current = v;
    setView(v);
  }, []);

  /** Scale by `f` about a point of the element (its middle, by default). */
  const zoomBy = useCallback((f: number, cx?: number, cy?: number) => {
    cancelAnimationFrame(frame.current);
    const v = now.current;
    const px = cx ?? (el?.clientWidth ?? 0) / 2;
    const py = cy ?? (el?.clientHeight ?? 0) / 2;
    const k = clamp(v.k * f);
    put({ k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k });
  }, [el, clamp, put]);

  const flyTo = useCallback((to: View, ms = 600) => {
    cancelAnimationFrame(frame.current);
    const target = { ...to, k: clamp(to.k) };
    if (ms === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return put(target);
    const from = now.current;
    const start = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - p) ** 3;
      put({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k * (target.k / from.k) ** e });
      if (p < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [clamp, put]);

  useEffect(() => {
    if (!el) return;
    const points = new Map<number, { x: number; y: number }>();
    let moved = false;
    let travelled = 0;
    const at = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      cancelAnimationFrame(frame.current);
      if (!points.size) {
        moved = false;
        travelled = 0;
      }
      points.set(e.pointerId, at(e));
    };
    const move = (e: PointerEvent) => {
      const before = points.get(e.pointerId);
      if (!before) return;
      const p = at(e);
      const v = now.current;
      travelled += Math.hypot(p.x - before.x, p.y - before.y);
      if (!moved && points.size === 1 && travelled < 6) return;
      if (!moved) {
        moved = true;
        el.setPointerCapture(e.pointerId);
      }
      const other = [...points].find(([id]) => id !== e.pointerId)?.[1];
      points.set(e.pointerId, p);
      if (!other) return put({ ...v, x: v.x + p.x - before.x, y: v.y + p.y - before.y });
      const k = clamp((v.k * Math.hypot(p.x - other.x, p.y - other.y)) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)));
      const was = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
      const is = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
      put({ k, x: is.x - ((was.x - v.x) * k) / v.k, y: is.y - ((was.y - v.y) * k) / v.k });
    };
    const up = (e: PointerEvent) => points.delete(e.pointerId);
    const click = (e: MouseEvent) => {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e);
      const px = e.deltaMode === 1 ? 16 : 1;
      // a trackpad's two-finger slide moves; a pinch (which arrives with ctrl) or a mouse wheel zooms
      const slide = !e.ctrlKey && !e.metaKey && e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 50);
      if (slide) {
        cancelAnimationFrame(frame.current);
        put({ ...now.current, x: now.current.x - e.deltaX, y: now.current.y - e.deltaY });
      } else zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * px)) * (e.ctrlKey ? 0.012 : 0.004)), p.x, p.y);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame.current);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('click', click, true);
      el.removeEventListener('wheel', wheel);
    };
  }, [el, clamp, put, zoomBy]);

  return { ref, el, view, zoomBy, flyTo };
}

/** The view that shows a box whole, in the middle of what the floating controls leave free. */
export function fit(el: HTMLElement, box: { x: number; y: number; w: number; h: number }, max = 1, pad = { x: 24, top: 80, bottom: 84 }): View {
  const w = el.clientWidth - pad.x * 2;
  const h = el.clientHeight - pad.top - pad.bottom;
  const k = Math.min(max, w / box.w, h / box.h);
  return { k, x: pad.x + w / 2 - (box.x + box.w / 2) * k, y: pad.top + h / 2 - (box.y + box.h / 2) * k };
}
