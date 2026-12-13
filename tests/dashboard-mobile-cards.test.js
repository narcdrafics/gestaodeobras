// Regressão do erro 2 da demo: no celular, os cartões de obra da seção
// "Progresso físico e financeiro" do Dashboard (tabela .table-wrap virada em
// cards) ficavam com fundo preto e texto quase invisível.
//
// Causa: o bloco genérico "RESPONSIVE CARDS" (max-width: 768px) pinta o card
// com var(--bg2)/var(--bg) do tema escuro global (:root --bg2 #111111,
// --bg #0D0D0D) e o rótulo com var(--text3) — que nem existe no :root
// escuro (só em body.light-mode). A tinta das telas claras
// (var(--ux-ink-800) #1D2128) sobre o fundo preto é ilegível. A correção é
// um override dentro de .ux-light-page, com a paleta --ux-*.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const css = fs.readFileSync(path.join(root, 'public/css/app.css'), 'utf8');

// Luminância relativa WCAG e razão de contraste entre dois hex.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function varValue(nome) {
  const m = css.match(new RegExp(`${nome}:\\s*(#[0-9A-Fa-f]{6})`));
  expect(m, `variável ${nome} definida no CSS`).not.toBeNull();
  return m[1];
}

describe('cartões de obra no celular — contraste legível', () => {
  it('o card da tabela em tela clara é branco no mobile, não var(--bg2) escuro', () => {
    // O override vive dentro de um @media (max-width: 768px) e vence o
    // `.table-wrap tr { background: var(--bg2) }` genérico por especificidade.
    expect(css).toMatch(/\.ux-light-page\s+\.table-wrap\s+tr\s*\{\s*background:\s*var\(--ux-surface\)/i);
  });

  it('o rótulo do card usa var(--ux-muted), não var(--text3) inexistente no tema escuro', () => {
    expect(css).toMatch(/\.ux-light-page\s+\.table-wrap\s+td::before\s*\{\s*color:\s*var\(--ux-muted\)/);
  });

  it('a última linha do card (Tarefas) também é clara no mobile', () => {
    expect(css).toMatch(/\.ux-light-page\s+\.table-wrap\s+td:last-child:not\(\[data-label\]\):not\(\[colspan\]\)\s*\{\s*background:\s*var\(--ux-surface-2\)/i);
  });

  it('o card genérico escuro continua existindo para as telas escuras', () => {
    // Não removemos o estilo das telas escuras; só fizemos o override claro.
    expect(css).toMatch(/\.table-wrap\s+tr\s*\{[^}]*background:\s*var\(--bg2\)/);
  });

  it('tinta escura sobre fundo claro tem contraste >= 4.5 (WCAG AA)', () => {
    const ink = varValue('--ux-ink-800'); // texto dos valores
    const muted = varValue('--ux-muted'); // rótulos
    expect(contrast(ink, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, '#F8FAFC')).toBeGreaterThanOrEqual(4.5);
  });

  it('documenta o bug: tinta escura sobre var(--bg2) escuro NÃO tem contraste', () => {
    // Se o override sumir, o card volta a ser #111111 com tinta #1D2128.
    const ink = varValue('--ux-ink-800');
    const bg2 = varValue('--bg2');
    expect(contrast(ink, bg2)).toBeLessThan(4.5);
  });
});
