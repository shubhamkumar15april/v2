import { useEffect, type RefObject } from "react";

export type ScrollEdges = "none" | "start" | "end" | "both";

/**
 * Keeps `data-edges` on a sideways-scrolling element: the sides that have more to see, or "none" when everything fits.
 * globals.css fades those sides. It writes the attribute itself, so scrolling renders nothing again.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, onChange?: (edges: ScrollEdges) => void) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const room = element.scrollWidth - element.clientWidth;
      const start = element.scrollLeft > 4;
      const end = element.scrollLeft < room - 4;
      const edges: ScrollEdges = room <= 1 ? "none" : start && end ? "both" : start ? "start" : "end";
      if (element.dataset.edges === edges) return;
      element.dataset.edges = edges;
      onChange?.(edges);
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [ref, onChange]);
}
