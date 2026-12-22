import { html } from "hono/html";
import { icon } from "./icons.js";

export const message = (title: string, text: string, link?: { href: string; label: string }) => html`
<section class="wrap" style="padding:80px 24px;max-width:640px">
  <h1>${title}</h1>
  <p class="muted">${text}</p>
  ${link ? html`<a class="btn primary" href="${link.href}">${link.label} ${icon.right}</a>` : ""}
</section>`;

export const kioskNotice = (title: string, text: string, home?: string) => html`<main class="k-main narrow"><div class="done"><div class="tick out">${icon.alert}</div><h1 class="k-title">${title}</h1><p class="k-sub">${text}</p>
        ${home ? html`<a class="btn primary" href="${home}">Start again</a>` : ""}</div></main>`;
