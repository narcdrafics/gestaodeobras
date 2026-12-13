// Pacote 2 da auditoria de UX (13/12/2026), parte 3: Medicoes e Aprovacoes
// em cards no mobile. As duas tabelas rolavam na horizontal por acidente do
// .table-responsive generico; agora usam o padrao das outras paginas claras
// (wrapper .table-wrap + data-label, regras globais RESPONSIVE CARDS).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");
const aprovUi = read("public/js/aprovacoes_ui.js");
const medHtml = read("public/pages/medicao.html");
const apHtml = read("public/pages/aprovacoes.html");

const blocoCards = css.slice(css.indexOf("Medicoes e Aprovacoes no celular"));

describe("medicoes e aprovacoes — cards no mobile", () => {
  it("wrappers usam o padrao de cards, nao o scroll generico", () => {
    expect(medHtml).toContain("table-wrap med-table-wrap");
    expect(medHtml).not.toContain("table-responsive");
    expect(apHtml).toContain("table-wrap ap-table-wrap");
    expect(apHtml).not.toContain("table-responsive");
    expect(appCore).toContain("table-wrap med-history-wrap");
  });

  it("todas as celulas de medicoes tem rotulo (duas visoes + historico)", () => {
    for (const rotulo of ["Serviço", "Valor medido", "Aprovado", "Pago", "A pagar",
      "Pagamento", "Fotos", "Subetapa / Equipe", "Unid.", "Previsto", "Acumulado",
      "% executado", "Aprovação", "Data", "Qtd. atual", "Acum.", "Valor",
      "Equipe", "Evidências", "Obs.", "Ações"]) {
      expect(appCore).toContain("data-label=\"" + rotulo + "\"");
    }
  });

  it("aprovacoes ja tinha rotulos em todas as celulas", () => {
    for (const rotulo of ["Tipo", "Descrição", "Solicitante", "Solicitado em", "Prazo", "Status", "Ações"]) {
      expect(aprovUi).toContain("data-label=\"" + rotulo + "\"");
    }
  });

  it("mobile: sem scroll horizontal, sem min-width de tabela, acoes tocaveis", () => {
    expect(blocoCards).toMatch(/@media \(max-width: 768px\)/);
    expect(blocoCards).toMatch(/\.ap-table-wrap[\s\S]{0,200}?overflow-x: visible/);
    expect(blocoCards).toMatch(/\.ap-table-wrap table \{ min-width: 0; \}/);
    expect(blocoCards).toMatch(/\.med-table-wrap table,[\s\S]{0,120}?min-width: 0/);
    expect(blocoCards).toMatch(/min-height: 40px/);
  });

  it("desktop inalterado: wrapper sem moldura propria dentro do card", () => {
    expect(blocoCards).toMatch(/\.med-panel \.med-table-wrap,[\s\S]{0,120}?border: 0/);
    // A largura minima desktop de aprovacoes continua valendo fora do mobile.
    expect(css).toContain(".aprovacoes-page .ap-table-wrap table { width: 100%; min-width: 780px;");
  });
});
