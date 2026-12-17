import { AUTH_SESSION_PATH } from "@eta/client-contracts";

type AccessPageLang = "en-US" | "zh-CN";

export interface AccessPageOptions {
  /** Raw `Accept-Language` request header used to pick the initial UI language. */
  acceptLanguage?: string | null | undefined;
  /** True when the browser arrived with an invalid `/?token=...` query parameter. */
  invalidToken?: boolean | undefined;
}

interface Copy {
  title: string;
  heading: string;
  reassureTitle: string;
  reassureBody: string;
  label: string;
  placeholder: string;
  submit: string;
  submitting: string;
  show: string;
  hide: string;
  whereTitle: string;
  whereUnix: string;
  whereWindows: string;
  whereCustom: string;
  whereTerminal: string;
  errEmpty: string;
  errInvalid: string;
  errOrigin: string;
  errNetwork: string;
}

const COPY: Record<AccessPageLang, Copy> = {
  "en-US": {
    title: "Eta Host — Access Token Required",
    heading: "Sign in to Eta Host",
    reassureTitle: "Normal security protection",
    reassureBody:
      "Seeing this page right after installing or starting Eta Host is completely normal — nothing is broken. Remote and token-gated hosts require your access token once per browser.",
    label: "Access token",
    placeholder: "Paste your access token",
    submit: "Continue",
    submitting: "Verifying…",
    show: "Show",
    hide: "Hide",
    whereTitle: "Where to find your token on the host machine",
    whereUnix: "macOS / Linux: ~/.eta/access-token",
    whereWindows: "Windows: %USERPROFILE%\\.eta\\access-token",
    whereCustom: "Custom path: inside your --data-dir or --token-file",
    whereTerminal: "Or check the Eta Host startup terminal output.",
    errEmpty: "Please enter your access token.",
    errInvalid:
      "Invalid access token. Check the token on your host and try again.",
    errOrigin: "This origin is not allowed to sign in to this host.",
    errNetwork:
      "Could not reach Eta Host. Check your connection and try again.",
  },
  "zh-CN": {
    title: "Eta Host — 需要访问令牌",
    heading: "登录到 Eta Host",
    reassureTitle: "这是正常的安全保护",
    reassureBody:
      "安装或启动 Eta Host 后首次打开看到此页面完全正常，并非程序出错。为防止未授权访问，每个浏览器只需输入一次访问令牌即可建立会话。",
    label: "访问令牌",
    placeholder: "粘贴访问令牌",
    submit: "继续",
    submitting: "验证中…",
    show: "显示",
    hide: "隐藏",
    whereTitle: "如何在主机上找到访问令牌",
    whereUnix: "macOS / Linux：~/.eta/access-token",
    whereWindows: "Windows：%USERPROFILE%\\.eta\\access-token",
    whereCustom: "自定义路径：查看 --data-dir 或 --token-file 指定目录",
    whereTerminal: "或查看 Eta Host 启动时的终端输出。",
    errEmpty: "请输入访问令牌。",
    errInvalid: "访问令牌无效，请核对主机上的令牌后重试。",
    errOrigin: "当前来源未被允许登录此主机。",
    errNetwork: "无法连接到 Eta Host，请检查网络后重试。",
  },
};

/**
 * Pick `zh-CN` or `en-US` from an `Accept-Language` header, respecting `q` weights
 * and falling back to `en-US` when no header is present.
 */
