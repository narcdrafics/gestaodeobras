// Redesign do shell autenticado (header + sidebar) com a linguagem visual dos
// exports UX Pilot. Garante que a camada visual não mexe nos handlers reais.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const appHtml = read('public/app.html');
const css = read('public/css/app.css');
const appJs = read('public/js/app_core.js');

describe('shell autenticado — redesign UX Pilot', () => {
  it('aplica a classe escopada sem converter o app em página Tailwind/inline style', () => {
    expect(appHtml).toContain('<body class="app-shell-ux">');
    expect(appHtml).not.toContain('<style');
    expect(appHtml).not.toContain('cdn.tailwindcss.com');
    expect(css).toContain('/* ==================== Shell autenticado (design UX Pilot) ==================== */');
    expect(css).toContain('.app-shell-ux .header {');
    expect(css).toContain('.app-shell-ux .sidebar {');
    expect(css).toContain('.app-shell-ux .nav-item.active {');
    expect(css).toContain('.app-shell-ux .sidebar.collapsed {');
  });

  it('preserva IDs, ações e flags que o JS utiliza', () => {
    for (const trecho of [
      'onclick="toggleMenu()"',
      "onclick=\"toggleGroup('grp-op', 'ic-op')\"",
      "onclick=\"showPage('obras')\"",
      "onclick=\"showPage('obra-detalhe')\"",
      'onclick="doLogout()"',
      'id="brand-container"',
      'id="billing-banner-container"',
      'id="screen-blocked"',
      'data-feature="exportacao"',
      'data-feature="relatorio.marca"',
      'class="nav-item grp-op" style="display:none"',
      'class="nav-item admin-only" style="display:none"',
      'class="nav-item super-admin-only" style="display:none"'
    ]) {
      expect(appHtml, trecho).toContain(trecho);
    }
  });

  it('mantém cache-busting consistente entre HTML e carregamento de páginas', () => {
    expect(appJs).toContain("const HTML_CACHE_VERSION = '20261204001';");
    expect(appHtml).toContain('css/app.css?v=20261204001');
    expect(appHtml).toContain('js/app_core.js?v=20261204001');
    expect(read('public/login.html')).toContain('js/data_core.js?v=20261129001');
    expect(read('public/admin-login.html')).toContain('js/data_core.js?v=20261129001');
  });
});
