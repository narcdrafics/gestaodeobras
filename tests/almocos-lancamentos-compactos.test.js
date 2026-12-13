// Lancamentos de almoco no celular: card compacto de 2-3 linhas.
//
// O Tony gravou em 13/12/2026: cada lancamento virava um card de quase
// tela inteira com 7 linhas rotuladas (DATA/OBRA, COLABORADOR,
// QUANTIDADE, VALOR UNIT., TOTAL, STATUS PGTO, PAGO) + botoes grandes.
// Correcao: linha 1 colaborador + total; linha 2 data, obra, quantidade
// x valor unitario; linha 3 status, valor pago e Editar/Excluir menores.
// Nenhum dado some; agrupamento/busca intactos; desktop inalterado.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");
const pagina = read("public/pages/almocos.html");

const bloco = (() => {
  const i = css.indexOf("Lancamentos de almoco no celular: card compacto");
  expect(i, "bloco de card compacto existe no CSS").toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("LOTE 3", i));
})();

describe("lancamentos de almoco — card compacto no mobile", () => {
  it("recolhimento e so no breakpoint mobile (desktop inalterado)", () => {
    expect(bloco).toMatch(/@media \(max-width: 768px\)/);
    // Fora do bloco mobile nao ha regra de card compacto. Excecao: o
    // bloco do pacote 4 (toque minimo 40px, fim do app.css) cita o
    // seletor so para dar altura as acoes do card, tambem em 768px.
    const toque = css.slice(css.indexOf("Alvo de toque minimo de 40px"));
    const fora = css.replace(bloco, "").replace(toque, "");
    expect(fora).not.toMatch(/tr\.alm-row/);
  });

  it("linha do lancamento vira flex compacto, sem rotulos de coluna", () => {
    expect(bloco).toMatch(/\.almocos-page \.alm-table-wrap tbody tr\.alm-row \{[^}]*display: flex; flex-wrap: wrap;/);
    expect(bloco).toMatch(/tr\.alm-row td::before \{ content: none; display: none; \}/);
    expect(bloco).toMatch(/tr\.alm-row td \{[^}]*min-height: 0; padding: 0;/);
  });

  it("linha 1: colaborador + total em destaque", () => {
    expect(bloco).toMatch(/td\[data-label="Colaborador"\] \{\s*order: 1;/);
    expect(bloco).toMatch(/td\[data-label="Total"\] \{\s*order: 2;[^}]*margin-left: auto; font-size: 15px;/);
  });

  it("linha 2: data, obra, quantidade x valor unitario", () => {
    expect(bloco).toMatch(/td\[data-label="Data \/ Obra"\] \{\s*order: 3;/);
    expect(bloco).toMatch(/td\[data-label="Quantidade"\] \{\s*order: 4;/);
    expect(bloco).toMatch(/td\[data-label="Quantidade"\]::after \{ content: " ×"; \}/);
    expect(bloco).toMatch(/td\[data-label="Valor Unit\."\] \{\s*order: 5;/);
  });

  it("linha 3: status, valor pago e acoes menores lado a lado", () => {
    expect(bloco).toMatch(/tr\.alm-row::after \{\s*content: ""; order: 6; flex: 0 0 100%;/);
    expect(bloco).toMatch(/td\[data-label="Status Pgto"\] \{\s*order: 7;/);
    expect(bloco).toMatch(/td\[data-label="Pago"\] \{\s*order: 8;/);
    expect(bloco).toMatch(/td\[data-label="Pago"\]::before \{\s*content: "Pago: ";/);
    expect(bloco).toMatch(/td:last-child:not\(\[data-label\]\) \{\s*order: 9;[^}]*display: flex; flex-wrap: nowrap;/);
    expect(bloco).toMatch(/td:last-child:not\(\[data-label\]\) \.btn \{\s*padding: 4px 8px; font-size: 11px;/);
  });

  it("botao flutuante nao cobre o ultimo card (padding inferior)", () => {
    expect(css).toContain('.app-shell-ux .main { padding: 16px 12px 96px; }');
    expect(css).not.toContain('.ux-light-page.almocos-page { padding-bottom: 96px; }');
  });

  it("render mantem todos os campos, acoes e agrupamento", () => {
    expect(appCore).toContain('<tr class="alm-row">');
    for (const label of ["Data / Obra", "Colaborador", "Quantidade", "Valor Unit.", "Total", "Status Pgto", "Pago"]) {
      expect(appCore).toContain('data-label="' + label + '"');
    }
    expect(appCore).toContain("editAlmoco(${a._idx})");
    expect(appCore).toContain("deleteItem('almocos',${a._idx})");
    expect(appCore).toContain('class="group-header"');
    // Busca e agrupamento da secao intactos na pagina.
    expect(pagina).toContain('id="almoco-busca"');
    expect(pagina).toContain('id="almoco-group-select"');
    expect(pagina).toContain('id="almocos-tbody"');
  });
});
