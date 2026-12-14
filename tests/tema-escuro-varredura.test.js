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
});
