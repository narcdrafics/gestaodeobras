// Varredura completa de fundos claros fixos no tema escuro.
//
// Screenshot do Tony em 13/12/2026 21:03 (Relatorio do dia, tema escuro):
// item "COMPRA PENDENTE" em card branco — era .alert-card.medio com
// background var(--brand-50) (#FFF3EB), que nao era remapeado no escuro.
// Pedido: "vasculhe todo o codigo". A classe inteira (tintas claras
// semanticas #ECFDF5/#EFF6FF/#FFFBEB/#FEF2F2 e bordas vizinhas) virou
// variaveis --ux-tint-* remapeadas em body.tema-escuro.
//
// Allowlist intencional (fundo claro de proposito):
// - papel do relatorio de vistoria (.audit-*) e @media print;
// - QR Pix (modal-pix-view) e botao Google (admin-login);
// - preenchimentos semanticos saturados (laranja/ambar/vermelho de
//   badge/botao/barra) com texto branco — legiveis nos dois temas;
// - sidebar do tema CLARO (body.tema-claro).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");

const TINTAS_CLARAS = /#(ECFDF5|EFF6FF|FFFBEB|FEF2F2|F0FDF4|DCFCE7|FFF4EC|FEE2E2|A7F3D0|BFDBFE|FDE68A|FECACA|BBF7D0|FBD9C2)\b/; // maiusculas: as minusculas sao o papel .audit-*

describe("tema escuro — varredura de fundos claros fixos", () => {
  it("tintas semanticas sao variaveis remapeadas no escuro", () => {
    for (const v of ["green", "blue", "amber", "red"]) {
      expect(css).toContain(`--ux-tint-${v}: #`);
      expect(css).toMatch(new RegExp(`body\\.tema-escuro \\{[^}]*--ux-tint-${v}: rgba\\(`));
    }
    expect(css).toMatch(/body\.tema-escuro \{[^}]*--brand-50: rgba\(242,107,29/);
    expect(css).toMatch(/body\.tema-escuro \{[^}]*--brand-pale: rgba\(242,107,29/);
  });

  it("caso indice: alert-card medio/alto nao usa fundo claro fixo", () => {
    expect(css).toContain(".hoje-page .alert-card.medio { border-left-color: var(--ux-safety); background: var(--brand-50); }");
    expect(css).toContain(".dashboard-page .alert-card.medio { border-left-color: var(--ux-safety); background: var(--brand-50); }");
    expect(css).not.toMatch(/alert-card\.alto \{[^}]*background: #/);
  });

  it("nenhuma tinta clara fixa sobra no app.css fora das definicoes das variaveis", () => {
    const linhas = css.split("\n").filter((l) => TINTAS_CLARAS.test(l));
    const fora = linhas.filter((l) => !/--ux-tint-(green|blue|amber|red)(-line)?:/.test(l));
    expect(fora).toEqual([]);
  });

  it("nenhuma tinta clara fixa em JS/HTML inline (QR e Google sao a excecao)", () => {
    const arquivos = [
      "public/js/app_core.js", "public/js/data_core.js", "public/js/slug_onboarding.js",
      "public/app.html",
    ];
    for (const rel of arquivos) {
      const linhas = read(rel).split("\n").filter((l) => TINTAS_CLARAS.test(l) && !l.includes("var(--ux-tint"));
      expect(linhas, rel).toEqual([]);
    }
    // intencionais mantidos
    expect(read("public/modals/modal-pix-view.html")).toContain("background:#fff");
    expect(read("public/admin-login.html")).toContain("background:#fff");
    expect(css).toContain(".audit-report {\n  background: #fff;");
  });

  // Screenshot 13/12 22:14: caixas da Equipe (Obra-detalhe) claras no
  // escuro. Causa: o hex claro das tintas e definido em .ux-light-page e
  // definicao no proprio elemento vence o valor herdado de
  // body.tema-escuro — o remapeamento precisa existir TAMBEM no escopo
  // body.tema-escuro .ux-light-page, nao so no body.
  it("tintas remapeadas no escopo da pagina clara, nao so no body", () => {
    const bloco = css.match(/body\.tema-escuro \.ux-light-page \{[^}]*\}/);
    expect(bloco).not.toBeNull();
    for (const v of ["green", "blue", "amber", "red"]) {
      expect(bloco[0]).toMatch(new RegExp(`--ux-tint-${v}: rgba\\(`));
      expect(bloco[0]).toMatch(new RegExp(`--ux-tint-${v}-line: rgba\\(`));
    }
    // caso indice: caixas da Equipe consomem as variaveis (sem hex fixo)
    expect(css).toContain(".od-equipe-numeros > div { background: var(--ux-tint-green);");
    expect(css).toContain(".od-equipe-numeros > div.is-alert { background: var(--ux-tint-red);");
  });

  // Screenshot 13/12 22:14: popup nativo do select (Estoque) claro no
  // escuro — color-scheme precisa estar no body, nao so na pagina.
  it("color-scheme segue o tema no body (select/scrollbar nativos)", () => {
    expect(css).toMatch(/body\.tema-escuro \{[^}]*color-scheme: dark;/);
    expect(css).toMatch(/body\.light-mode \{[^}]*color-scheme: light;/);
    // input de data dos relatorios continua coerente nos dois temas
    expect(css).toContain('.rel-filters input[type="date"] { min-width: 0; font-variant-numeric: tabular-nums; color-scheme: dark; }');
    expect(css).toContain('body.light-mode .rel-filters input[type="date"] { color-scheme: light; }');
  });
});
