/* JOY STUDIO — AI Photo Coach worker (v59)
   Runs the same pure engine as the main thread, off the UI thread. */
import { analyzeCoachFrame } from './coach-engine.js?v=59';

self.onmessage = (e) => {
  const msg = e.data || {};
  try {
    const metrics = analyzeCoachFrame(msg.frame);
    self.postMessage({ id: msg.id, metrics });
  } catch (err) {
    self.postMessage({ id: msg.id, error: String(err?.message || err) });
  }
};
