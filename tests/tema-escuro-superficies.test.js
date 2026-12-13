// Superficies brancas no tema escuro (Obras e Financeiro).
//
// Screenshots do Tony em 13/12/2026 20:35, desktop tema escuro: cards
// das obras e barra de filtros brancos com nomes quase invisiveis; no
// Financeiro, aba ativa "Todas 50" branca com texto invisivel e toggle
// "Por obra" com metade branca. Causas:
// 1. Obras/Estoque tinham paleta propria (--or-*/--est-*) em hex claro
//    fixo e superficies background:#fff, fora do remapeamento --ux-*
//    de body.tema-escuro; o texto herdava a tinta clara do tema.
// 2. Aba ativa/toggle/chip com fundo var(--ux-ink) + texto branco: no
//    escuro --ux-ink e quase branco, entao branco sobre branco.
// Junto: KPI "Total de obras 6 / 9999 no plano" — ilimitado nao mostra
// o numero sentinela.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");

// Bloco de uma regra simples pelo seletor (ate o primeiro "}").
const regra = (seletor) => {
  const i = css.indexOf(seletor);
  expect(i, seletor).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
};

describe("tema escuro — superficies de Obras e Estoque", () => {
  it("paletas --or-*/--est-* sao alias da paleta --ux-* do tema", () => {
    for (const v of ["ink", "ink-800", "muted", "line", "paper", "green", "red"]) {
      expect(css).toContain(`--or-${v}: var(--ux-${v});`);
      expect(css).toContain(`--est-${v}: var(--ux-${v});`);
    }
    expect(css).toContain("--or-amber: var(--ux-amber);");
    // nenhum hex claro fixo sobra nas definicoes das duas paletas
    expect(css).not.toContain("--or-ink: #");
    expect(css).not.toContain("--est-ink: #");
  });

  it("cards, barra de filtros, selects e toggle usam superficie do tema", () => {
    for (const seletor of [
      ".or-tabs {", ".or-view-toggle {", ".or-card {", ".or-empty {",
      ".est-tabs {",
    ]) {
      expect(regra(seletor), seletor).toContain("background: var(--ux-surface)");
      expect(regra(seletor), seletor).not.toContain("#fff");
    }
    expect(regra(".or-input, .or-select {")).toContain("background: var(--ux-surface)");
    expect(regra(".est-input, .est-select {")).toContain("background: var(--ux-surface)");
    expect(regra(".or-btn-mini {")).toContain("background: var(--ux-surface)");
  });

  it("nenhum #fff de superficie sobra fora do papel do relatorio/impressao", () => {
    const linhas = css.split("\n").filter((l) => /background:\s*#fff(?![0-9a-fA-F])/.test(l));
    // @media print (body), .audit-report, foto/tarefa dentro do papel
    expect(linhas.length).toBeLessThanOrEqual(5);
    expect(css).not.toMatch(/\.or-[^{]*\{[^}]*background:\s*#fff/);
    expect(css).not.toMatch(/\.est-[^{]*\{[^}]*background:\s*#fff/);
  });
});

describe("tema escuro — aba ativa, toggle e chip legiveis", () => {
  it("ativos ink+branco ganham superficie-3 + tinta no escuro", () => {
    for (const seletor of [
      "body.tema-escuro .or-tab.is-active",
      "body.tema-escuro .est-tab.is-active",
      "body.tema-escuro .financeiro-page .fin-tab.active",
      "body.tema-escuro .financeiro-page .fin-seg button.active",
      "body.tema-escuro .tar-chip.ativo",
      "body.tema-escuro .or-btn-mini.is-primary",
      "body.tema-escuro .db-block-btn",
    ]) {
      expect(css, seletor).toContain(seletor);
    }
    const bloco = css.slice(
      css.indexOf("body.tema-escuro .or-tab.is-active"),
      css.indexOf("body.tema-escuro .financeiro-page .fin-tab.active .count")
    );
    expect(bloco).toContain("background: var(--ux-surface-3)");
    expect(bloco).toContain("color: var(--ux-ink)");
  });

  it("aba/tag inativa usa muted do tema, nao slate fixo", () => {
    expect(regra("\n.ux-tab {")).toContain("color: var(--ux-muted)");
    expect(regra(".medicao-page .med-tag {")).toContain("color: var(--ux-muted)");
    expect(regra(".od-tag {")).toContain("color: var(--ux-muted)");
  });
});

describe("obras — KPI de limite do plano", () => {
  it("ilimitado nao exibe o numero sentinela 9999", () => {
    expect(appCore).toContain("k.limite >= 99 ? 'ilimitado no plano'");
    expect(appCore).not.toContain("/ ${k.limite} no plano</span>");
  });
});
