'use client';

import { useEffect, useState } from 'react';

import { networkSeconds } from '../lib/money-stream/unlocked.ts';

import type { NetworkClock } from './stream-work.ts';

/**
 * The network's time in seconds, moved on by this device once a second from
 * the last reading's `clock`; `null` while there is no reading. This is the
 * page's one timer for the wallet's streams, and it asks nothing of the
 * network: the counters are worked out from it on the page.
 */
export function useNetworkClock(clock: NetworkClock | null): number | null {
  const [at, setAt] = useState<number | null>(null);

  useEffect(() => {
    if (clock === null) {
      setAt(null);
      return undefined;
    }
    const tick = () => setAt(networkSeconds(clock, Date.now()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [clock]);

  return at;
}
