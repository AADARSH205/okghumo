import { useEffect, useRef, useState, type RefObject } from 'react';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

export function useRevealObserver(depKey?: unknown) {
  useEffect(() => {
    const els = () => Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));

    if (typeof IntersectionObserver === 'undefined' || prefersReducedMotion()) {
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
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }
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
    let rafId = 0;
    const compute = () => {
      rafId = 0;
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
      setProgress((prev) => (Math.abs(prev - next) < 0.002 ? prev : next));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [ref]);

  return progress;
}

/** Smoothly counts up numeric prefix of metric values (e.g. "14,540+", "252", "10%") when scrolled into view. */
export function useAnimatedMetric(displayValue: string, triggerRef: RefObject<HTMLElement | null>): string {
  const [shown, setShown] = useState(displayValue);
  const startedRef = useRef(false);

  useEffect(() => {
    const match = displayValue.match(/^([\d,]+)(.*)$/);
    if (!match || displayValue.includes('×') || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      setShown(displayValue);
      return;
    }

    const target = Number(match[1].replace(/,/g, ''));
    const suffix = match[2] || '';
    const el = triggerRef.current;
    if (!el || Number.isNaN(target)) return;

    let rafId = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || startedRef.current) return;
        startedRef.current = true;
        io.disconnect();

        const duration = 900;
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          const current = Math.round(target * eased);
          setShown(`${current.toLocaleString('en-IN')}${suffix}`);
          if (t < 1) rafId = window.requestAnimationFrame(step);
        };
        rafId = window.requestAnimationFrame(step);
      },
      { threshold: 0.25 }
    );

    io.observe(el);
    return () => {
      io.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [displayValue, triggerRef]);

  return shown;
}
