// Historico do servico (Medicoes): contraste dos cards de resumo.
//
// Print do Tony em 22/12/2026: os 5 cards (PREVISTO, ACUMULADO, SALDO,
// EXECUTADO, VALOR MEDIDO) estavam pretos com texto quase preto no tema
// claro, enquanto o resto do modal estava certo. Causa: os cards pintavam
// o fundo com var(--bg3), variavel da casca generica. Sem escolha de tema
// e com a empresa em dark, --bg3 vale #161616; ja o texto da pagina clara
// e --ux-ink (#0E1014). Preto sobre preto — mesma classe do defeito de
// Presenca de 13/12. A pagina de Medicoes e .ux-light-page: tudo dentro
// dela tem que usar a paleta --ux-*, que remapeia no tema escuro.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(root, "public/css/app.css"), "utf8");

function bloco(seletor) {
  const i = css.indexOf(seletor);
  expect(i, seletor + " existe no CSS").toBeGreaterThan(-1);
  const j = css.indexOf("}", i);
  return css.slice(i, j);
}

describe("historico de medicao — contraste dos cards de resumo", () => {
  it("card de resumo usa a paleta ux, nao var(--bg3) da casca escura", () => {
    const card = bloco(".medicao-page .med-history-summary > div {");
    expect(card).toMatch(/background:\s*var\(--ux-surface-2\)/);
    expect(card).toMatch(/color:\s*var\(--ux-ink\)/);
    expect(card).not.toMatch(/--bg3|--text3/);
  });

  it("rotulos do historico usam --ux-muted", () => {
    const rotulos = bloco(".medicao-page .med-history-summary span,");
    expect(rotulos).toContain(".medicao-page .med-history-head span");
    expect(rotulos).toContain(".medicao-page .med-history-photo-caption");
    expect(rotulos).toMatch(/color:\s*var\(--ux-muted\)/);
    expect(rotulos).not.toMatch(/--text3/);
  });

  it("botoes de foto e badge +n usam a paleta ux", () => {
    const fotos = bloco(".medicao-page .med-history-photo-more,");
    expect(fotos).toContain(".medicao-page .med-photo-more");
    expect(fotos).toMatch(/background:\s*var\(--ux-surface-3\)/);
    expect(fotos).not.toMatch(/--bg3|--text2|--text3/);
  });

  it("tema escuro remapeia os tokens ux usados nos cards", () => {
    const escuro = css.slice(css.indexOf("body.tema-escuro .ux-light-page"));
    for (const token of ["--ux-surface-2:", "--ux-surface-3:", "--ux-line:", "--ux-ink:", "--ux-muted:"]) {
      expect(escuro, token + " no tema escuro").toContain(token);
    }
  });
});
