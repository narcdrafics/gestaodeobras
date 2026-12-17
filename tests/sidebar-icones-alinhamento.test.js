// Sidebar recolhida: todos os icones no mesmo eixo central.
// Regressao do screenshot de 16/12/2026: os 4 itens de "Principal"
// centralizados e os itens de grupo (Operacao/Producao/Suprimentos)
// deslocados a esquerda, porque setNavGroupState abria os grupos com
// display:block inline, derrubando o display:flex do .nav-item que
// centraliza o icone (justify-content:center). Na expandida o mesmo
// block quebrava o gap icone-rotulo dos itens de grupo.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(process.cwd(), 'public/css/app.css'), 'utf8');
const core = fs.readFileSync(path.join(process.cwd(), 'public/js/app_core.js'), 'utf8');

describe('sidebar — alinhamento dos icones', () => {
  it('grupo aberto nao forca display:block no nav-item (flex do CSS vale)', () => {
    expect(core).toContain("item.style.display = open ? '' : 'none';");
    expect(core).not.toContain("item.style.display = open ? 'block' : 'none';");
    // toggleGroup generico (linhas de tabela) idem: '' restaura o padrao
    expect(core).toContain("item.style.display = nextOpen ? '' : 'none';");
    expect(core).not.toContain("item.style.display = nextOpen ? 'block' : 'none';");
  });

  it('recolhida centraliza sem gap herdado da expandida', () => {
    expect(css).toContain(
      '.sidebar.collapsed .nav-item { justify-content: center; gap: 0; text-align: center; margin: 2px 8px; padding: 8px 0; }'
    );
    expect(css).toContain(
      '.app-shell-ux .sidebar.collapsed .nav-item { justify-content: center; gap: 0; text-align: center; margin: 2px 8px; padding: 8px 0; min-height: 0; line-height: 1; }'
    );
  });

  it('icone recolhido em caixa fixa centrada, ativo incluido', () => {
    expect(css).toContain(
      '.app-shell-ux .sidebar.collapsed .nav-item .ico { width: 26px; height: 26px; min-width: 26px; margin: 0 auto; }'
    );
  });
});
