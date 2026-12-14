// Aba "Zerados" do Estoque com cor de urgencia (pedido do Tony em
// 13/12/2026, sobre o screenshot das abas): vermelho legivel nos dois
// temas, contagem so com itens zerados, estado ativo preservado.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");

describe("estoque — aba Zerados urgente", () => {
  it("aba marcada urgente com espaco de contagem", () => {
    const html = read("public/pages/estoque.html");
    expect(html).toContain('class="est-tab is-urgente" id="est-tab-zerado"');
    expect(html).toContain('id="est-tab-zerado-count"');
  });

  it("vermelho nos dois temas, ativa solida sem perder o estado", () => {
    expect(css).toContain(".est-tab.is-urgente { color: var(--ux-red); background: var(--ux-tint-red); }");
    expect(css).toContain(".est-tab.is-urgente.is-active { background: #DC2626; color: #fff; }");
    // a regra generica de aba ativa no escuro nao apaga a urgencia
    expect(css).toContain("body.tema-escuro .est-tab.is-urgente.is-active { background: #DC2626; color: #fff;");
    // contagem escondida sem zerados, pilula solida com zerados
    expect(css).toContain(".est-tab.is-urgente .est-tab-count { display: none; }");
    expect(css).toMatch(/\.est-tab\.is-urgente\.tem-zerados \.est-tab-count \{[^}]*background: #DC2626; color: #fff;/);
  });

  it("contagem vem do saldo zerado e atualiza nos renders do estoque", () => {
    const js = read("public/js/app_core.js");
    expect(js).toContain("const zerados = (DB.estoque || []).filter(e => window.calcSaldo(e) <= 0).length;");
    expect(js).toContain("btn.classList.toggle('tem-zerados', zerados > 0);");
    expect(js.match(/atualizarAbaZeradosEstoque\(\);/g).length).toBeGreaterThanOrEqual(2);
  });
});
