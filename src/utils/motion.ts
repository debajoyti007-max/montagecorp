import { useEffect } from 'react';
import gsap from 'gsap';
import { ScrambleTextPlugin } from 'gsap/ScrambleTextPlugin';

gsap.registerPlugin(ScrambleTextPlugin);

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function scrambleRevealKeys(container: HTMLElement | null, keys: string[]): () => void {
  if (!container || keys.length === 0 || prefersReducedMotion()) {
    return () => undefined;
  }

  const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-mint-key]'));
  if (nodes.length === 0) return () => undefined;

  const ctx = gsap.context(() => {
    nodes.forEach((node, index) => {
      const targetText = keys[index] ?? node.textContent ?? '';
      gsap.fromTo(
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

  return () => ctx.revert();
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

export { gsap };