function resolveAccessPageLang(
  acceptLanguage: string | null | undefined,
): AccessPageLang {
  if (!acceptLanguage) return "en-US";
  let bestLang: AccessPageLang = "en-US";
  let bestQ = -1;
  for (const part of acceptLanguage.split(",")) {
    const [rawTag, ...params] = part.trim().split(";");
    const tag = (rawTag ?? "").trim().toLowerCase();
    if (!tag) continue;
    let q = 1;
    for (const p of params) {
      const m = /^q\s*=\s*([0-9.]+)$/i.exec(p.trim());
      if (m) q = Number.parseFloat(m[1] ?? "1");
    }
    if (Number.isNaN(q) || q <= 0) continue;
    if (tag === "zh" || tag.startsWith("zh-")) {
      if (q > bestQ) {
        bestQ = q;
        bestLang = "zh-CN";
      }
    } else if (tag === "en" || tag.startsWith("en-")) {
      if (q > bestQ) {
        bestQ = q;
        bestLang = "en-US";
      }
    }
  }
  return bestLang;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Render a self-contained (<10 KB) Pure Graphite HTML token gate page.
 * Never embeds host filesystem paths, OS usernames, or token values.
 */
export function renderAccessPage(options: AccessPageOptions = {}): string {
  const hasAcceptLang = Boolean(options.acceptLanguage?.trim());
  const lang = resolveAccessPageLang(options.acceptLanguage);
  const c = COPY[lang];
  const initialErr = options.invalidToken ? c.errInvalid : "";
  const copyJson = JSON.stringify(COPY).replaceAll("<", "\\u003c");
  const authPathJson = JSON.stringify(AUTH_SESSION_PATH);

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(c.title)}</title>
<style>
:root{--bg:#f6f6f7;--card:#ffffff;--elev:#f6f6f7;--ink:#111111;--muted:#6e6e6e;--line:#e4e4e7;--line-s:#cccccc;--btn:#171717;--btn-ink:#ffffff;--err-bg:#fef2f2;--err-bd:#f5c2c7;--err:#b91c1c}
@media(prefers-color-scheme:dark){:root{--bg:#0c0c0d;--card:#131315;--elev:#1b1b1e;--ink:#f4f4f5;--muted:#a1a1aa;--line:#27272a;--line-s:#3f3f46;--btn:#f4f4f5;--btn-ink:#0c0c0d;--err-bg:#2a1215;--err-bd:#7f1d1d;--err:#fca5a5}}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:var(--bg);color:var(--ink);font:400 14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;-webkit-font-smoothing:antialiased}
body{display:flex;align-items:center;justify-content:center;padding:20px}
.card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);padding:24px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px;letter-spacing:-0.01em}
.lang-btn{background:transparent;color:var(--muted);border:1px solid var(--line);padding:4px 8px;font:500 11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer}
.lang-btn:hover{color:var(--ink);border-color:var(--line-s)}
h1{margin:0 0 12px;font-size:18px;line-height:1.3;font-weight:600;letter-spacing:-0.015em}
.note{background:var(--elev);border:1px solid var(--line);padding:12px;margin-bottom:18px;font-size:13px;line-height:1.5}
.note-t{font-weight:600;margin-bottom:4px;font-size:12px}
.note-b{color:var(--muted);margin:0}
label{display:block;font-size:12px;font-weight:600;margin-bottom:6px}
.field{display:flex;border:1px solid var(--line);background:var(--elev)}
.field:focus-within{border-color:var(--ink)}
input{flex:1;min-width:0;border:0;background:transparent;color:var(--ink);padding:9px 10px;font:400 13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;outline:none}
.eye{border:0;border-left:1px solid var(--line);background:transparent;color:var(--muted);padding:0 12px;font-size:12px;cursor:pointer;white-space:nowrap}
.eye:hover{color:var(--ink)}
.err{display:none;margin-top:10px;padding:9px 10px;background:var(--err-bg);border:1px solid var(--err-bd);color:var(--err);font-size:12.5px}
.err.on{display:block}
.submit{margin-top:14px;width:100%;border:0;background:var(--btn);color:var(--btn-ink);padding:10px 14px;font:600 13px/1.3 inherit;cursor:pointer}
.submit:disabled{opacity:.6;cursor:default}
.help{margin-top:18px;padding-top:14px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}
.help-t{font-weight:600;color:var(--ink);margin-bottom:6px}
.help ul{margin:0;padding-left:16px;display:grid;gap:4px}
.help code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--ink)}
</style>
</head>
<body>
<main class="card">
  <div class="top">
    <div class="brand">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18"/><path d="M8 16V9.5a3 3 0 0 1 6 0V19"/><path d="M8 10h6"/></svg>
      <span>Eta Host</span>
    </div>
    <button type="button" id="langBtn" class="lang-btn" aria-label="Switch language">中 / EN</button>
  </div>
  <h1 id="tHeading">${escapeHtml(c.heading)}</h1>
  <div class="note">
    <div class="note-t" id="tReassureTitle">${escapeHtml(c.reassureTitle)}</div>
    <p class="note-b" id="tReassureBody">${escapeHtml(c.reassureBody)}</p>
  </div>
  <form id="authForm" novalidate>
    <label for="tok" id="tLabel">${escapeHtml(c.label)}</label>
    <div class="field">
      <input id="tok" name="token" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="off" placeholder="${escapeHtml(c.placeholder)}" autofocus>
      <button type="button" id="eyeBtn" class="eye" aria-pressed="false">${escapeHtml(c.show)}</button>
    </div>
    <div id="errBox" class="err${initialErr ? " on" : ""}" role="alert" aria-live="polite">${escapeHtml(initialErr)}</div>
    <button type="submit" id="subBtn" class="submit">${escapeHtml(c.submit)}</button>
  </form>
  <section class="help">
    <div class="help-t" id="tWhereTitle">${escapeHtml(c.whereTitle)}</div>
    <ul>
      <li id="tWhereUnix">${escapeHtml(c.whereUnix)}</li>
      <li id="tWhereWin">${escapeHtml(c.whereWindows)}</li>
      <li id="tWhereCustom">${escapeHtml(c.whereCustom)}</li>
      <li id="tWhereTerm">${escapeHtml(c.whereTerminal)}</li>
    </ul>
  </section>
