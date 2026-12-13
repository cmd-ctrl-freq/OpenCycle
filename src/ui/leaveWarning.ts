import { useEffect } from 'preact/hooks';

interface Guard { message: string }
const guards = new Set<Guard>();
let bypass = false;

/**
 * While `active`, asks before leaving the page: the browser's own prompt when the tab is closed
 * or reloaded, and `message` in a confirm box when the rider navigates inside the app (header
 * links, Back button), since hash changes don't fire `beforeunload`.
 */
export function useLeaveWarning(active: boolean, message = 'Leave this page? Your changes will be lost.') {
  useEffect(() => {
    if (!active) return;
    const g: Guard = { message };
    guards.add(g);
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => {
      guards.delete(g);
      window.removeEventListener('beforeunload', h);
    };
  }, [active, message]);
}

/** Called on every in-app navigation: true when it may go ahead (nothing to lose, or the user agreed). */
export function confirmLeave(): boolean {
  if (bypass) {
    bypass = false;
    return true;
  }
  const g = [...guards].at(-1);
  return !g || window.confirm(g.message);
}

/**
 * Guards in-app navigation. Link clicks are checked before they navigate, so a refused click
 * leaves history untouched. Back/Forward can only be seen after the fact (hashchange): a refused
 * one is undone by pushing the page we were on back. Returns a function that removes the guard.
 */
export function installLeaveGuard(onRoute: () => void): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href^="#"]') as HTMLAnchorElement | null;
    if (!a || a.target === '_blank' || a.getAttribute('href') === location.hash) return;
    if (!confirmLeave()) {
      e.preventDefault();
      return;
    }
    bypass = true; // already agreed; don't ask again on the hashchange this click causes
  };
  const onHash = (e: HashChangeEvent) => {
    if (!confirmLeave()) {
      history.pushState(null, '', e.oldURL);
      return;
    }
    onRoute();
  };
  document.addEventListener('click', onClick, true);
  window.addEventListener('hashchange', onHash);
  return () => {
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('hashchange', onHash);
  };
}

/** Navigates without asking, for a page that has just made leaving safe (e.g. it saved). */
export function navigateWithoutWarning(hash: string) {
  if (location.hash === hash) return;
  bypass = true;
  location.hash = hash;
}
