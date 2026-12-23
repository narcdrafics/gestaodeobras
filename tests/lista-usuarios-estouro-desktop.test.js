// Administracao: lista "Usuarios do Sistema" cortada no desktop.
//
// Print do Tony em 23/12/2026: a tabela e item do .cfg-grid (auto-fit
// minmax(320px, 1fr)) e sem grid-column ocupava uma coluna so, metade
// da largura disponivel. Cabecalhos nowrap + e-mail inquebravel
// estouravam o card: Nivel truncado ("ADMI...") e Acoes fora da tela.
// Mesma classe: Dashboard (tabela min-width 900px em card de 2/3 com
// overflow-x visible dentro de .db-card overflow hidden = colunas
// cortadas sem rolagem) e Hoje (min-width 520px em card de meia
// largura, ~436px em tela de 1280px).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const admin = read("public/pages/admin.html");
const css = read("public/css/app.css");

describe("lista de usuarios — sem estouro no desktop", () => {
  it("tabela marcada com classe propria dentro do cfg-grid", () => {
    expect(admin).toContain('class="table-wrap usuarios-table-wrap"');
    expect(admin.indexOf("usuarios-table-wrap")).toBeLessThan(
      admin.indexOf("Usuários do Sistema")
    );
  });

  it("ocupa a linha inteira do grid, nao uma coluna so", () => {
    expect(css).toMatch(
      /\.config-page \.usuarios-table-wrap \{ grid-column: 1 \/ -1; min-width: 0; \}/
    );
  });

  it("desktop: colunas proporcionais, sem min-width que estoure", () => {
    const bloco = css.slice(css.indexOf(".config-page .usuarios-table-wrap { overflow-x: hidden; }"));
    expect(bloco).toContain("table { min-width: 0; table-layout: fixed; }");
    for (const [n, w] of [[1, 34], [2, 27], [3, 15], [4, 24]]) {
      expect(bloco).toContain(`th:nth-child(${n}) { width: ${w}%; }`);
    }
    // cabecalho quebra em vez de nowrap; e-mail/nome quebram; nivel nao
    expect(bloco).toContain("thead th { white-space: normal; }");
    expect(bloco).toContain("overflow-wrap: anywhere;");
    expect(bloco).toContain("td:nth-child(3) .badge { white-space: nowrap; }");
  });

  it("regras de largura so no desktop, mobile segue cards", () => {
    const i = css.indexOf(".config-page .usuarios-table-wrap { overflow-x: hidden; }");
    const antes = css.slice(Math.max(0, i - 60), i);
    expect(antes).toContain("@media (min-width: 769px)");
  });

  it("dashboard: tabela larga rola dentro do card, nao corta", () => {
    expect(css).toMatch(
      /\.dashboard-page \.table-wrap \{[^}]*overflow-x: auto; \}/
    );
    expect(css).not.toContain(
      ".dashboard-page .table-wrap { border: 0; border-radius: 0 0 14px 14px; overflow-x: visible; }"
    );
  });

  it("hoje: sem min-width maior que o card de meia largura", () => {
    expect(css).toContain(".hoje-page table { min-width: 0; }");
    expect(css).not.toContain(".hoje-page table { min-width: 520px; }");
  });
});
