import { createContext, ReactNode, useContext } from 'react';
import { useLiveSite } from './useLiveSite';

type LiveSite = ReturnType<typeof useLiveSite>;

const LiveSiteContext = createContext<LiveSite | null>(null);

/**
 * One live connection for the whole side menu, not one per page.
 * Always mounted, so the page does not remount when access loads; off for people without gate screens.
 */
export function LiveSiteProvider({ enabled = true, children }: { enabled?: boolean; children: ReactNode }) {
  const live = useLiveSite(enabled);
  return <LiveSiteContext.Provider value={enabled ? live : null}>{children}</LiveSiteContext.Provider>;
}

/** null for users outside the desk. */
export const useLiveOptional = () => useContext(LiveSiteContext);

export function useLive(): LiveSite {
  const live = useContext(LiveSiteContext);
  if (!live) throw new Error('LiveSiteProvider missing');
  return live;
}
