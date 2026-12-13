// Seletor de tema sem CSS no desktop (screenshot do Tony, 13/12/2026
// 17:40): botoes Claro/Escuro/Automatico como caixas brancas nativas.
// Causa raiz: o @media (max-width: 768px) dos filtros recolhiveis
// (pacote 2) nunca fechava — a uniao de blocos no merge perdeu a chave
// de fechamento e tudo depois dele (tema escuro/claro, seletor de tema,
// foco visivel) ficou aninhado dentro do breakpoint mobile. No celular
// funcionava (aninhamento CSS + media casando); no desktop as regras
// nao aplicavam e o botao caia no estilo nativo do navegador.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(root, "public/css/app.css"), "utf8");
const semComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");

function profundidadeAte(indice) {
  let depth = 0;
  for (const ch of semComentarios.slice(0, indice)) {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
  }
  return depth;
}

function regra(seletor) {
  const i = css.indexOf(seletor + " {");
  expect(i, seletor).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
}

describe("sidebar — seletor de tema com estilo (fora do breakpoint mobile)", () => {
  it("app.css tem chaves balanceadas (nenhum @media aberto)", () => {
    const abre = (semComentarios.match(/{/g) || []).length;
    const fecha = (semComentarios.match(/}/g) || []).length;
    expect(abre).toBe(fecha);
  });

  it("regras do seletor vivem no nivel raiz, nao dentro de @media mobile", () => {
    for (const seletor of [".tema-usuario {", ".tema-usuario-opcoes {", ".tema-usuario-opcoes button {"]) {
      const i = semComentarios.indexOf(seletor);
      expect(i, seletor).toBeGreaterThan(-1);
      expect(profundidadeAte(i), seletor).toBe(0);
    }
  });

  it("botoes tem fundo/cor/borda proprios, sem estilo nativo", () => {
    const grupo = regra(".tema-usuario-opcoes");
    expect(grupo).toContain("background: var(--bg3)");
    expect(grupo).toContain("border: 1px solid var(--border)");
    const btn = regra(".tema-usuario-opcoes button");
    expect(btn).toContain("background: transparent");
    expect(btn).toContain("border: 0");
    expect(btn).toContain("color: var(--sb-text)");
    expect(btn).toContain("flex: 1 1 0");
    expect(btn).toContain("min-width: 0");
  });

  it("estado ativo destacado na cor de marca", () => {
    const ativo = regra(".tema-usuario-opcoes button.is-active");
    expect(ativo).toContain("background: var(--accent)");
    expect(ativo).toContain("color: #fff");
  });
});
