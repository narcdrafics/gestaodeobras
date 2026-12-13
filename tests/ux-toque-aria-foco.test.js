// Pacote 4 da auditoria de UX (13/12/2026), parte 2 — toque minimo,
// aria-label e foco visivel. Auditoria §5/§8: .btn-sm ~31px, botoes de
// icone 30px sem aria-label, nenhum :focus-visible no app.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");
const appHtml = read("public/app.html");
const obras = read("public/pages/obras.html");

describe("ux pacote 4 parte 2 — foco visivel", () => {
  it("app.css tem :focus-visible global na cor de acao, sem contorno no clique", () => {
    expect(css).toContain(":focus-visible { outline: 2px solid var(--ux-safety, #F26B1D); outline-offset: 2px; }");
    expect(css).toContain(":focus:not(:focus-visible) { outline: none; }");
  });
});

describe("ux pacote 4 parte 2 — Alvo de toque minimo de 40px no mobile", () => {
  const bloco = css.slice(css.indexOf("Alvo de toque minimo de 40px"));
  it("botoes de acao e chips tem min-height 40px ate 768px", () => {
    expect(bloco).toContain("@media (max-width: 768px)");
    expect(bloco).toContain(".btn, .ux-btn, .btn-sm, .ux-light-page .btn, .view-btn, .tar-chip,");
    expect(bloco).toContain(".ux-filtros-btn, .header-btn-share { min-height: 40px; }");
  });
  it("botoes de icone e fechar de modal tem 40px", () => {
    expect(bloco).toContain(".or-view-btn, .od-icon-btn { width: 40px; height: 40px; }");
    expect(bloco).toContain(".menu-toggle { min-width: 40px; width: 40px; height: 40px; }");
    expect(bloco).toContain(".modal-close, .med-gallery-close, .med-gallery-nav {");
    expect(bloco).toContain("min-width: 40px; min-height: 40px;");
  });
  it("acoes dos cards compactos (almocos/lote) nao ficam no padding 4px 8px", () => {
    expect(bloco).toContain(".lote-col-acoes .btn { min-height: 40px; padding: 8px 12px; }");
  });
});

describe("ux pacote 4 parte 2 — aria-label em botao so-icone", () => {
  it("menu e compartilhar do cabecalho", () => {
    expect(appHtml).toContain("title=\"Menu principal\" aria-label=\"Menu principal\"");
    expect(appHtml).toContain("title=\"Compartilhar visual\" aria-label=\"Compartilhar visual\"");
  });
  it("alternar cards/tabela de Obras", () => {
    expect(obras).toContain("aria-label=\"Ver obras em cards\"");
    expect(obras).toContain("aria-label=\"Ver obras em tabela\"");
  });
  it("todo modal-close estatico tem aria-label Fechar", () => {
    const dir = path.join(root, "public/modals");
    for (const nome of fs.readdirSync(dir).filter((n) => n.endsWith(".html"))) {
      const html = fs.readFileSync(path.join(dir, nome), "utf8");
      for (const m of html.matchAll(/<button class="modal-close"[^>]*>/g)) {
        expect(m[0], nome).toContain("aria-label=\"Fechar\"");
      }
    }
  });
  it("botoes de icone gerados no JS", () => {
    expect(appCore).toContain("title=\"Ver equipe\" aria-label=\"Ver equipe\"");
    expect(appCore).toContain("title=\"Ver evidência\" aria-label=\"Ver evidência\"");
    expect(appCore).toContain("title=\"Foto anterior\" aria-label=\"Foto anterior\"");
    expect(appCore).toContain("title=\"Próxima foto\" aria-label=\"Próxima foto\"");
  });
});

describe("ux pacote 4 parte 2 — contraste e fonte pequena", () => {
  it("thead e badge das paginas claras sobem de 10px para 11px", () => {
    expect(css).toContain(".ux-light-page thead th { background: var(--ux-surface-2); color: var(--ux-muted); font-size: 11px;");
    expect(css).toContain(".ux-light-page .badge { border-radius: 6px; font-size: 11px;");
  });
  it("cinzas secundarios legiveis nos dois temas", () => {
    expect(css).toContain("--muted: #9A9A9A;");
    expect(css).toContain("--sb-text: #9A9A9A;");
    expect(css).toContain("--muted: #6B6B6B;");
    expect(css).not.toContain("--muted: #888888;");
  });
});
