const http = require('http');

let totalRequests = 0;
let totalDurationMs = 0;

const server = http.createServer((req, res) => {
  if (req.url === '/metrics' && req.method === 'GET') {
    const avgMs = totalRequests > 0 ? totalDurationMs / totalRequests : 0;
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.writeHead(200);
    res.end(
      `# HELP api_http_requests_total Total HTTP requests\n` +
      `# TYPE api_http_requests_total counter\n` +
      `api_http_requests_total ${totalRequests}\n` +
      `# HELP api_http_duration_avg_ms Average HTTP request duration in ms\n` +
      `# TYPE api_http_duration_avg_ms gauge\n` +
      `api_http_duration_avg_ms ${avgMs.toFixed(2)}\n`
    );
    return;
  }

  const start = Date.now();
  const delay = req.url === '/transactions' ? 60 : 15;
  setTimeout(() => {
    totalRequests += 1;
    totalDurationMs += Date.now() - start;

    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/items' && req.method === 'GET') {
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'ok', endpoint: 'items' }));
    } else if (req.url === '/transactions' && req.method === 'POST') {
      res.writeHead(201);
      res.end(JSON.stringify({ status: 'created', endpoint: 'transactions' }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'not found' }));
    }
  }, delay);
});

server.listen(3000, '0.0.0.0', () => {
  console.log('API démarrée sur le port 3000');
});
