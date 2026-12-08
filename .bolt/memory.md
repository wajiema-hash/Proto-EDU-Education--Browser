# Project memory

## Product intent & audience

- Self-hosted private web-browsing proxy — a personal, self-hosted analog of the DuckDuckGo private browser.
- Accepts free-text search (DuckDuckGo HTML endpoint) or full URLs; proxies arbitrary web pages/domains end-to-end.
- Privacy posture: cookies kept in server memory only (per-site, wiped on restart), no history, tracker-enabling headers stripped.
- Audience: a single user/operator of the server, not a multi-tenant product.
- Confirmed use case includes private browsing of sensitive/adult content — key concern is that nothing persists locally on device or server; no history/logging is intentional, not a gap.

## Brand personality & voice

- No brand identity defined yet; UI copy is friendly and plain (friendly error page instead of blank screens).
- User values honest, non-judgmental clarity about what the proxy does and doesn't protect.

## Visual design & UX direction

- Browser-style start screen with a central search box; search terms → private search, full addresses → direct navigation.
- Friendly, human-readable error page for unreachable sites.
- Floating toolbar injected into every proxied page, bottom-right corner, with two buttons: **Pop out** (blob URL → real Chrome tab; page carries its real site address so rewriting keeps working in the new tab) and **Home** (reset to start page for escaping stuck pages). Pattern to reuse for future in-page controls.

## Decisions, constraints & rationale

- Architecture: server fetches pages, rewrites all URLs (links, CSS, JS, images) via a dedicated URL-rewriting module so traffic continues through the proxy.
- URL tokens are URL-safe base64 — plain base64 broke on `/` and `+` in paths (fixed bug).
- Search via DuckDuckGo's HTML endpoint; results render as proxied links.
- Stack: Node.js (Express); `ws` already a dependency.
- Cross-site protections stripped server-side so proxied pages behave like direct visits.
- Server IP is visible to destination sites; hosting network/ISP can also see destination domains (SNI) — network-level, not fixable in app code.
- Network-level privacy options laid out: (1) host-level VPN — outside app; (2) built-in upstream encrypted proxy/SOCKS5 with settings page — recommended, unconfirmed; (3) Tor — rejected as impractical.
- No persistence/history/logging anywhere — deliberate privacy-by-default.
- **Web-game support (nfsu2.xyz):** WebSocket tunneling endpoint for live game connections; worker scripts special-cased to load cross-origin scripts via the proxy; cross-origin isolation headers (SharedArrayBuffer) on all proxied responses, placed at top of response handler since HTML/JS paths return early. Fixed shadowed `ws` import in connection handler.
- **Pop-out mechanism:** chose blob URL approach over other methods; popped-out page remembers its origin site so links/images/scripts keep routing through the proxy. Verified toolbar on proxied pages (including nfsu2.xyz), popped-out tab keeps rewriting, no regression on search/regular sites.
- Verification habit: no real browser — test via fetch/socket echo/header checks plus user feedback.

## Open questions & assumptions

- Will nfsu2.xyz multiplayer actually connect/play? Awaiting user testing.
- Awaiting user decision on in-app upstream proxy (SOCKS5/encrypted) with settings page.
- Reddit blocks non-browser traffic; Wikipedia image CDN throttles under rapid requests — may need spoofed headers or caching.
- JS-heavy SPAs may not fully work via HTML rewriting; no headless-browser fallback yet.
- Brave/other browser backends mentioned as alternatives; HTML-rewriting proxy chosen — user preference unconfirmed.
- Whether blob-URL pop-out works reliably across all stuck-page scenarios (frames, service workers) — only verified on the current case.