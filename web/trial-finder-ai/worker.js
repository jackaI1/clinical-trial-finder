// Standalone Cloudflare Worker for the trial finder's typing box. jacklai.ca runs the
// same handler inside its own site Worker instead (see README.md).
import { DATA } from '../trial-finder/data.js';
import { understandRequest } from './handler.js';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const cors = {
      'access-control-allow-origin': String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).includes(origin) ? origin : 'null',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      vary: 'origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Each condition's questions come from the published site, never from the request.
    const loadChunk = async file => {
      const res = await fetch(new URL(file, env.DATA_BASE));
      if (!res.ok) throw new Error(`data ${res.status}`);
      return res.json();
    };
    const res = await understandRequest(request, env, { data: DATA, loadChunk });
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};
