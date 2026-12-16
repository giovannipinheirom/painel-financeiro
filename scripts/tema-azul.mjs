// Gera o TEMA AZUL a partir do tema escuro: copia todas as regras do modo escuro (as que usam
// data-theme="dark") trocando os cinzas neutros por tons de azul-marinho. Cores com tom próprio
// (verde, vermelho, amarelo, roxo e azul da marca) ficam como estão.
// O bloco gerado fica no fim de public/styles.css, entre os comentários "tema azul (gerado)".
// Depois de mudar o tema escuro, rode:  node scripts/tema-azul.mjs
import fs from 'node:fs';

const ARQ = new URL('../public/styles.css', import.meta.url);
const INI = '/* ===== tema azul (gerado por scripts/tema-azul.mjs: não edite à mão) ===== */';
const FIM = '/* ===== fim do tema azul ===== */';

let css = fs.readFileSync(ARQ, 'utf8');
const i0 = css.indexOf(INI);
if (i0 >= 0) css = css.slice(0, i0).trimEnd() + '\n';

// ---- cores ----
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2;
  if (M === m) return [0, 0, l];
  const d = M - m, s = l > .5 ? d / (2 - M - m) : d / (M + m);
  const h = M === r ? (g - b) / d + (g < b ? 6 : 0) : M === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgb(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}
// cinza neutro (ou o cinza arroxeado do tema escuro) -> azul-marinho com a mesma luminosidade
function azular(r, g, b) {
  const [, s, l] = hsl(r, g, b);
  if (s > 0.22 || l > 0.97 || l < 0.02) return null;          // tem cor própria, branco ou preto: mantém
  if (l < 0.40) return rgb(218, 0.52 - l * 0.45, Math.min(0.42, l * 1.1 + 0.02)); // fundos: marinho
  if (l < 0.65) return rgb(216, 0.26, l);                       // bordas e cinzas médios
  return rgb(214, 0.32, l);                                     // textos claros: levemente azulados
}
const hex = v => '#' + v.map(x => x.toString(16).padStart(2, '0')).join('');
function trocarCores(txt) {
  return txt
    .replace(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, (m, h) => {
      const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
      const n = azular(parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16));
      return n ? hex(n) : m;
    })
    .replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,\s*[\d.]+\s*)?\)/g, (m, r, g, b, a) => {
      const n = azular(+r, +g, +b);
      return n ? (a ? `rgba(${n.join(',')}${a.replace(/\s/g, '')})` : `rgb(${n.join(',')})`) : m;
    });
}

// ---- percorre o CSS (com @media) e copia as regras do modo escuro ----
const saida = [];
function percorrer(txt, envolve) {
  let i = 0;
  while (i < txt.length) {
    const ab = txt.indexOf('{', i);
    if (ab < 0) break;
    let sel = txt.slice(i, ab), d = 1, j = ab + 1;
    while (j < txt.length && d) { if (txt[j] === '{') d++; else if (txt[j] === '}') d--; j++; }
    const corpo = txt.slice(ab + 1, j - 1);
    sel = sel.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (sel.startsWith('@media') || sel.startsWith('@supports')) percorrer(corpo, sel);
    else if (/data-theme="dark"/.test(sel)) {
      // só as declarações cuja cor muda
      const decls = corpo.split(/;(?![^(]*\))/).map(x => x.trim()).filter(Boolean)
        .map(x => [x, trocarCores(x)]).filter(([a, b]) => a !== b).map(([, b]) => b);
      if (decls.length) {
        const novo = sel.replace(/\[data-theme="dark"\]/g, '[data-theme="dark"][data-azul]');
        const regra = `${novo}{${decls.join(';')}}`;
        saida.push(envolve ? `${envolve}{${regra}}` : regra);
      }
    }
    i = j;
  }
}
percorrer(css, null);

