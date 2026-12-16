import { useEffect, useRef } from "react";
import { mount } from "../lib/ascii/mount";
import { loadScene } from "../lib/ascii/scenes";

/** Ancho fijo (px CSS) al que se dibuja un fondo: se escala con CSS, así redimensionar no recalcula el canvas. */
const BG_WIDTH = 560;
const THUMB_WIDTH = 320;

/** Cola global: cada miniatura espera su turno y cede el hilo (un macrotask) antes de montarse. */
let queue: Promise<void> = Promise.resolve();
function turn(): Promise<void> {
  const mine = queue.then(() => new Promise<void>((r) => setTimeout(r, 12)));
  queue = mine;
  return mine;
}

/**
 * Pinta una escena de ascii.rest en un <canvas>.
 * `still`: dibuja un solo fotograma (miniaturas). `cover`: llena el contenedor recortando (fondos).
 * El canvas se dibuja a resolución fija y se escala con transform (barato) para evitar lag al redimensionar.
 */
export function AsciiCanvas({
  scene,
  still = false,
  cover = false,
  className = "",
}: {
  scene: string;
  still?: boolean;
  cover?: boolean;
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = wrap.current;
    const el = canvas.current;
    if (!host || !el) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    let ro: ResizeObserver | null = null;
    const baseW = still ? THUMB_WIDTH : BG_WIDTH;

    el.style.width = `${baseW}px`;
    el.style.opacity = "0";
    el.style.transition = "opacity 0.9s ease-out";
    el.style.transformOrigin = still ? "0 0" : "50% 50%";

    const apply = () => {
      if (still) {
        el.style.transform = `scale(${host.clientWidth / baseW})`;
      } else {
        // Sin escalar: el canvas mide lo que cubre la ventana (no el contenedor), así que animar la barra lateral
        // solo recorta el fondo y no lo redibuja a otro tamaño (ese salto era el tirón). Redondeado a múltiplos de 32 px.
        const w = Math.max(window.innerWidth, window.innerHeight * 2);
        el.style.width = `${Math.ceil(w / 32) * 32}px`;
        el.style.transform = "translate(-50%, -50%)";
      }
    };
    // Redimensionar el canvas realoca buffers y atlas: se espera a que el contenedor deje de cambiar
    // (animaciones de sidebar/paneles disparan decenas de resizes seguidos).
    let timer = 0;
    const fit = () => {
      if (still || !el.style.transform) {
        apply();
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 160);
    };

    const start = async () => {
      const piece = await loadScene(scene);
      if (cancelled || !piece) return;
      // Miniaturas: se montan de una en una, cediendo el hilo entre cada una para que el modal no se congele.
      if (still) await turn();
      if (cancelled) return;
      apply();
      stop = mount(el, piece, still ? { fps: 0, motion: true } : { fps: 10, motion: true });
      // Sin parpadeo: el canvas aparece en fundido cuando ya tiene el primer fotograma.
      requestAnimationFrame(() => {
        if (!cancelled) el.style.opacity = "1";
      });
      ro = new ResizeObserver(fit);
      ro.observe(host);
    };

    if (still && typeof IntersectionObserver !== "undefined") {
      // Miniaturas: solo se calculan al hacerse visibles (hay 34).
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void start();
        }
      });
      io.observe(host);
      return () => {
        cancelled = true;
        io.disconnect();
        ro?.disconnect();
        stop?.();
      };
    }
    void start();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ro?.disconnect();
      stop?.();
    };
  }, [scene, still, cover]);

  return (
    <div ref={wrap} className={`pointer-events-none relative select-none overflow-hidden ${className}`}>
      <canvas
        ref={canvas}
        className={cover ? "absolute left-1/2 top-1/2 block" : "absolute left-0 top-0 block"}
      />
    </div>
  );
}
