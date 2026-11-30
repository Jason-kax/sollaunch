
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({
      error: 'Method not allowed'
    });
  }

  const rpcUrl = process.env.HELIUS_RPC_URL;

  if (!rpcUrl) {
    return res.status(500).json({
      error: 'HELIUS_RPC_URL is not configured'
    });
  }

  try {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(req.body)
    });

    const data = await response.text();

    res.status(response.status);
    res.setHeader(
      'Content-Type',
      response.headers.get('content-type') || 'application/json'
    );

    return res.send(data);
  } catch (error) {
    console.error('Helius RPC proxy error:', error);

    return res.status(502).json({
      error: 'Helius RPC request failed'
    });
  }
}
