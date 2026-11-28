import { useEffect } from 'react';

export function useAiViewportHeight(active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof document === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      document.documentElement.style.setProperty('--ai-vh', `${Math.max(260, Math.round(vv.height))}px`);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      document.documentElement.style.removeProperty('--ai-vh');
    };
  }, [active]);
}
