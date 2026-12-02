import { useEffect } from 'react';

let activeConsumers = 0;

export function useAiViewportHeight(active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof document === 'undefined') return;
    activeConsumers += 1;
    const vv = window.visualViewport;

    const update = () => {
      const height = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty('--ai-vh', `${Math.max(260, Math.round(height))}px`);
    };

    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      activeConsumers = Math.max(0, activeConsumers - 1);
      if (activeConsumers === 0) {
        document.documentElement.style.removeProperty('--ai-vh');
      }
    };
  }, [active]);
}
