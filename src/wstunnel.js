// Tunnels WebSocket connections through the proxy.
// The in-page runtime rewrites `new WebSocket('wss://host/path')` to
// `/ws/<base64url target>`, and this module bridges that browser socket to
// the real one at the destination, shuffling frames both ways.

const { WebSocket, WebSocketServer } = require('ws');
const { decodeTarget } = require('./urls');
const { pipeline } = require('node:stream');

function attachWebSocketTunnel(httpServer) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  httpServer.on('upgrade', (req, socket, head) => {
    const m = /^\/ws\/([A-Za-z0-9+/=_-]+)$/.exec(req.url);
    if (!m) {
      socket.destroy();
      return;
    }
    const target = decodeTarget(m[1]);
    if (!target) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const wsUrl = target.href.replace(/^http/, 'ws');
    wss.handleUpgrade(req, socket, head, (client) => {
      wss.emit('connection', client, req, wsUrl);
    });
  });

  wss.on('connection', async (client, req, wsUrl) => {
    let upstream;
    try {
      upstream = new WebSocket(wsUrl, {
        headers: {
          // Many game servers check the browser origin / user agent
          'origin': new URL(wsUrl).origin,
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        // Needed by some engines that use ws over node-fetch style handshakes
        handshakeTimeout: 15000,
      });
    } catch (e) {
      client.close(1011, 'upstream connect failed');
      return;
    }

    const buffer = [];
    let upstreamOpen = false;
    client.on('message', (data, isBinary) => {
      if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary: isBinary });
      } else {
        buffer.push([data, isBinary]);
      }
    });
    client.on('close', (code, reason) => {
      if (upstream && upstream.readyState <= WebSocket.OPEN) {
        // Only forward valid close codes (1000 or 3000-4999)
        const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
        upstream.close(safeCode, reason);
      }
    });
    client.on('error', () => {});

    upstream.on('open', () => {
      upstreamOpen = true;
      for (const [data, isBinary] of buffer.splice(0)) {
        upstream.send(data, { binary: isBinary });
      }
    });
    upstream.on('message', (data, isBinary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
    });
    upstream.on('close', (code, reason) => {
      try {
        const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
        client.close(safeCode, reason);
      } catch {}
    });
    upstream.on('error', () => {
      try { client.close(1011, 'upstream error'); } catch {}
    });
  });

  return wss;
}

module.exports = { attachWebSocketTunnel };
