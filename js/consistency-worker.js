/* JOY STUDIO — Session Consistency worker (v59)
   Computes per-image statistics off the UI thread with the same pure engine
   as the main thread. */
import { imageStats, classifyLighting } from './consistency-engine.js?v=59';

self.onmessage = (e) => {
  const msg = e.data || {};
  try {
    const results = (msg.frames || []).map((f) => {
      const stats = imageStats(f);
      return { id: f.id, error: stats ? null : 'empty-frame', stats, lighting: stats ? classifyLighting(stats) : null };
    });
    self.postMessage({ id: msg.id, results });
  } catch (err) {
    self.postMessage({ id: msg.id, error: String(err?.message || err) });
  }
};
