// Home page: private-browser start screen. Kept simple and served inline
// so the whole app lives in one process.

function homePage() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Private Browse</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;
background:#0d1117;color:#e6edf3;min-height:100vh;display:flex;
flex-direction:column;align-items:center;justify-content:center}
.wrap{width:100%;max-width:640px;padding:24px;text-align:center}
.shield{width:72px;height:72px;border-radius:20px;background:linear-gradient(135deg,#de5833,#f5a623);
display:flex;align-items:center;justify-content:center;margin:0 auto 24px;
box-shadow:0 8px 32px rgba(222,88,51,.25)}
.shield svg{width:36px;height:36px;fill:#fff}
h1{font-size:28px;font-weight:600;margin:0 0 8px;letter-spacing:-.5px}
p.sub{color:#8b949e;font-size:14px;margin:0 0 32px;line-height:1.5}
.search{display:flex;gap:10px;position:relative}
.search input{flex:1;background:#161b22;border:1px solid #30363d;color:#e6edf3;
border-radius:14px;padding:16px 20px;font-size:16px;outline:none;
transition:border-color .2s,box-shadow .2s}
.search input:focus{border-color:#de5833;box-shadow:0 0 0 3px rgba(222,88,51,.15)}
.search input::placeholder{color:#6e7681}
.search button{background:#238636;border:0;color:#fff;border-radius:14px;
padding:16px 24px;font-size:15px;font-weight:500;cursor:pointer;
transition:background .2s,transform .1s}
.search button:hover{background:#2ea043;transform:translateY(-1px)}
.search button:active{transform:translateY(0)}
.hint{color:#6e7681;font-size:13px;margin-top:20px;line-height:1.6}
.hint code{background:#161b22;padding:2px 8px;border-radius:6px;
color:#58a6ff;font-family:ui-monospace,monospace;font-size:12px}
.tips{margin-top:40px;display:grid;grid-template-columns:1fr 1fr;gap:12px;text-align:left}
.tip{background:#161b22;border:1px solid #21262d;border-radius:12px;padding:16px}
.tip .k{color:#de5833;font-size:12px;text-transform:uppercase;letter-spacing:.5px;
margin-bottom:6px;font-weight:600}
.tip .v{color:#8b949e;font-size:13px;line-height:1.5}
@media(max-width:560px){.tips{grid-template-columns:1fr}}
</style></head><body>
<div class="wrap">
  <div class="shield">
    <svg viewBox="0 0 24 24"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>
  </div>
  <h1>Private Browse</h1>
  <p class="sub">Search the web without leaving this server. Every page you open<br>is loaded and re-rendered here — no history, no cookies kept on your device.</p>
  <div class="search">
    <input id="q" placeholder="Search the web or type a URL" autofocus>
    <button onclick="go()">Browse</button>
  </div>
  <div class="hint">Or enter a full address like <code>https://en.wikipedia.org</code></div>
  <div class="tips">
    <div class="tip"><div class="k">Private search</div><div class="v">Results come from DuckDuckGo, which doesn't profile you.</div></div>
    <div class="tip"><div class="k">Any site</div><div class="v">Pages are re-rendered on the server, so blocked scripts and mixed content don't stop them from loading.</div></div>
  </div>
</div>
<script>
function go() {
  var v = document.getElementById('q').value.trim();
  if (!v) return;
  if (/^https?:\\/\\//i.test(v)) {
    location.href = '/p/' + btoa(v).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  } else if (v.includes('.') && !v.includes(' ')) {
    location.href = '/p/' + btoa('https://' + v).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  } else {
    location.href = '/search?q=' + encodeURIComponent(v);
  }
}
document.getElementById('q').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') go();
});
</script>
</body></html>`;
}

module.exports = { homePage };
