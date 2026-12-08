// URL helpers for encoding absolute targets into proxied paths.

function encodeTarget(url) {
  return Buffer.from(url, 'utf8').toString('base64url');
}

function decodeTarget(token) {
  if (!token) return null;
  let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  try {
    const url = new URL(Buffer.from(b64, 'base64').toString('utf8'));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

function proxiedUrl(targetUrl) {
  return `/p/${encodeTarget(targetUrl)}`;
}

module.exports = { encodeTarget, decodeTarget, proxiedUrl };
