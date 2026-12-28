// Warm local production cache: node scripts/warm-cache.mjs [port]
const port = process.argv[2] || process.env.PORT || 3000;
const paths = ['/', '/products', '/offer', '/stores', '/brands'];
for (const path of paths) {
  const t = Date.now();
  try {
    const r = await fetch(`http://127.0.0.1:${port}${path}`);
    await r.arrayBuffer();
    console.log(path, r.status, `${Date.now()-t}ms`);
  } catch (e) { console.log(path, 'failed', e.message); }
}
