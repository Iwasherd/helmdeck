import http from 'node:http';

function compute(n) {
  const result = n * 3 + 2;
  return result;
}

function handleCompute(req, res) {
  const value = compute(13);
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end(`value=${value}\n`);
}

const port = Number(process.env.PORT || 18082);

const server = http.createServer((req, res) => {
  if (req.url === '/compute') {
    handleCompute(req, res);
    return;
  }

  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found\n');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`listening on ${port}`);
});
