module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // فحص جاهزية البوابة
  if (req.query.health === '1') {
    return res.status(200).json({ ok: true, provider: 'vercel' });
  }

  const targetUrl = req.query.url;
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  // السماح فقط بروابط Picsart الرسمية
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const host = parsed.hostname.toLowerCase();
  const allowed =
    host === 'picsart.com' ||
    host.endsWith('.picsart.com') ||
    host.endsWith('.picsart.io') ||
    host.endsWith('.ftcdn.net');

  if (!allowed) {
    return res.status(403).json({ error: 'Only Picsart URLs are allowed' });
  }

  try {
    const isBinary = req.query.binary === '1';
    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: isBinary
          ? 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
          : 'application/json, text/html, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://picsart.com/',
        Origin: 'https://picsart.com',
      },
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');

    const arrayBuffer = await upstream.arrayBuffer();
    return res.status(upstream.status).send(Buffer.from(arrayBuffer));
  } catch (err) {
    return res.status(502).json({ error: 'Upstream fetch failed', details: String(err) });
  }
};