</main>
<script>
(()=>{
const D=${copyJson};
const AUTH=${authPathJson};
const HAS_HDR=${hasAcceptLang ? "true" : "false"};
let lang=${JSON.stringify(lang)};
let errKey=${options.invalidToken ? '"errInvalid"' : "null"};
let busy=false;
const $=id=>document.getElementById(id);
const tok=$("tok"),eye=$("eyeBtn"),sub=$("subBtn"),err=$("errBox"),form=$("authForm");
function apply(){
  const t=D[lang];
  document.documentElement.lang=lang;
  document.title=t.title;
  $("tHeading").textContent=t.heading;
  $("tReassureTitle").textContent=t.reassureTitle;
  $("tReassureBody").textContent=t.reassureBody;
  $("tLabel").textContent=t.label;
  tok.placeholder=t.placeholder;
  eye.textContent=tok.type==="text"?t.hide:t.show;
  sub.textContent=busy?t.submitting:t.submit;
  $("tWhereTitle").textContent=t.whereTitle;
  $("tWhereUnix").textContent=t.whereUnix;
  $("tWhereWin").textContent=t.whereWindows;
  $("tWhereCustom").textContent=t.whereCustom;
  $("tWhereTerm").textContent=t.whereTerminal;
  if(errKey){err.textContent=t[errKey];err.className="err on";}else{err.textContent="";err.className="err";}
}
if(!HAS_HDR&&typeof navigator==="object"&&/^zh/i.test(navigator.language||"")){lang="zh-CN";apply();}
$("langBtn").addEventListener("click",()=>{lang=lang==="zh-CN"?"en-US":"zh-CN";apply();});
eye.addEventListener("click",()=>{
  const show=tok.type==="password";
  tok.type=show?"text":"password";
  eye.setAttribute("aria-pressed",String(show));
  eye.textContent=show?D[lang].hide:D[lang].show;
});
form.addEventListener("submit",async e=>{
  e.preventDefault();
  if(busy)return;
  const val=tok.value.trim();
  if(!val){errKey="errEmpty";apply();tok.focus();return;}
  busy=true;errKey=null;sub.disabled=true;apply();
  try{
    const res=await fetch(AUTH,{method:"POST",headers:{"X-Eta-Token":val},credentials:"same-origin"});
    if(res.status===204){
      const u=new URL(location.href);
      if(u.searchParams.has("token")){u.searchParams.delete("token");location.replace(u.pathname+u.search+u.hash);}
      else{location.reload();}
      return;
    }
    errKey=res.status===403?"errOrigin":"errInvalid";
  }catch{
    errKey="errNetwork";
  }
  busy=false;sub.disabled=false;apply();tok.focus();
});
})();
</script>
</body>
</html>`;
}
