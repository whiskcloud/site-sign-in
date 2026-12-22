import { html } from "hono/html";

export const demoLanding = (business: string) => html`
<section class="demo-hero wrap">
  <span class="badge accent">Live demo</span>
  <h1>${business}</h1>
  <p class="lead">Visitor and contractor sign-in, running on Whisk.</p>
  <div class="demo-actions">
    <form method="post" action="/demo/kiosk"><button class="demo-card" type="submit"><b>Try the kiosk</b><span>What visitors see on the tablet</span></button></form>
    <form method="post" action="/demo/start"><button class="demo-card" type="submit"><b>Look around</b><span>What reception and the team see</span></button></form>
  </div>
  <p class="muted small">Sample data. Nothing is sent. It all resets every night.</p>
</section>`;
