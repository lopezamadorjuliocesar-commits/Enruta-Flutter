/** Estilos propios del portal de negocios (se suman a los de la vista de repartidor: misma base mobile-first). */
export const PORTAL_STYLES = `
nav.tabs{display:flex;gap:6px;background:#fff;border:1px solid var(--line,#e5eaf0);border-radius:12px;padding:4px;margin-bottom:14px;position:sticky;top:0;z-index:2}
nav.tabs button{flex:1;min-height:44px;background:transparent;color:var(--muted,#708197);font-size:14px;padding:0 6px}
nav.tabs button.on{background:var(--blue,#1769aa);color:#fff}
.ok{background:#e6f6ee;border:1px solid #9fd8bd;color:#0f5c3d;border-radius:10px;padding:10px 12px;margin:10px 0;font-size:14px}
.card.soft{background:var(--blue-pale,#eff6fd)}
h2.section{font-size:16px;margin:18px 2px 8px;color:var(--muted,#708197);text-transform:uppercase;letter-spacing:.04em}
ul.catalog{list-style:none;margin:10px 0 0;padding:0}
ul.catalog li{display:flex;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line,#e5eaf0)}
ul.catalog .body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
ul.catalog .price{font-weight:700}
.stepper{display:flex;align-items:center;gap:6px}.stepper button{width:44px;padding:0}.stepper output{min-width:28px;text-align:center;font-weight:700}
.total{display:flex;justify-content:space-between;align-items:baseline;font-size:18px}
.sticky{position:sticky;bottom:8px;box-shadow:0 6px 24px rgba(23,42,64,.12)}
ul.lines{margin:8px 0 0;padding-left:18px}ul.lines li{margin:2px 0}
`;
