import type { LandingPage } from "@mailapp/shared";
import type { ServiceRow } from "../../db/schema.js";

export type LandingState =
  | { kind: "active"; email: string }
  | { kind: "unsubscribed"; email: string }
  | { kind: "resubscribed"; email: string }
  | { kind: "invalid" }
  | { kind: "preview"; email: string };

export interface LandingRenderInput {
  config: LandingPage;
  /** Active services in the catalogue; the config decides which are shown and how. */
  services: ServiceRow[];
  state: LandingState;
  /** Where the unsubscribe form posts (the /u/<token> URL). */
  unsubscribeUrl: string;
  /** Organisation name for the page title / footer. */
  orgName: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const safeHref = (url: string): string | null => {
  const u = url.trim();
  if (!u) return null;
  if (/^mailto:/i.test(u) || /^https?:\/\//i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) return `https://${u}`;
  return null;
};

/** Which services to show, in the configured order, merged with per-service display options. */
export function selectLandingServices(config: LandingPage, services: ServiceRow[]) {
  const byId = new Map(services.filter((s) => s.isActive).map((s) => [s.id, s]));
  if (!config.services.length) {
    return [...byId.values()].map((s) => ({ service: s, showLink: true, showContact: true, contactUrl: "" }));
  }
  return config.services
    .map((c) => {
      const service = byId.get(c.serviceId);
      return service ? { service, showLink: c.showLink, showContact: c.showContact, contactUrl: c.contactUrl ?? "" } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

// Self-contained on purpose: this page is opened from an email, so it makes no external requests (system fonts, an
// inline check-mark icon) and works on any phone. Colours match the dashboard's warm white and navy.
const CSS = `
:root{color-scheme:light;--bg:#faf8f3;--card:#fff;--ink:#0f1b2d;--body:#334155;--muted:#5b6b81;--line:#e6e0d3;--soft:#f2eee5;--accent:#1f5fd1}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.top{border-bottom:1px solid var(--line);background:rgba(252,250,245,.9)}
.bar{max-width:1080px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;gap:14px}
.logo{height:38px;width:auto;mix-blend-mode:multiply;display:block}
.org{font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--muted);padding-left:14px;border-left:1px solid var(--line)}
.wrap{max-width:1080px;margin:0 auto;padding:0 24px 64px}
.hero{padding:56px 0 32px;max-width:720px}
.eyebrow{margin:0 0 10px;font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
h1{margin:0 0 14px;font-size:clamp(28px,4.4vw,42px);line-height:1.12;letter-spacing:-.025em;font-weight:700}
.intro{margin:0;font-size:17px;line-height:1.6;color:var(--body);white-space:pre-wrap;max-width:62ch}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:18px;margin-top:8px}
.card{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px;box-shadow:0 1px 2px rgba(15,27,45,.04);transition:box-shadow .15s,border-color .15s}
.card:hover{border-color:#d3ccbc;box-shadow:0 6px 20px rgba(15,27,45,.07)}
.tag{align-self:flex-start;margin:0 0 12px;padding:4px 10px;border-radius:8px;background:var(--soft);color:var(--muted);font-size:12px;font-weight:500;line-height:1.5}
.card h2{margin:0 0 8px;font-size:19px;line-height:1.3;letter-spacing:-.01em}
.card p{margin:0 0 14px;color:var(--body)}
.props{list-style:none;margin:0 0 20px;padding:0;display:grid;gap:8px}
.props li{position:relative;padding-left:26px;color:var(--body);font-size:14px;line-height:1.5}
.props li::before{content:"";position:absolute;left:0;top:.25em;width:16px;height:16px;border-radius:50%;background:#e7f6ec url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4.5 8.4l2.3 2.3 4.7-4.9' fill='none' stroke='%23166534' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/16px no-repeat}
.btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}
.btn{display:inline-flex;align-items:center;justify-content:center;padding:9px 16px;border-radius:10px;font-size:14px;font-weight:600;text-decoration:none;border:1px solid var(--ink);line-height:1.2;cursor:pointer;transition:background .12s,color .12s}
.btn.primary{background:var(--ink);color:#fff}
.btn.primary:hover{background:#1c2f4b}
.btn.ghost{background:#fff;color:var(--ink);border-color:#cfc8b8}
.btn.ghost:hover{background:var(--soft)}
.btn.small{padding:7px 13px;font-size:13px}
.notice{margin:28px 0 0;padding:14px 18px;border-radius:12px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;max-width:720px}
.notice .btns{margin-top:12px}
.resub{display:inline-block;padding:9px 16px;border-radius:10px;font-size:14px;font-weight:600;border:1px solid var(--ink);background:var(--ink);color:#fff;cursor:pointer}
.preview{display:inline-block;margin-top:24px;padding:6px 12px;border-radius:8px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:500}
.foot{margin-top:48px;padding-top:22px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:14px}
.foot .note{max-width:60ch}
.unsub{display:inline-block;padding:7px 14px;border-radius:8px;font-size:13px;border:1px solid #cfc8b8;background:#fff;color:var(--muted);cursor:pointer}
.unsub:hover{color:var(--ink);border-color:#9fa7b3}
.confirm{display:none;margin-top:12px;padding:16px 18px;border-radius:12px;background:#fff;border:1px solid var(--line);font-size:14px;color:var(--ink);max-width:380px}
.confirm.open{display:block}
.confirm .btns{margin-top:12px}
.empty{padding:28px;border:1px dashed #cfc8b8;border-radius:14px;color:var(--muted);text-align:center}
@media (max-width:640px){.bar{padding:12px 18px}.wrap{padding:0 18px 48px}.hero{padding:36px 0 22px}.intro{font-size:16px}.grid{grid-template-columns:1fr}.card{padding:20px}.org{display:none}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

/** Toggle the "are you sure?" box without any dependency; the form still works with scripts off (it just submits). */
const SCRIPT = `<script>
(function(){var b=document.getElementById('unsub-btn'),c=document.getElementById('unsub-confirm'),n=document.getElementById('unsub-no');
if(!b||!c)return;b.addEventListener('click',function(e){e.preventDefault();c.classList.add('open');b.style.display='none';});
if(n)n.addEventListener('click',function(e){e.preventDefault();c.classList.remove('open');b.style.display='';});})();
</script>`;

/** The public preferences page. Pure function: no I/O, safe to call for previews. */
export function renderLandingPage(input: LandingRenderInput): string {
  const { config, state } = input;
  const items = selectLandingServices(config, input.services);
  const contactMail = config.contactEmail ? `mailto:${config.contactEmail}` : null;

  const cards = items
    .map(({ service: s, showLink, showContact, contactUrl }) => {
      const link = showLink ? safeHref(s.url) : null;
      const contact = showContact ? safeHref(contactUrl) ?? (contactMail ? `${contactMail}?subject=${encodeURIComponent(`Question about ${s.name}`)}` : null) : null;
      const props = s.valueProps.slice(0, 3).map((p) => `<li>${esc(p)}</li>`).join("");
      const btns = [
        link ? `<a class="btn primary" href="${esc(link)}">${esc(config.linkLabel)}</a>` : "",
        contact ? `<a class="btn ghost" href="${esc(contact)}">${esc(config.contactLabel)}</a>` : "",
      ].join("");
      const audience = s.targetAudience.trim() ? `<span class="tag">For ${esc(s.targetAudience.trim())}</span>` : "";
      return `<section class="card">${audience}<h2>${esc(s.name)}</h2><p>${esc(s.description)}</p>${props ? `<ul class="props">${props}</ul>` : ""}${btns ? `<div class="btns">${btns}</div>` : ""}</section>`;
    })
    .join("");

  const resubscribeUrl = `${input.unsubscribeUrl}/resubscribe`;
  let notice = "";
  if (state.kind === "unsubscribed") {
    notice = `<div class="notice"><strong>${esc(state.email)}</strong> is unsubscribed and will not receive further emails from us.<div class="btns"><form method="post" action="${esc(resubscribeUrl)}" style="margin:0"><button class="resub" type="submit">Subscribe again</button></form></div></div>`;
  }
  if (state.kind === "resubscribed") notice = `<div class="notice">Welcome back. <strong>${esc(state.email)}</strong> is subscribed again.</div>`;
  if (state.kind === "invalid") notice = `<div class="notice" style="background:#fef2f2;border-color:#fecaca;color:#991b1b">This link is not valid or has expired.</div>`;
  if (state.kind === "preview") notice = `<span class="preview">Preview: this is how recipients see the page (buttons are disabled here)</span>`;

  const canUnsubscribe = config.showUnsubscribe && (state.kind === "active" || state.kind === "resubscribed" || state.kind === "preview");
  const disabled = state.kind === "preview" ? " disabled" : "";
  const unsubscribe = canUnsubscribe
    ? `<div><button id="unsub-btn" class="unsub" type="button"${disabled}>${esc(config.unsubscribeLabel)}</button>` +
      `<div id="unsub-confirm" class="confirm"><strong>Do you really want to leave us?</strong><div>You will not receive any further emails from us.</div>` +
      `<div class="btns"><form method="post" action="${esc(input.unsubscribeUrl)}" style="margin:0"><button class="btn primary small" type="submit"${disabled}>Yes, unsubscribe</button></form>` +
      `<button id="unsub-no" class="btn ghost small" type="button">No, stay</button></div></div></div>`
    : "";
  const footLeft = [
    config.footerNote ? esc(config.footerNote) : esc(input.orgName),
    canUnsubscribe && config.unsubscribeNote ? `<div>${esc(config.unsubscribeNote)}</div>` : "",
  ]
    .filter(Boolean)
    .join("");

  const header = `<header class="top"><div class="bar"><img class="logo" src="/brand/sgt-logo.jpeg" alt="" onerror="this.style.display='none'"><span class="org">${esc(input.orgName)}</span></div></header>`;
  const hero = `<section class="hero"><p class="eyebrow">${esc(input.orgName)}</p><h1>${esc(config.headline)}</h1>${config.intro ? `<p class="intro">${esc(config.intro)}</p>` : ""}</section>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(input.orgName)}</title><style>${CSS}</style></head><body>${header}<main class="wrap">${notice}${hero}${cards ? `<div class="grid">${cards}</div>` : `<div class="empty">We have not published any services yet.</div>`}<footer class="foot"><div class="note">${footLeft}</div>${unsubscribe}</footer></main>${canUnsubscribe ? SCRIPT : ""}</body></html>`;
}
