// Packt die App-Dateien (public/) in ein Modul, damit der Worker sie ohne Cloudflare-„Assets“ ausliefern kann.
// Nötig für Bereitstellungen aus Umgebungen, in denen der Assets-Upload nicht möglich ist (siehe wrangler.direct.toml).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
const root = new URL('../../public/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const files = {};
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else {
  const t = TYPES[extname(f)] || 'application/octet-stream';
  files['/' + relative(root, p)] = { t, b: readFileSync(p).toString('base64') };
} } })(root);
writeFileSync(new URL('../src/static.gen.js', import.meta.url), `// automatisch erzeugt – nicht bearbeiten\nexport default ${JSON.stringify(files)};\n`);
console.log(`${Object.keys(files).length} Dateien gepackt`);
