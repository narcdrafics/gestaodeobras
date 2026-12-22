// Tabelas largas no celular: cards, nao rolagem horizontal.
//
// O Tony gravou em 22/12/2026 a Movimentacao de Estoque no celular (tema
// claro): tabela de ~14 colunas com min-width de 1380px, cabecalhos
// cortados/sobrepostos, arrastando de lado para ler uma linha, e o estado
// vazio deslocado dentro da area rolavel.
//
// Causa: Movimentacao, Trabalhadores e Super admin tinham blocos CSS que
// forcavam `display: table` no mobile, escapando das regras globais
// RESPONSIVE CARDS que Tarefas/Almocos/Presenca ja usam. Estoque e Admin
// ja viravam cards, mas as celulas nao tinham data-label (valor sem dizer
// a que coluna pertence). Super admin idem, incluindo as tabelas Kiwify.
//
// Correcao: as tres paginas usam cards (min-width resetado, wrapper sem
// rolagem), renders com data-label em toda celula de conteudo, material/
// nome em destaque, estado vazio centralizado na largura da tela.
// Desktop mantem as tabelas e os min-width.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const appCore = read('public/js/app_core.js');

const bloco = (() => {
  const i = css.indexOf('Trabalhadores, Movimentacao de estoque e Super admin no celular: cards');
  expect(i, 'bloco de cards das tabelas largas existe').toBeGreaterThan(-1);
  return css.slice(i, css.indexOf('Lista de tarefas no celular: cards'));
})();

function slice(src, start, end) {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i);
  if (i < 0 || j <= i) throw new Error(`trecho nao encontrado: ${start}`);
  return src.slice(i, j);
}

