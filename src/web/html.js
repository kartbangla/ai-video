const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const render = (v) => (v instanceof Html ? v.s : Array.isArray(v) ? v.map(render).join('') : v == null || v === false ? '' : esc(v));
/** Template tag that escapes every value unless it is itself html`...`. */
export const html = (parts, ...vals) => new Html(parts.reduce((out, p, i) => out + p + (i < vals.length ? render(vals[i]) : ''), ''));
/** For markup that ships with the app, never for data. */
export const trusted = (s) => new Html(s);
