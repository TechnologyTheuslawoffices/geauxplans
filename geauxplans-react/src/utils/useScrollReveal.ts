import { useEffect } from 'react';

// Fades `.reveal` elements up into place the first time they scroll into view.
// The hidden starting state only applies once `reveal-ready` is on <html>, so
// content stays visible if this never runs (no JS, or no IntersectionObserver).
export function useScrollReveal(): void {
  useEffect(() => {
    const root = document.documentElement;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('.reveal:not(.is-visible)'));
    if (!('IntersectionObserver' in window) || targets.length === 0) return;

    root.classList.add('reveal-ready');
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    targets.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, []);
}
