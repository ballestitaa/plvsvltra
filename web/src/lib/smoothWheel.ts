import { useEffect } from "react";

/**
 * Scroll suave con rueda: en vez de saltar, interpola scrollTop hacia el destino
 * (lerp por frame). Solo para la rueda del ratón; el teclado y la barra usan el nativo.
 */
export function useSmoothWheel(el: HTMLElement | null, factor = 0.12) {
  useEffect(() => {
    if (!el) return;
    let target = el.scrollTop;
    let raf = 0;
    let animating = false;

    const step = () => {
      const diff = target - el.scrollTop;
      if (Math.abs(diff) < 0.5) {
        el.scrollTop = target;
        animating = false;
        return;
      }
      el.scrollTop += diff * factor;
      raf = requestAnimationFrame(step);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaMode !== 0) return;
      e.preventDefault();
      const max = el.scrollHeight - el.clientHeight;
      target = Math.max(0, Math.min(max, (animating ? target : el.scrollTop) + e.deltaY));
      if (!animating) {
        animating = true;
        raf = requestAnimationFrame(step);
      }
    };

    // Si el usuario arrastra la barra o usa teclado, resincroniza el destino.
    const onScrollNative = () => {
      if (!animating) target = el.scrollTop;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("scroll", onScrollNative, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", onScrollNative);
      cancelAnimationFrame(raf);
    };
  }, [el, factor]);
}
