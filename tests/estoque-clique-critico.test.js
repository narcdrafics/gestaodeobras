// Clique nos indicadores do Estoque leva as linhas (pedido do Tony em
// 13/12/2026): KPI "Abaixo do minimo" e abas Abaixo do Minimo/Zerados
// ativam o mesmo filtro da aba e rolam ate a tabela de materiais.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const js = read("public/js/app_core.js");
const html = read("public/pages/estoque.html");
const css = read("public/css/app.css");

describe("estoque — clique no indicador leva as linhas", () => {
  it("irParaLinhasEstoque reaproveita o filtro da aba e rola ate a tabela", () => {
    expect(js).toContain("function irParaLinhasEstoque(status) {");
    expect(js).toContain("setEstoqueFiltroStatus(status);");
    expect(js).toContain("document.getElementById('est-table-card')");
    expect(js).toContain("alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });");
    expect(js).toContain("window.irParaLinhasEstoque = irParaLinhasEstoque;");
    expect(html).toContain('<section class="est-table-card" id="est-table-card">');
  });

  it("abas Abaixo do Minimo e Zerados clicam para as linhas", () => {
    expect(html).toContain(`onclick="irParaLinhasEstoque('alerta')"`);
    expect(html).toContain(`onclick="irParaLinhasEstoque('zerado')"`);
  });

  it("KPI abaixo do minimo e botao acessivel com affordance", () => {
    expect(js).toContain(
      `<button type="button" class="ux-kpi is-clickable\${alertas > 0 ? ' is-alert' : ''}" onclick="irParaLinhasEstoque('alerta')" aria-label="Ver itens abaixo do mínimo">`
    );
    expect(css).toContain("button.ux-kpi.is-clickable { cursor: pointer;");
    expect(css).toContain("button.ux-kpi.is-clickable:hover {");
  });

  it("linhas carregam data-idx para o filtro por status funcionar", () => {
    expect(js).toContain('return `<tr data-idx="${i}">');
  });
});
