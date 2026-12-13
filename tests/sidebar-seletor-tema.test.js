// Seletor de tema da sidebar (screenshot do Tony, 13/12/2026): o grupo
// Claro/Escuro/Automatico estourava a largura da sidebar e cortava o
// primeiro botao e o rotulo a esquerda. Causa: item flex sem min-width: 0
// nao encolhe abaixo do conteudo. O bloco tambem nao alinhava com os
// .nav-item e nao sumia na sidebar recolhida (so icones).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appHtml = read("public/app.html");

function regra(seletor) {
  const i = css.indexOf(seletor + " {");
  expect(i, seletor).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
}

describe("sidebar — seletor de tema cabe na largura", () => {
  it("botoes dividem a largura com min-width: 0 (sem estourar)", () => {
    const btn = regra(".tema-usuario-opcoes button");
    expect(btn).toContain("flex: 1 1 0");
    expect(btn).toContain("min-width: 0");
    expect(btn).toContain("white-space: nowrap");
    expect(btn).not.toMatch(/width:\s*\d+px/);
  });

  it("grupo sem largura fixa e limitado a sidebar", () => {
    const grupo = regra(".tema-usuario-opcoes");
    expect(grupo).toContain("display: flex");
    expect(grupo).toContain("max-width: 100%");
    expect(grupo).toContain("min-width: 0");
    expect(grupo).not.toMatch(/(^|[^-])width:\s*\d+px/);
    const bloco = regra(".tema-usuario");
    expect(bloco).toContain("max-width: 100%");
    expect(bloco).toContain("min-width: 0");
  });

  it("bloco alinha com os nav-item (margem 12px) e rotulo com o icone", () => {
    expect(regra(".tema-usuario")).toContain("margin: 2px 12px");
    const rotulo = regra(".tema-usuario-label");
    expect(rotulo).toContain("padding: 0 12px");
    const ico = regra(".tema-usuario-label .ico");
    expect(ico).toContain("width: 26px");
    expect(ico).toContain("min-width: 26px");
    expect(ico).toContain("flex-shrink: 0");
  });

  it("sidebar recolhida esconde o seletor como secoes e rotulos", () => {
    expect(css).toContain(".sidebar.collapsed .tema-usuario { display: none; }");
  });

  it("comportamento intacto: tres opcoes com handler e estado ativo", () => {
    for (const tema of ["claro", "escuro", "automatico"]) {
      expect(appHtml).toContain("data-tema-usuario=\"" + tema + "\"");
      expect(appHtml).toContain("definirTemaUsuario('" + tema + "')");
    }
    expect(regra(".tema-usuario-opcoes button.is-active")).toContain("background: var(--accent)");
  });
});
