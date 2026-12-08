// Private-browsing proxy: fetches any web page and rewrites it so all
// subresources and links go back through this server.

const express = require('express');
const http = require('node:http');
const { decodeTarget, proxiedUrl, encodeTarget } = require('./src/urls');
const { rewriteHtml, rewriteCss, rewriteJs } = require('./src/rewrite');
const { attachWebSocketTunnel } = require('./src/wstunnel');

const { homePage } = require('./src/home');

const app = express();
const server = http.createServer(app);
attachWebSocketTunnel(server);
const PORT = process.env.PORT || 3000;

// Keep the proxy's own cookies in memory only, scoped per origin site,
// so origins that require a session cookie still work without any persistence.
const cookieJars = new Map(); // host -> { name: value }

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function getCookieHeader(host) {
  const jar = cookieJars.get(host);
  if (!jar) return '';
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

function storeCookies(host, setCookieHeaders) {
  if (!setCookieHeaders || setCookieHeaders.length === 0) return;
  let jar = cookieJars.get(host);
  if (!jar) { jar = {}; cookieJars.set(host, jar); }
  for (const line of setCookieHeaders) {
    const m = /^([^=;\s]+)\s*=\s*([^;]*)/.exec(line);
    if (m) {
      if (m[2] === '' || /expires=thu, 01 jan 1970/i.test(line)) delete jar[m[1]];
      else jar[m[1]] = m[2];
    }
  }
  if (Object.keys(jar).length === 0) cookieJars.delete(host);
}

function proxiedRequestHeaders(targetUrl) {
  const h = {
    'user-agent': DESKTOP_UA,
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
  };
  const cookie = getCookieHeader(targetUrl.hostname);
  if (cookie) h['cookie'] = cookie;
  return h;
}

function errorPage(title, message, retryUrl) {
  return `<!doctype html><html><head><meta charset="utf-8">
<title>${title}</title><style>
body{font-family:system-ui,sans-serif;background:#161b22;color:#e6edf3;display:flex;
align-items:center;justify-content:center;height:100vh;margin:0}
.card{max-width:480px;text-align:center;padding:32px}
h1{font-size:20px;margin:0 0 8px}p{color:#8b949e;line-height:1.5;font-size:14px}
button{background:#238636;color:#fff;border:0;border-radius:8px;padding:10px 20px;
font-size:14px;cursor:pointer;margin-top:16px}
</style></head><body><div class="card"><h1>${title}</h1><p>${message}</p>
${retryUrl ? `<button onclick="location.href='${retryUrl}'">Try again</button>` : ''}
</div></body></html>`;
}

app.get('/', (req, res) => res.send(homePage()));

// ── DuckDuckGo search results (HTML endpoint, no API key needed) ────────────
app.get('/search', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  if (!q) return res.redirect('/');
  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  try {
    const r = await fetch(ddgUrl, {
      headers: {
        'user-agent': DESKTOP_UA,
        'accept': 'text/html,application/xhtml+xml',
      },
    });
    const html = await r.text();

    // Parse results out of the HTML endpoint's markup
    const results = [];
    const linkRe = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    const snippets = [];
    let sm;
    while ((sm = snippetRe.exec(html)) !== null) {
      snippets.push(sm[1].replace(/<[^>]+>/g, ''));
    }
    let m;
    let idx = 0;
    while ((m = linkRe.exec(html)) !== null) {
      let href = m[1];
      // DDG wraps results in a redirect: //duckduckgo.com/l/?uddg=<encoded>
      const uddg = /[?&]uddg=([^&]+)/.exec(href);
      if (uddg) href = decodeURIComponent(uddg[1]);
      if (href.startsWith('//')) href = 'https:' + href;
      let title = m[2].replace(/<[^>]+>/g, '').trim();
      if (!href.startsWith('http')) continue;
      let host = '';
      try { host = new URL(href).hostname.replace(/^www\./, ''); } catch {}
      results.push({ href, title, host, snippet: snippets[idx] || '' });
      idx++;
      if (results.length >= 20) break;
    }

    res.send(`<!doctype html><html><head><meta charset="utf-8">
<title>${q.replace(/</g, '&lt;')} — Search</title><style>
*{box-sizing:border-box}
body{font-family:system-ui,sans-serif;background:#161b22;color:#e6edf3;margin:0}
.top{position:sticky;top:0;background:#161b22ee;backdrop-filter:blur(8px);
padding:12px 20px;border-bottom:1px solid #30363d;display:flex;gap:12px;align-items:center}
.logo{color:#de5833;font-weight:700;text-decoration:none;font-size:18px;white-space:nowrap}
form{flex:1;display:flex;gap:8px;max-width:640px}
input{flex:1;background:#0d1117;border:1px solid #30363d;color:#e6edf3;
border-radius:8px;padding:9px 14px;font-size:14px;outline:none}
input:focus{border-color:#de5833}
button{background:#21262d;border:1px solid #30363d;color:#e6edf3;border-radius:8px;
padding:9px 18px;cursor:pointer}
.results{max-width:720px;margin:24px auto;padding:0 20px}
.r{margin-bottom:28px}
.r a{color:#58a6ff;text-decoration:none;font-size:17px}
.r a:hover{text-decoration:underline}
.r .host{color:#8b949e;font-size:12px;margin-bottom:4px}
.r .snip{color:#8b949e;font-size:14px;margin-top:6px;line-height:1.5}
.count{color:#8b949e;font-size:13px;margin-bottom:20px}
</style></head><body>
<div class="top"><a class="logo" href="/">Privacy</a>
<form onsubmit="location.href='/search?q='+encodeURIComponent(this.q.value);return false">
<input name="q" value="${q.replace(/"/g, '&quot;').replace(/</g, '&lt;')}" autofocus>
<button>Search</button></form></div>
<div class="results">
${results.length ? `<div class="count">${results.length} results</div>` :
`<div class="count">No results found for this search.</div>`}
${results.map((r) => `<div class="r">
<div class="host">${r.host}</div>
<a href="${proxiedUrl(r.href)}" data-px-target="${proxiedUrl(r.href)}">${r.title || r.host}</a>
<div class="snip">${r.snippet}</div></div>`).join('\n')}
</div></body></html>`);
  } catch (e) {
    res.status(502).send(errorPage('Search failed', 'Could not reach the search service.', '/'));
  }
});