describe('tabelas largas — cards no mobile', () => {
  it('nenhuma pagina forca mais display: table no mobile', () => {
    expect(css).not.toMatch(/\.mv-table-wrap table[^{]*\{[^}]*display:\s*table/);
    expect(css).not.toMatch(/\.trb-table-wrap table[^{]*\{[^}]*display:\s*table/);
    expect(css).not.toMatch(/\.master-page \.table-wrap table[^{]*\{[^}]*display:\s*table/);
  });

  it('wrapper sem rolagem horizontal e min-width resetado nas tres paginas', () => {
    expect(bloco).toMatch(/overflow-x:\s*visible/);
    expect(bloco).toMatch(/\.trabalhadores-page \.trb-table-wrap table,\s*\.movestoque-page \.mv-table-wrap table,\s*\.master-page \.table-wrap table \{ min-width: 0; \}/);
  });

  it('desktop mantem as tabelas largas com scroll no wrapper', () => {
    expect(css).toMatch(/\.movestoque-page \.mv-table-wrap table \{ min-width: 1380px; \}/);
    expect(css).toMatch(/\.trabalhadores-page \.trb-table-wrap table \{ min-width: 900px; \}/);
    expect(css).toMatch(/\.master-page table \{ min-width: 820px; \}/);
    expect(css).toMatch(/\.kiwify-table \{ min-width: 640px; \}/);
  });

  it('estado vazio centralizado, sem moldura de card, nas tres paginas', () => {
    expect(bloco).toMatch(/tr\.empty-row \{\s*margin-bottom: 0; border: 0; background: transparent;/);
    expect(bloco).toMatch(/tr\.empty-row td\[colspan\] \{ text-align: center; \}/);
  });

  it('card da movimentacao: material, tipo, qtd, obra e data primeiro', () => {
    for (const [rotulo, ordem] of [['Material', 1], ['Tipo', 2], ['Qtd.', 3], ['Obra', 4], ['Data', 5], ['Obs.', 13]]) {
      expect(bloco).toContain(`td[data-label="${rotulo}"] { order: ${ordem}; }`);
    }
    expect(bloco).toMatch(/tr\.mv-row \{ display: flex; flex-direction: column; \}/);
    expect(bloco).toMatch(/td\[data-label="Material"\] b/);
  });

  it('celula opcional vazia: travessao no desktop, linha some no card', () => {
    expect(bloco).toMatch(/td\.mv-vazio::before \{ content: "—"; \}/);
    expect(bloco).toMatch(/@media \(max-width: 768px\) \{\s*\.movestoque-page \.mv-table-wrap td\.mv-vazio \{ display: none; \}/);
  });

  it('tabelas Kiwify do super admin tambem viram cards', () => {
    expect(bloco).toMatch(/\.kiwify-table \{ min-width: 0; \}/);
    expect(appCore).toContain('class="table-wrap kiwify-table-wrap"');
  });
});

function montarRenders() {
  const inner = {};
  const stubs = {
    safeSetInner: (id, html) => { inner[id] = html; },
    fmtDate: (d) => d || '—',
    fmt: (v) => `R$ ${Number(v) || 0}`,
    obName: (c) => c || '—',
    statusBadge: (s) => `<span class="badge">${s || '—'}</span>`,
    uiEmptyState: (titulo, sub) => `<tr class="empty-row"><td colspan="100%">${titulo} ${sub}</td></tr>`,
    atualizarAbaZeradosEstoque: () => {},
    _escMaster: (v) => String(v == null ? '' : v),
  };
  const src = [
    slice(appCore, 'function renderEstoque() {', '// ==================== ESTOQUE KPIs'),
    slice(appCore, 'function renderMovEstoque() {', '// ==================== COMPRAS'),
    slice(appCore, 'function _kiwifyTabela(cabecalhos, linhas) {', 'function _renderKiwifyProducts'),
  ].join('\n');
  const factory = new Function(
    ...Object.keys(stubs), 'DB', 'window',
    `${src}\nreturn { renderEstoque, renderMovEstoque, _kiwifyTabela };`
  );
  const DB = { estoque: [], movEstoque: [] };
  const win = { calcSaldo: (e) => (parseFloat(e.entrada) || 0) - (parseFloat(e.saida) || 0), estoqueStatus: () => 'NORMAL' };
  return { ...factory(...Object.values(stubs), DB, win), inner, DB };
}

describe('renders com data-label para os cards', () => {
  it('movimentacao: toda celula de conteudo rotulada, material em destaque', () => {
    const { renderMovEstoque, inner, DB } = montarRenders();
    DB.movEstoque = [{
      data: '22/12/2026', codMat: 'MT01', mat: 'Cimento CP-II', obra: 'Timbumba',
      tipo: 'Saída', qtd: 10, frente: 'Fundação', retirado: 'João', autor: 'Tony',
      nf: 'NF 123', vunit: 35, vtotal: 350, obs: 'Urgente',
    }];
    renderMovEstoque();
    const html = inner['movest-tbody'];
    for (const rotulo of ['Data', 'Cód. Mat.', 'Material', 'Obra', 'Tipo', 'Qtd.', 'Frente',
      'Retirado por', 'Autorizado por', 'NF/Pedido', 'Val. Unit.', 'Val. Total', 'Obs.']) {
      expect(html).toContain(`data-label="${rotulo}"`);
    }
    expect(html).toContain('<b>Cimento CP-II</b>');
    expect(html).toContain('badge-orange');
    expect(html).toContain('editMovEstoque(0)');
  });

  it('movimentacao: campo opcional vazio vira celula mv-vazio (some no card)', () => {
    const { renderMovEstoque, inner, DB } = montarRenders();
    DB.movEstoque = [{ data: '22/12/2026', mat: 'Areia', obra: 'Timbumba', tipo: 'Entrada', qtd: 5 }];
    renderMovEstoque();
    const html = inner['movest-tbody'];
    expect(html).toContain('<td data-label="Frente" class="mv-vazio"></td>');
    expect(html).toContain('<td data-label="Obs." class="mv-vazio"></td>');
  });

  it('movimentacao vazia: estado vazio com acao, sem tabela larga por tras', () => {
    const { renderMovEstoque, inner } = montarRenders();
    renderMovEstoque();
    expect(inner['movest-tbody']).toContain('Sem Movimentações');
    expect(inner['movest-tbody']).toContain('empty-row');
  });

  it('estoque: celulas rotuladas e material em destaque', () => {
    const { renderEstoque, inner, DB } = montarRenders();
    DB.estoque = [{ cod: 'MT01', mat: 'Cimento', unid: 'sc', obra: 'Timbumba', min: 10, entrada: 50, saida: 5, custo: 35 }];
    renderEstoque();
    const html = inner['est-tbody'];
    for (const rotulo of ['Cód.', 'Material', 'Unid.', 'Obra', 'Estq. Mín.', 'Qtd. Entrada',
      'Qtd. Saída', 'Saldo', 'Custo Unit.', 'Valor Total', 'Status']) {
      expect(html).toContain(`data-label="${rotulo}"`);
    }
    expect(html).toContain('<b>Cimento</b>');
  });

  it('kiwify: rotulos seguem a ordem das colunas e colspan fica sem rotulo', () => {
    const { _kiwifyTabela } = montarRenders();
    const html = _kiwifyTabela(['Produto', 'Preço'], ['<tr><td>Cimento</td><td>R$ 10</td></tr>']);
    expect(html).toContain('<td data-label="Produto">Cimento</td>');
    expect(html).toContain('<td data-label="Preço">R$ 10</td>');
    const vazio = _kiwifyTabela(['Produto'], ['<tr><td colspan="1">Nada</td></tr>']);
    expect(vazio).not.toContain('data-label');
  });

  it('admin e super admin: rotulos nas celulas de conteudo', () => {
    for (const rotulo of ['E-mail do Usuário', 'Nome Completo', 'Empresa / Tenant ID',
      'E-mail Admin', 'Último Pagamento', 'Nome do Usuário', 'Cargo (Role)',
      'Status Evento', 'Resultado Processamento', 'Nome / E-mail', 'Origem']) {
      expect(appCore).toContain(`data-label="${rotulo}"`);
    }
  });
});
