// Sidebar recolhida (so icones): espacamento compacto e uniforme a partir
// do topo, no mesmo ritmo da expandida. Regressao do screenshot de
// 15/12/2026: margem 4px + padding 10px = 54px/item espalhava os icones
// pela altura toda da tela.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(process.cwd(), 'public/css/app.css'), 'utf8');

describe('sidebar recolhida — espacamento', () => {
  it('item recolhido compacto: margem 2px e padding 8px (46px por item)', () => {
    expect(css).toContain(
      '.app-shell-ux .sidebar.collapsed .nav-item { justify-content: center; gap: 0; text-align: center; margin: 2px 8px; padding: 8px 0; min-height: 0; line-height: 1; }'
    );
    expect(css).toContain(
      '.sidebar.collapsed .nav-item { justify-content: center; gap: 0; text-align: center; margin: 2px 8px; padding: 8px 0; }'
    );
    expect(css).not.toContain('.sidebar.collapsed .nav-item { margin: 4px 8px; padding: 10px 0; }');
  });

  it('sem distribuicao pela altura: nada de space-between na sidebar recolhida', () => {
    const bloco = css.slice(css.indexOf('/* Recolhida: icones agrupados'));
    const trecho = bloco.slice(0, bloco.indexOf('.app-shell-ux .main'));
    expect(trecho).not.toMatch(/space-between|space-around|space-evenly|flex-grow/);
  });

  it('expandida e seletor de tema intactos', () => {
    expect(css).toContain('.app-shell-ux .nav-item {\n  margin: 2px 12px;\n  padding: 10px 12px;');
    expect(css).toContain('.sidebar.collapsed .tema-usuario { display: none; }');
    expect(css).toContain('.app-shell-ux .sidebar.collapsed { width: 76px; }');
  });
});
