import { useEffect, useState, type RefObject } from 'react';

export function useRevealObserver(depKey?: unknown) {
  useEffect(() => {
    const els = () => Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (typeof IntersectionObserver === 'undefined' || reduced) {
      els().forEach((el) => el.classList.add('in'));
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08 }
    );

    const observeAll = () => {
      els().forEach((el) => {
        if (!el.classList.contains('in')) io.observe(el);
      });
    };

    observeAll();
    const mo = new MutationObserver(observeAll);
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [depKey]);
}

export function useScrollProgress(ref: RefObject<HTMLElement | null>): number {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 0;
      const denom = rect.height > vh + 20 ? rect.height - vh : Math.max(rect.height, vh, 1);
      if (denom <= 0) {
        setProgress(0);
        return;
      }
      const next = Math.max(0, Math.min(1, -rect.top / denom));
      setProgress(next);
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [ref]);

  return progress;
}