// ── The proxy itself: /p/<base64 target> ─────────────────────────────────────
app.use('/p/:token', async (req, res) => {
  const targetUrl = decodeTarget(req.params.token);
  if (!targetUrl) {
    return res.status(400).send(errorPage('Invalid address', 'The requested page address could not be read.', '/'));
  }

  try {
    // Cross-origin isolation: WebAssembly engines that use SharedArrayBuffer
    // or high-resolution timers need these headers to boot at all. Must be on
    // every proxied response (HTML, JS, wasm, assets) or the game won't start.
    res.set('cross-origin-opener-policy', 'same-origin');
    res.set('cross-origin-embedder-policy', 'require-corp');
    res.set('cross-origin-resource-policy', 'cross-origin');

    const headers = { ...proxiedRequestHeaders(targetUrl), ...filterHeaders(req.headers) };
    // Route through the proxy for relative fetches; strip our own host header
    delete headers.host;
    delete headers.cookie;
    const cookie = getCookieHeader(targetUrl.hostname);
    if (cookie) headers['cookie'] = cookie;

    const upstream = await fetch(targetUrl.href, {
      method: req.method === 'HEAD' ? 'GET' : req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : req,
      redirect: 'manual',
    });

    const setCookies = [];
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() === 'set-cookie') setCookies.push(v);
    });
    if (setCookies.length) storeCookies(targetUrl.hostname, setCookies);

    // Follow redirects ourselves so the browser never leaves the proxy
    if ([301, 302, 303, 307, 308].includes(upstream.status)) {
      const loc = upstream.headers.get('location');
      if (loc) {
        const next = new URL(loc, targetUrl);
        if (next.protocol === 'http:') next.protocol = 'https:';
        return res.redirect(upstream.status === 303 ? 303 : upstream.status, proxiedUrl(next.href));
      }
    }

    const contentType = upstream.headers.get('content-type') || '';

    // HTML: rewrite everything
    if (contentType.includes('text/html') || contentType.includes('xhtml')) {
      const html = await upstream.text();
      let rewritten;
      try { rewritten = rewriteHtml(html, targetUrl); }
      catch (e) { rewritten = html; }
      return res.status(upstream.status).type('text/html').send(rewritten);
    }

    // CSS: rewrite url() references
    if (contentType.includes('text/css')) {
      const css = await upstream.text();
      return res.status(upstream.status).type('text/css').send(rewriteCss(css, targetUrl));
    }

    // JS: rewrite absolute and root-relative string URLs
    if (contentType.includes('javascript') || contentType.includes('ecmascript')) {
      const js = await upstream.text();
      return res.status(upstream.status).type('application/javascript').send(rewriteJs(js, targetUrl));
    }

    // Images, fonts, JSON, video, everything else: stream as-is
    res.status(upstream.status);
    res.set('content-type', contentType || 'application/octet-stream');
    res.set('access-control-allow-origin', '*');
    const cache = upstream.headers.get('cache-control');
    if (cache) res.set('cache-control', cache);
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
      }
      res.end(Buffer.concat(chunks));
    } else {
      res.end();
    }
  } catch (e) {
    res.status(502).send(errorPage(
      'Could not load this page',
      `The site may be unreachable or blocking automated access. (${e.message})`,
      req.originalUrl
    ));
  }
});

function filterHeaders(incoming) {
  const out = {};
  const ALLOW = ['accept', 'accept-language', 'range', 'referer', 'content-type', 'origin'];
  for (const k of ALLOW) {
    if (incoming[k]) out[k] = incoming[k];
  }
  return out;
}

app.use(express.json());

// Form POSTs to the proxy (e.g. login forms) become GETs through the proxy
app.post('/p/:token', async (req, res) => {
  res.redirect(307, req.originalUrl);
});

server.listen(PORT, () => {
  console.log(`Private browsing proxy running on http://localhost:${PORT}`);
});
