// Menu "Mais" do Dashboard no mobile (14/12/2026): os botoes de acao
// quebram de linha e o "Mais" cai sozinho na esquerda, mas o menu era
// ancorado a direita do botao (right: 0) com 190px — vazava para fora
// da tela a esquerda e os itens apareciam cortados ("portar Banco").
// No mobile o botao vai para a direita da linha (como no desktop) e o
// menu, ancorado a ele, abre inteiro dentro da viewport. O menu irmao
// de acoes do Financeiro (mesmo padrao details + right: 0) ganha o
// mesmo teto de largura.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const dashboard = read('public/pages/dashboard.html');

describe('DASHBOARD — menu Mais inteiro dentro da tela no mobile', () => {
  it('botao Mais vai para a direita da linha no mobile', () => {
    const bloco = css.slice(css.indexOf('@media (max-width: 768px) {\n  .dashboard-page'));
    expect(bloco).toContain('.dashboard-page .dash-more { margin-left: auto; }');
  });

  it('menu nao passa da largura da viewport no mobile', () => {
    expect(css).toContain(
      '.dashboard-page .dash-more-menu {\n' +
      '    min-width: min(190px, calc(100vw - 24px)); max-width: calc(100vw - 24px);\n' +
      '  }');
  });

  it('desktop mantem o menu ancorado a direita do botao', () => {
    expect(css).toContain('position: absolute; right: 0; top: 100%; margin-top: 6px; z-index: 20;');
    expect(css).toContain('.dashboard-page .dash-more-menu { min-width: 190px; }');
    expect(dashboard).toContain('<details class="dash-more">');
    expect(dashboard).toContain('Exportar Banco');
  });

  it('menu irmao de acoes do Financeiro tem o mesmo teto no mobile', () => {
    expect(css).toContain(
      '.financeiro-page .fin-actions-menu {\n' +
      '    min-width: min(170px, calc(100vw - 24px)); max-width: calc(100vw - 24px);\n' +
      '  }');
  });
});
