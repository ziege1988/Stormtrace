// Einstiegspunkt für die direkte Bereitstellung: liefert die App aus dem eingepackten Modul statt über Cloudflare-Assets.
import app from './index.js';
import files from './static.gen.js';

const bin = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const ASSETS = {
  async fetch(req) {
    let p = new URL(req.url).pathname;
    if (p.endsWith('/')) p += 'index.html';
    const f = files[p] || files[p + '.html'];
    if (!f) return new Response('Not found', { status: 404 });
    const html = f.t.startsWith('text/html') || p === '/sw.js';
    return new Response(bin(f.b), { headers: { 'content-type': f.t, 'cache-control': html ? 'no-cache' : 'public, max-age=300' } });
  },
};
export default {
  scheduled: (e, env, ctx) => app.scheduled(e, env, ctx),
  fetch: (req, env, ctx) => app.fetch(req, { ...env, ASSETS }, ctx),
};
