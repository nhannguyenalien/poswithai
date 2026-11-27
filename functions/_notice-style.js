// CSS của trang thông báo công khai, nhúng thẳng vào HTML (trang không tải gì từ bên ngoài
// ngoài ảnh và video). --a / --a2 / --al là tông màu riêng của từng cửa hàng.
export const NOTICE_STYLE = `
:root { --bg:#f5f4f1; --card:#fff; --text:#191b22; --soft:#454c5c; --muted:#6d7484; --line:#e7e4de; --shadow:0 1px 2px rgba(24,24,40,.05),0 10px 30px rgba(24,24,40,.07); }
body { --link:var(--a); }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin:0; min-height:100vh; display:flex; flex-direction:column; background:var(--bg); color:var(--text); font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; -webkit-font-smoothing:antialiased; }
a { color:var(--link); }
a:focus-visible { outline:3px solid var(--link); outline-offset:3px; }
img { display:block; }
h1,h2,h3,p { margin:0; overflow-wrap:anywhere; }
.muted { color:var(--muted); font-size:.92rem; }

.hero { position:relative; overflow:hidden; color:#fff; background:linear-gradient(135deg,var(--a),var(--a2)); padding:44px 16px 84px; }
.hero::before, .hero::after { content:""; position:absolute; border-radius:50%; background:rgba(255,255,255,.08); }
.hero::before { width:320px; height:320px; right:-80px; top:-150px; }
.hero::after { width:200px; height:200px; right:18%; bottom:-140px; }
.hero-in { position:relative; z-index:1; max-width:920px; margin:0 auto; display:flex; align-items:center; gap:18px; }
.hero-in > div { min-width:0; }
.hero h1 { font-size:clamp(1.5rem,4.5vw,2.2rem); line-height:1.25; letter-spacing:-.015em; }
.hero p { margin-top:4px; opacity:.85; }
.avatar { flex:none; display:grid; place-items:center; width:68px; height:68px; border-radius:22px; background:rgba(255,255,255,.16); border:1px solid rgba(255,255,255,.35); color:#fff; font-size:1.45rem; font-weight:800; letter-spacing:.02em; }
.hero.slim { padding:16px 16px 62px; }
.hero.slim .hero-in { max-width:720px; }
.brand { display:flex; align-items:center; gap:12px; color:#fff; text-decoration:none; min-width:0; }
.brand .avatar { width:46px; height:46px; border-radius:15px; font-size:1.05rem; }
.brand span:last-child { min-width:0; overflow-wrap:anywhere; line-height:1.35; }
.brand strong { display:block; }
.brand small { opacity:.82; font-size:.85rem; }

.wrap { position:relative; z-index:2; width:100%; margin:0 auto; padding:0 16px 40px; }
.wrap.list { max-width:952px; margin-top:-48px; }
.wrap.post { max-width:752px; margin-top:-42px; }
.wrap.solo { max-width:520px; padding-top:15vh; }
.card { background:var(--card); border:1px solid var(--line); border-radius:20px; box-shadow:var(--shadow); overflow:hidden; }

a.item { color:inherit; text-decoration:none; transition:transform .18s ease,box-shadow .18s ease; }
a.item:hover { transform:translateY(-3px); box-shadow:0 2px 4px rgba(24,24,40,.06),0 18px 40px rgba(24,24,40,.13); }
a.item:hover h2 { color:var(--link); }
.media { position:relative; aspect-ratio:16/9; background:var(--line); overflow:hidden; }
.media img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.media.blank { display:grid; place-items:center; font-size:2.6rem; background:var(--line); background:color-mix(in srgb,var(--a) 13%,var(--card)); }
.play { position:absolute; left:50%; top:50%; width:52px; height:52px; margin:-26px 0 0 -26px; border-radius:50%; background:rgba(12,12,18,.66); border:2px solid rgba(255,255,255,.9); }
.play::after { content:""; position:absolute; left:19px; top:14px; border-style:solid; border-width:10px 0 10px 16px; border-color:transparent transparent transparent #fff; }
.info { display:flex; flex-direction:column; gap:8px; padding:16px 18px 20px; min-width:0; }
.meta { display:flex; flex-wrap:wrap; align-items:center; gap:8px; color:var(--muted); font-size:.85rem; }
.pill { padding:2px 10px; border-radius:99px; font-weight:600; color:var(--link); background:var(--line); background:color-mix(in srgb,var(--a) 14%,var(--card)); }
.item h2 { font-size:1.12rem; line-height:1.38; transition:color .18s; }
.item p { color:var(--soft); font-size:.94rem; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.featured { display:block; }
.featured h2 { font-size:clamp(1.35rem,3.4vw,1.75rem); letter-spacing:-.012em; }
.featured p { font-size:1rem; -webkit-line-clamp:3; }
.featured .info { padding:22px 24px 26px; gap:10px; }
.more { margin-top:4px; color:var(--link); font-weight:650; }
.textonly { border-top:5px solid var(--a); }
.section { margin:34px 2px 14px; font-size:.82rem; font-weight:700; letter-spacing:.09em; text-transform:uppercase; color:var(--muted); }
.grid { display:grid; gap:18px; grid-template-columns:repeat(auto-fill,minmax(264px,1fr)); }
.grid .item { display:flex; flex-direction:column; }

.empty { text-align:center; padding:48px 24px; }
.empty > span { display:block; font-size:3rem; margin-bottom:8px; }
.empty h2 { font-size:1.25rem; margin-bottom:6px; }
.pager { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-top:28px; }
.button { display:inline-block; padding:10px 18px; border-radius:99px; background:var(--card); border:1px solid var(--line); font-weight:650; font-size:.94rem; text-decoration:none; text-align:center; }
.button:hover { border-color:var(--link); }
.button.primary { background:var(--a); border-color:var(--a); color:#fff; padding:13px 26px; }
.button.primary:hover { background:var(--a2); }

.cover { display:block; background:var(--line); background:color-mix(in srgb,var(--a) 9%,var(--card)); }
.cover img { width:100%; height:auto; max-height:560px; object-fit:contain; }
.body { padding:26px clamp(18px,5vw,40px) 36px; }
.post h1 { margin:8px 0 20px; padding-bottom:20px; border-bottom:1px solid var(--line); font-size:clamp(1.55rem,5vw,2.15rem); line-height:1.28; letter-spacing:-.018em; }
.prose { font-size:1.08rem; line-height:1.78; }
.prose p { margin:0 0 1.15em; }
.prose > :last-child { margin-bottom:0; }
.video { position:relative; aspect-ratio:16/9; margin:1.4em 0; border-radius:16px; overflow:hidden; background:#000; }
.video iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }
.gallery { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin-top:26px; }
.gallery a { display:block; border-radius:14px; overflow:hidden; background:var(--line); aspect-ratio:4/3; }
.gallery img { width:100%; height:100%; object-fit:cover; transition:transform .25s ease; }
.gallery a:hover img { transform:scale(1.04); }
.gallery a:last-child:nth-child(odd) { grid-column:1/-1; aspect-ratio:16/9; }
.back { text-align:center; margin-top:26px; }

footer { margin-top:auto; padding:22px 16px 30px; text-align:center; color:var(--muted); font-size:.83rem; overflow-wrap:anywhere; }

@media (min-width:760px) {
  .featured:not(.textonly) { display:grid; grid-template-columns:1.35fr 1fr; }
  .featured:not(.textonly) .media { aspect-ratio:auto; min-height:340px; }
  .featured:not(.textonly) .info { justify-content:center; }
}
@media (max-width:599px) {
  .grid { grid-template-columns:minmax(0,1fr); gap:12px; }
  .grid .item { display:grid; grid-template-columns:112px minmax(0,1fr); align-items:stretch; border-radius:16px; }
  .grid .media { aspect-ratio:auto; min-height:112px; }
  .grid .play { width:36px; height:36px; margin:-18px 0 0 -18px; }
  .grid .play::after { left:12px; top:9px; border-width:7px 0 7px 11px; }
  .grid .info { padding:12px 14px; gap:5px; justify-content:center; }
  .grid h2 { font-size:1rem; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; }
  .grid p { display:none; }
  .avatar { width:56px; height:56px; border-radius:18px; font-size:1.2rem; }
}
@media (prefers-color-scheme:dark) {
  :root { --bg:#101217; --card:#191c24; --text:#eef0f5; --soft:#c2c7d4; --muted:#959cad; --line:#2a2e39; --shadow:0 10px 30px rgba(0,0,0,.35); }
  body { --link:var(--al); }
}
@media (prefers-reduced-motion:reduce) { * { transition:none !important; } a.item:hover { transform:none; } }
`;
