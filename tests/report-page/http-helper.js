'use strict';

// Tiny HTTP client for the ReportPage server tests. Uses node:http, so it does
// not depend on the Jest environment exposing global fetch.

const http = require('node:http');

function request(port, options = {}) {
  const { method = 'GET', path: requestPath = '/', headers = {}, body = null } = options;

  return new Promise((resolve, reject) => {
    let payload = null;
    if (body !== null && body !== undefined) {
      if (Buffer.isBuffer(body)) payload = body;
      else if (typeof body === 'string') payload = Buffer.from(body);
      else payload = Buffer.from(JSON.stringify(body));
    }

    const requestHeaders = { ...headers };
    if (payload && requestHeaders['Content-Type'] === undefined) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    if (payload && requestHeaders['Content-Length'] === undefined) {
      requestHeaders['Content-Length'] = payload.length;
    }

    const req = http.request(
      { host: '127.0.0.1', port, method, path: requestPath, headers: requestHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (error) {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

module.exports = { request, listen, close };
