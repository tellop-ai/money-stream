/**
 * The example stream the page shows before any wallet is connected: made-up
 * numbers and a counter that runs, so a person sees how a stream unlocks. It
 * is on no network and names no real wallet.
 */

import type { Stream } from '../stellar/stream.ts';

const TEST_XLM = BigInt(10_000_000);

/** 100 test XLM over one hour; 20 of them were taken a while ago. */
export const EXAMPLE_STREAM: Stream = Object.freeze({
  number: 1,
  sender: 'example-sender',
  receiver: 'example-receiver',
  total: BigInt(100) * TEST_XLM,
  started: 0,
  seconds: 3_600,
  taken: BigInt(20) * TEST_XLM,
  stopped: false,
  returned: BigInt(0),
});

/** The example opens 20 minutes into its hour, so the first look already shows a part unlocked. */
export const EXAMPLE_HEAD_START = 1_200;

/**
 * The example's own clock, `elapsed` seconds after the page opened. Just
 * before its hour ends it goes back to the head start, so the example never
 * stops flowing.
 */
export function exampleAt(elapsed: number): number {
  const span = EXAMPLE_STREAM.seconds - EXAMPLE_HEAD_START;
  const passed = Number.isFinite(elapsed) && elapsed > 0 ? Math.floor(elapsed) : 0;
  return EXAMPLE_STREAM.started + EXAMPLE_HEAD_START + (passed % span);
}
