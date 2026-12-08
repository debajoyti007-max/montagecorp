import { useEffect } from 'react';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
