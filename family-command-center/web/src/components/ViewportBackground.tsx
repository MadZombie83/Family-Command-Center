import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/** One viewport surface outside route content, scrolling and kiosk animations. */
export function useViewportHost() {
  const [host, setHost] = useState<Element>(() => document.fullscreenElement ?? document.body);
  useEffect(() => {
    const update = () => setHost(document.fullscreenElement ?? document.body);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  return host;
}
export function ViewportBackground() {
  return createPortal(<div className="app-backdrop" aria-hidden="true" />, useViewportHost());
}
