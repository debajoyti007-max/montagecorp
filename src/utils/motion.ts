import { useEffect } from 'react';
import type { QualityTier } from '../types/portal.ts';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useCardSpotlight(quality: QualityTier): void {
  useEffect(() => {
    if (typeof window === 'undefined' || quality === 'eco' || prefersReducedMotion()) {
      return;
    }
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    if (coarse) return;

    let rafId = 0;
    let clientX = 0;
    let clientY = 0;

    const flush = () => {
      rafId = 0;
      const cards = document.querySelectorAll<HTMLElement>('.cyber-frame, .product-card, .kpi-card');
      if (cards.length === 0) return;

      const viewH = window.innerHeight || 1;
      const visible: Array<{ el: HTMLElement; rect: DOMRect }> = [];
      for (let i = 0; i < cards.length; i++) {
        const el = cards[i];
        const rect = el.getBoundingClientRect();
        if (rect.bottom >= -40 && rect.top <= viewH + 40) {
          visible.push({ el, rect });
        }
      }
      for (let i = 0; i < visible.length; i++) {
        const { el, rect } = visible[i];
        el.style.setProperty('--mx', `${clientX - rect.left}px`);
        el.style.setProperty('--my', `${clientY - rect.top}px`);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      clientX = e.clientX;
      clientY = e.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [quality]);
}

export function scrambleRevealKeys(container: HTMLElement | null, keys: string[]): () => void {
  if (!container || keys.length === 0 || prefersReducedMotion()) {
    return () => undefined;
  }

  let aborted = false;
  let revertFn: (() => void) | undefined;

  void Promise.all([import('gsap'), import('gsap/ScrambleTextPlugin')])
    .then(([gsapMod, scrambleMod]) => {
      if (aborted) return;
      const gsapInstance = gsapMod.default;
      gsapInstance.registerPlugin(scrambleMod.ScrambleTextPlugin);
      const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-mint-key]'));
      if (nodes.length === 0) return;

      const ctx = gsapInstance.context(() => {
        nodes.forEach((node, index) => {
          const targetText = keys[index] ?? node.textContent ?? '';
          gsapInstance.fromTo(
            node,
            { opacity: 0.45 },
            {
              opacity: 1,
              duration: 0.36,
              delay: index * 0.04,
              ease: 'power2.out',
              scrambleText: {
                text: targetText,
                chars: '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ-',
                speed: 0.55
              }
            }
          );
        });
      }, container);

      revertFn = () => ctx.revert();
    })
    .catch(() => {});

  return () => {
    aborted = true;
    revertFn?.();
  };
}

export function useEscapeKey(active: boolean, onEscape: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscape();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onEscape]);
}