// ajustes à mão: fundo de manchas e cor do navegador
const extra = `
:root[data-theme="dark"][data-azul] body::before{background:
    radial-gradient(42% 46% at 6% 2%, rgba(86,107,175,.38), transparent 70%),
    radial-gradient(40% 44% at 96% 6%, rgba(60,130,220,.30), transparent 70%),
    radial-gradient(44% 50% at 72% 96%, rgba(255,255,255,.07), transparent 72%),
    radial-gradient(36% 42% at 14% 90%, rgba(15,124,134,.16), transparent 72%),
    linear-gradient(180deg,#0f2142 0%,#0b1a35 100%)}
html[data-theme="dark"][data-azul]{background:#0d1d3a}
/* no azul a cor de destaque (rosa) vira branco */
:root[data-theme="dark"][data-azul]{--roxo:#fff;--roxo-esc:#e3eaf7;--roxo-cl:rgba(255,255,255,.12);--tint:#fff;
  --tint-cl:rgba(255,255,255,.12);--ring:rgba(255,255,255,.32);--navy:#fff;--azul:#8fb0ff}
:root[data-theme="dark"][data-azul] [style*="902884"]{--c:#fff!important}
:root[data-theme="dark"][data-azul] .btn.primary,
:root[data-theme="dark"][data-azul] .btn.pulsa{background:#fff;color:#0f2142;border-color:#fff;
  box-shadow:inset 0 -1px 0 rgba(15,33,66,.12),0 6px 18px -6px rgba(0,0,0,.5)}
:root[data-theme="dark"][data-azul] .btn.primary:hover{background:#eef3fb;filter:none}
:root[data-theme="dark"][data-azul] .btn.primary svg{color:#0f2142}
:root[data-theme="dark"][data-azul] .seg button.on{background:#fff;color:#0f2142;box-shadow:0 4px 12px -4px rgba(0,0,0,.5)}
:root[data-theme="dark"][data-azul] .cd.hoje .dn,
:root[data-theme="dark"][data-azul] .fisabas button.on,
:root[data-theme="dark"][data-azul] .cmeses button.on,
:root[data-theme="dark"][data-azul] .fistab th.filt .fisseta{color:#0f2142}
:root[data-theme="dark"][data-azul] .sbav,
:root[data-theme="dark"][data-azul] .av{color:#0f2142}
:root[data-theme="dark"][data-azul] .av svg{color:#0f2142}
:root[data-theme="dark"][data-azul] .sbav[style]:not([style*="902884"]),
:root[data-theme="dark"][data-azul] .av[style]:not([style*="902884"]){color:#fff}
:root[data-theme="dark"][data-azul] .av[style]:not([style*="902884"]) svg{color:#fff}
:root[data-theme="dark"][data-azul] .top::after,
:root[data-theme="dark"][data-azul] .login::before,
:root[data-theme="dark"][data-azul] #tvprog{background:linear-gradient(90deg,#8fb0ff,#fff)}
:root[data-theme="dark"][data-azul] header.ph{border-image:linear-gradient(90deg,#8fb0ff,#fff) 1}
:root[data-theme="dark"][data-azul] .fistab td.rng{background:rgba(255,255,255,.12)!important}
@keyframes pulsaAz{0%,100%{box-shadow:0 6px 18px -6px rgba(0,0,0,.5)}50%{box-shadow:0 0 0 6px rgba(255,255,255,.18),0 6px 18px -6px rgba(0,0,0,.5)}}
:root[data-theme="dark"][data-azul] .btn.pulsa{animation-name:pulsaAz}
:root[data-theme="dark"][data-azul] .brandmini .wm,
:root[data-theme="dark"][data-azul] .brandmini .ic,
:root[data-theme="dark"][data-azul] .loginlogo,
:root[data-theme="dark"][data-azul] .setorhead img,
:root[data-theme="dark"][data-azul] .ph .rico{filter:brightness(0) invert(1)}
:root[data-theme="dark"][data-azul] .brandmini small{color:#fff}`;

fs.writeFileSync(ARQ, css + '\n' + INI + '\n' + saida.join('\n') + extra + '\n' + FIM + '\n');
console.log(`tema azul: ${saida.length} regras geradas`);
