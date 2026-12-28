// Karte stufenlos drehen (Nutzer 28.12.2026). MapLibre dreht schon mit zwei Fingern (Touch), rechter Maustaste und
// Strg + Ziehen. Ergänzt werden:
// - Trackpad-Drehgeste (zwei Finger drehen) – Safari meldet sie als GestureEvent (gesturestart/-change/-end),
//   inkl. Zoomen über `scale`. Auf Touch-Geräten nicht (dort erledigt das MapLibre über Touch-Ereignisse).
// - Alt/Option + Scrollen dreht (Chrome/Firefox kennen keine Drehgeste auf dem Trackpad).

import type maplibregl from "maplibre-gl";

interface GestureEv extends UIEvent { rotation: number; scale: number; clientX: number; clientY: number }

/** Grad Drehung je Pixel Scrollweg bei Alt + Scrollen */
export const WHEEL_DEG_PER_PX = 0.25;

/** Drehwinkel aus einer Scrollbewegung (Pixel; Zeilen-/Seitenmodus umgerechnet) */
export function wheelToDeg(e: { deltaX: number; deltaY: number; deltaMode: number }): number {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  return d * unit * WHEEL_DEG_PER_PX;
}

export function initRotateGestures(map: maplibregl.Map, onUser: () => void) {
  const el = map.getCanvasContainer();
  const fine = window.matchMedia?.("(pointer: fine)").matches ?? true;
  // Safari (Mac-Trackpad): Drehen + Zoomen mit zwei Fingern
  if (fine) {
    let b0 = 0, z0 = 0;
    el.addEventListener("gesturestart", (ev) => {
      ev.preventDefault();
      onUser();
      b0 = map.getBearing();
      z0 = map.getZoom();
    });
    el.addEventListener("gesturechange", (ev) => {
      ev.preventDefault();
      const g = ev as GestureEv;
      const r = el.getBoundingClientRect();
      const around = map.unproject([g.clientX - r.left, g.clientY - r.top]);
      // um den Punkt unter den Fingern drehen/zoomen (easeTo mit Dauer 0 kennt `around`)
      map.easeTo({ bearing: b0 - g.rotation, zoom: z0 + Math.log2(Math.max(0.05, g.scale)), around, duration: 0 });
    });
    el.addEventListener("gestureend", (ev) => ev.preventDefault());
  }
  // Alt/Option + Scrollen: vor MapLibres Zoom abfangen (Erfassungsphase)
  el.addEventListener("wheel", (e) => {
    if (!e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    onUser();
    map.setBearing(map.getBearing() + wheelToDeg(e));
  }, { capture: true, passive: false });
}
