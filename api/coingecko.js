// api/coingecko.js — server-side proxy to avoid browser rate limits on CoinGecko free tier

export default async function handler(req, res) {
  const qs   = new URL(req.url, 'http://localhost').searchParams
  if (qs.get('view') === 'holder-history') {
    try {
      const { readHolderHistory } = await import('../lib/holder-history.mjs')
      const csv = await readHolderHistory()
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Cache-Control', 's-maxage=900')
      return res.status(200).send(csv)
    } catch {
      return res.status(503).json({ error: 'Holder history unavailable' })
    }
  }
  if (qs.get('job') === 'holder-snapshot') {
    const secret = process.env.CRON_SECRET
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    try {
      const { captureHolderSnapshot } = await import('../lib/holder-history.mjs')
      return res.status(200).json(await captureHolderSnapshot())
    } catch (error) {
      console.error('Holder snapshot failed', error.message)
      return res.status(502).json({ error: 'Holder snapshot failed' })
    }
  }
  const path = qs.get('path') || req.url.replace(/^\/api\/coingecko/, '')
  const url  = `https://api.coingecko.com/api/v3${path}`

  try {
    const upstream = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      cache: 'no-store',
    })
    const data = await upstream.json()
    if (upstream.status === 429) {
      return res.status(429).json({ error: 'CoinGecko rate limit' })
    }
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300')
    return res.status(200).json(data)
  } catch (err) {
    return res.status(500).json({ error: err.message || 'CoinGecko proxy error' })
  }
}
