const REPO = 'https://github.com/cmd-ctrl-freq/OpenCycle';
/** How to run the probe/bench and send a trainer report. */
export const GUIDE = `${REPO}/blob/main/docs/test-your-trainer.md`;
export const TESTED = `${REPO}#tested-trainers`;

/** decodeURIComponent that doesn't throw on a malformed link such as `#/ride/%` (which used to blank the app). */
export function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
