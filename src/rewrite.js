// Rewrites HTML, CSS and JS so every resource, link and fetch inside a page
// goes back through the proxy instead of hitting the origin directly.

const cheerio = require('cheerio');
const { proxiedUrl } = require('./urls');

function isRewritable(u) {
  return ['http:', 'https:'].includes(u.protocol);
}

function makeResolver(targetUrl) {
  return (raw) => {
    if (!raw) return null;
    try {
      if (raw.startsWith('data:') || raw.startsWith('blob:')) return null;
      if (raw.startsWith('#') || raw.startsWith('javascript:')) return null;
      if (raw.startsWith('about:')) return null;
      // Upgrade protocol-relative and http URLs to https
      const abs = new URL(raw, targetUrl);
      if (!isRewritable(abs)) return null;
      if (abs.protocol === 'http:') abs.protocol = 'https:';
      return proxiedUrl(abs.href);
    } catch {
      return null;
    }
  };
}

// JS string-literal URL attributes: fetch('/api'), axios('/x'), location='/p'
function rewriteJsStringAssigns(code, resolve) {
  let out = '';
  let i = 0;
  const len = code.length;
  let lastQuote = null;
  let tokStart = -1;

  while (i < len) {
    const ch = code[i];
    if (lastQuote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === lastQuote) {
        const literal = code.slice(tokStart, i + 1);
        const inner = literal.slice(1, -1);
        let replaced = false;
        if (inner.length > 0 && inner.length < 2048 && !inner.includes(' ') &&
            (inner[0] === '/' || /^[a-z][a-z0-9+.-]*:\/\//i.test(inner))) {
          const abs = resolve(inner);
          if (abs) {
            out += `'${abs.replace(/'/g, "\\'")}'`;
            replaced = true;
          }
        }
        if (!replaced) out += literal;
        lastQuote = null;
        tokStart = -1;
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      lastQuote = ch;
      tokStart = i;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  if (lastQuote) out += code.slice(tokStart);
  return out;
}

function rewriteJs(code, targetUrl) {
  const resolve = makeResolver(targetUrl);

  // Bypass CSP for dynamically created scripts / workers
  let out = code.replace(
    /(\bdocument\.head\.appendChild\b|\bdocument\.body\.appendChild\b)/g,
    '(window.__noCspAppendChild||$1)'
  );
  out = out.replace(
    /\bnew\s+Worker\s*\(\s*(['"])([^'"]+)\1\s*(?:,\s*\{[^}]*\})?\)/g,
    (m, q, raw) => {
      const abs = resolve(raw);
      return abs ? `new Worker('${abs.replace(/'/g, "\\'")}')` : m;
    }
  );

  return rewriteJsStringAssigns(out, resolve);
}

function rewriteCss(css, targetUrl) {
  const resolve = makeResolver(targetUrl);
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, raw) => {
    if (raw.startsWith('data:')) return m;
    const abs = resolve(raw);
    return abs ? `url("${abs.replace(/"/g, '\\"')}")` : m;
  });
}

function rewriteHtml(html, targetUrl) {
  const $ = cheerio.load(html);
  const resolve = makeResolver(targetUrl);

  // Strip protections that would block proxied subresources
  $('meta[http-equiv="Content-Security-Policy"]').remove();
  $('meta[http-equiv="Content-Security-Policy-Report-Only"]').remove();
  $('meta[name="referrer"]').remove();
  $('[integrity]').each((_, el) => $(el).removeAttr('integrity'));
  $('[nonce]').each((_, el) => $(el).removeAttr('nonce'));
  $('base').each((_, el) => $(el).remove());

  const REWRITABLE = {
    src: ['img', 'script', 'iframe', 'source', 'video', 'audio', 'track', 'embed'],
    href: ['link', 'a', 'area'],
    action: ['form'],
    poster: ['video'],
    'data-src': ['img', 'iframe', 'source', 'video', 'audio'],
    'data-srcset': ['img', 'source'],
    'data-href': ['a', 'link'],
    srcset: ['img', 'source'],
  };

  for (const [attr, tags] of Object.entries(REWRITABLE)) {
    $(`${tags.join(',')}`).each((_, el) => {
      const $el = $(el);
      if (!$el.is(`[${attr}]`)) return;
      const raw = $el.attr(attr);
      if (!raw) return;
      if (attr === 'srcset' || attr === 'data-srcset') {
        const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
        const rewritten = parts.map((part) => {
          const [u, ...desc] = part.split(/\s+/);
          const abs = resolve(u);
          return abs ? [abs, ...desc].join(' ') : part;
        }).join(', ');
        if (rewritten) $el.attr(attr, rewritten);
        return;
      }
      const abs = resolve(raw);
      if (abs) {
        if (attr === 'href' && el.tagName === 'a') {
          $el.attr('data-px-target', abs);
        }
        $el.attr(attr, abs);
      }
    });
  }

  // Inline styles carrying url()
  $('[style]').each((_, el) => {
    const s = $(el).attr('style');
    if (s && s.includes('url(')) $(el).attr('style', rewriteCss(s, targetUrl));
  });
  $('style').each((_, el) => {
    const s = $(el).html();
    if (s && s.includes('url(')) $(el).html(rewriteCss(s, targetUrl));
  });

  // Inline scripts
  $('script:not([src])').each((_, el) => {
    const s = $(el).html();
    if (s && s.length > 0) $(el).html(rewriteJs(s, targetUrl));
  });

  // Inline event handlers
  const EV = /^on[a-z]+$/;
  $('*').each((_, el) => {
    if (el.type !== 'tag' || !el.attribs) return;
    for (const name of Object.keys(el.attribs)) {
      if (EV.test(name) && el.attribs[name].includes('location') === false) continue;
      if (EV.test(name)) {
        el.attribs[name] = rewriteJs(el.attribs[name], targetUrl);
      }
    }
  });

  // Runtime helper: intercept future dynamic requests, links, form posts.
  // The hidden element carries the real target URL so a blob pop-out of this
  // page keeps rewriting to the same site.
  const helper = `<script data-px-target="${targetUrl.href.replace(/"/g, '&quot;')}">${RUNTIME_SNIPPET}</script>` +
    `<div id="__px-target" data-target="${targetUrl.href.replace(/"/g, '&quot;')}" style="display:none"></div>`;
  if ($('head').length) $('head').prepend(helper);
  else if ($('body').length) $('body').prepend(helper);
  else $.root().append(helper);

  return $.html();
}

const RUNTIME_SNIPPET = `
(function() {
  var PX = '/p/';
  function abs(u) {
    try {
      if (u.startsWith(PX) || u.startsWith('data:') || u.startsWith('blob:') ||
          u.startsWith('about:') || u.startsWith('#')) return null;
      if (u.startsWith('javascript:')) return null;
      var target = currentTarget();
      if (!target) return null;
      var a = new URL(u, target);
      if (a.protocol !== 'http:' && a.protocol !== 'https:') return null;
      if (a.protocol === 'http:') a.protocol = 'https:';
      return PX + btoa(a.href).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    } catch (e) { return null; }
  }
  function currentTarget() {
    try {
      if (location.pathname.startsWith(PX)) {
        var rest = location.pathname.slice(PX.length);
        var target = atob(rest.replace(/-/g, '+').replace(/_/g, ''));
        while (target.length % 4) target += '=';
        return target;
      }
      // Blob pop-out mode: the original target is stashed on the document
      if (document.currentScript && document.currentScript.getAttribute('data-px-target')) {
        return document.currentScript.getAttribute('data-px-target');
      }
      var el = document.getElementById('__px-target');
      return el ? el.getAttribute('data-target') : null;
    } catch (e) { return null; }
  }
  window.__pxAbs = abs;

  var of = window.fetch;
  window.fetch = function(input, init) {
    try {
      if (typeof input === 'string') {
        var a = abs(input); if (a) input = a;
      } else if (input && input.url) {
        var a2 = abs(input.url);
        if (a2) input = new Request(a2, input);
      }
    } catch (e) {}
    return of.call(window, input, init);
  };

  // WebSocket: tunnel live game / chat connections through the proxy
  var RealWS = window.WebSocket;
  function PatchedWS(url, protocols) {
    try {
      var a = abs(String(url).replace(/^ws(s?):/, 'http$1:'));
      if (a) url = ('/ws/' + a.slice(3));
      else if (String(url).indexOf('/ws/') === 0) url = url;
    } catch (e) {}
    if (protocols === undefined) return new RealWS(url);
    return new RealWS(url, protocols);
  }
  PatchedWS.prototype = RealWS.prototype;
  PatchedWS.CONNECTING = 0; PatchedWS.OPEN = 1; PatchedWS.CLOSING = 2; PatchedWS.CLOSED = 3;
  Object.defineProperty(PatchedWS, 'name', { value: 'WebSocket' });
  window.WebSocket = PatchedWS;
  var XHR = window.XMLHttpRequest.prototype.open;
  window.XMLHttpRequest.prototype.open = function(m, u) {
    var a = null; try { a = abs(u); } catch (e) {}
    var args = Array.prototype.slice.call(arguments);
    if (a) args[1] = a;
    return XHR.apply(this, args);
  };
  var WO = window.open;
  window.open = function(u) {
    var a = null; try { a = u ? abs(u) : null; } catch (e) {}
    return WO.apply(window, a ? [a] : Array.prototype.slice.call(arguments));
  };

  // Workers: rewrite cross-origin worker URLs to proxied same-origin URLs
  var RealWorker = window.Worker;
  window.Worker = function(url, opts) {
    var a = null; try { a = abs(String(url)); } catch (e) {}
    if (a) {
      // Workers can't fetch cross-origin scripts, so fetch the (rewritten)
      // source as a blob and run it from there.
      return new RealWorker(URL.createObjectURL(new Blob(
        ["importScripts('" + a.replace(/'/g, "\\'") + "');"],
        { type: 'application/javascript' }
      )), opts);
    }
    return new RealWorker(url, opts);
  };
  window.Worker.prototype = RealWorker.prototype;
  try {
    Object.defineProperty(window, 'localStorage', {
      get: function() {
        console.warn('localStorage is disabled in private mode');
        return { getItem: function(){return null}, setItem: function(){},
                 removeItem: function(){}, clear: function(){}, key: function(){return null},
                 length: 0 };
      }
    });
  } catch (e) {}

  document.addEventListener('click', function(ev) {
    var a = ev.target.closest && ev.target.closest('a');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.startsWith('#') || href.startsWith('javascript:')) return;
    ev.preventDefault();
    window.location.href = a.href;
  }, true);

  document.addEventListener('submit', function(ev) {
    var form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    var method = (form.getAttribute('method') || 'GET').toUpperCase();
    if (method === 'POST') { ev.preventDefault(); return; }
    ev.preventDefault();
    var abs2 = abs(form.getAttribute('action') || location.href);
    var u = new URL(abs2 || location.href, location.origin);
    var fd = new FormData(form);
    u.search = '';
    var params = new URLSearchParams();
    fd.forEach(function(v, k) { if (typeof v === 'string') params.append(k, v); });
    u.search = params.toString();
    window.location.href = u.href;
  }, true);

  var WAC = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    try {
      var n = String(name).toLowerCase();
      if ((n === 'href' || n === 'src') && typeof value === 'string') {
        var a = abs(value); if (a) value = a;
      }
    } catch (e) {}
    return WAC.call(this, name, value);
  };

  // ── Private Browse toolbar: pop out + home ──────────────────────────────
  // "Pop out" writes the current page's HTML to a blob and opens it as a real
  // top-level tab (blob URLs keep full-page state and escape any embedding).
  // "Home" returns to the proxy start page.
  var POP_FLAG = '__pxPopped';
  function currentTarget() {
    try {
      var rest = location.pathname.slice(PX.length);
      var target = atob(rest.replace(/-/g, '+').replace(/_/g, ''));
      while (target.length % 4) target += '=';
      return target;
    } catch (e) { return null; }
  }
  function buildToolbar() {
    try {
      if (document.getElementById('__px-toolbar')) return;
      var bar = document.createElement('div');
      bar.id = '__px-toolbar';
      bar.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;' +
        'display:flex;gap:8px;font-family:system-ui,sans-serif';
      function mkBtn(label, title, fn) {
        var b = document.createElement('button');
        b.textContent = label; b.title = title;
        b.style.cssText = 'background:#161b22;color:#e6edf3;border:1px solid #30363d;' +
          'border-radius:9999px;padding:10px 16px;font-size:13px;cursor:pointer;' +
          'box-shadow:0 4px 16px rgba(0,0,0,.4)';
        b.addEventListener('mouseenter', function(){ b.style.background = '#21262d'; });
        b.addEventListener('mouseleave', function(){ b.style.background = '#161b22'; });
        b.addEventListener('click', fn);
        return b;
      }
      var target = currentTarget();
      bar.appendChild(mkBtn('⌂ Home', 'Back to the Private Browse start page', function() {
        window.location.href = '/';
      }));
      if (target) {
        bar.appendChild(mkBtn('⧉ Pop out', 'Open this page in its own browser tab', function() {
          var w = window.open('', '_blank');
          if (!w) { alert('Pop-up blocked. Allow pop-ups for this site to pop out.'); return; }
          var blob = new Blob(['<!doctype html>', document.documentElement.outerHTML],
                              { type: 'text/html' });
          var blobUrl = URL.createObjectURL(blob);
          w.location.href = blobUrl;
          setTimeout(function(){ URL.revokeObjectURL(blobUrl); }, 30000);
        }));
      }
      document.body.appendChild(bar);
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildToolbar);
  } else {
    buildToolbar();
  }
})();
`;

module.exports = { rewriteHtml, rewriteCss, rewriteJs };
