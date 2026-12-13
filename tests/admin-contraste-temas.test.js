// Administracao: contraste nos temas claro e escuro.
//
// Video do Tony em 13/12/2026 testando Claro/Escuro/Automatico: no
// escuro, os cards "Limite Obras"/"Acessos Internos" e o card de
// situacao da assinatura (#billing-manage) ficavam brancos com texto
// claro em cima — fundo #F8FAFC inline (pacote 1) que nao acompanha
// body.tema-escuro, enquanto o texto herda a cor clara do tema.
// No claro, textos secundarios lavados: inline color:var(--text3)
// (#777 so no light-mode; nem existe no :root escuro) e rotulos com
// opacity em 11px. A pagina e ux-light-page: tudo deve usar a paleta
// --ux-*, que o tema escuro remapeia. A tabela de usuarios ainda
// morava fora da ux-light-page, na casca generica.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const admin = read("public/pages/admin.html");

describe("administracao — contraste nos temas", () => {
  it("cards de limite e assinatura sem fundo branco fixo", () => {
    expect(admin).not.toContain("#F8FAFC");
    const limite = admin.slice(admin.indexOf("Limite Obras") - 200, admin.indexOf("Limite Obras"));
    expect(limite).toContain("background: var(--ux-surface-2)");
    const manage = admin.slice(admin.indexOf('id="billing-manage"'), admin.indexOf('id="billing-manage"') + 200);
    expect(manage).toContain("background:var(--ux-surface-2)");
  });

  it("nenhuma variavel da casca generica sobra na pagina", () => {
    for (const v of ["var(--text", "var(--bg", "var(--border", "var(--muted"]) {
      expect(admin, v).not.toContain(v);
    }
  });

  it("rotulos secundarios sem opacity lavada", () => {
    expect(admin).not.toMatch(/opacity:\s*0\.[67]/);
    expect(admin).toContain("Limite Obras</div>");
    const rotulo = admin.slice(admin.indexOf("Limite Obras") - 120, admin.indexOf("Limite Obras"));
    expect(rotulo).toContain("color: var(--ux-muted)");
  });

  it("subdominio legivel nos dois temas", () => {
    expect(admin).not.toContain("#fcd34d");
    expect(admin).toContain("color:var(--ux-amber)");
    expect(admin).toContain("background:var(--ux-surface);");
    expect(admin).toContain("color:var(--ux-ink);");
  });

  it("tabela de usuarios dentro da pagina clara", () => {
    const iPagina = admin.indexOf("ux-light-page config-page");
    const iTabela = admin.indexOf("Usuários do Sistema");
    expect(iPagina).toBeGreaterThan(-1);
    expect(iTabela).toBeGreaterThan(iPagina);
    // o fechamento da pagina vem depois da tabela
    expect(admin.trimEnd().endsWith("</div>")).toBe(true);
    const entre = admin.slice(iPagina, iTabela);
    expect(entre).not.toContain("</div>\n\n<div class=\"table-wrap\">");
  });
});
