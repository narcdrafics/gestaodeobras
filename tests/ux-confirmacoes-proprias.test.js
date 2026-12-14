// Pacote 3 da auditoria de UX (13/12/2026) — confirmações e modais.
// Diálogo de confirmação próprio (confirmarAcao) no lugar dos 20
// confirm() nativos + downgrade, e os 2 modais de estoque dentro do
// sistema padrão de modais (openModal/closeModal, Esc, descarte).
import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const appCore = read("public/js/app_core.js");
const dataCore = read("public/js/data_core.js");
const estoqueMod = read("public/js/estoque.module.js");
const css = read("public/css/app.css");
const appHtml = read("public/app.html");

// Extrai o bloco do diálogo e executa sobre o DOM do jsdom.
function carregarDialogo() {
  const ini = appCore.indexOf("// ==================== DIÁLOGO DE CONFIRMAÇÃO PRÓPRIO");
  const fim = appCore.indexOf("// ==================== CONFIRMAÇÃO DE DESCARTE DE MODAIS");
  expect(ini).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(ini);
  const codigo = appCore.slice(ini, fim);
  const win = {};
  const api = new Function("window", "document", codigo + "\nreturn { confirmarAcao };")(win, document);
  return { ...api, win };
}

const overlay = () => document.querySelector(".confirmacao-overlay");
const btnConfirmar = () => document.querySelector('.confirmacao-footer [data-acao="confirmar"]');
const btnCancelar = () => document.querySelector('.confirmacao-footer [data-acao="cancelar"]');

describe("ux pacote 3 — diálogo de confirmação próprio", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("confirmar resolve true, mostra título/mensagem/rótulos e fecha", async () => {
    const { confirmarAcao, win } = carregarDialogo();
    expect(win.confirmarAcao).toBe(confirmarAcao);
    const promessa = confirmarAcao({
      titulo: "Excluir conta",
      mensagem: "EXCLUIR totalmente a conta de ana@exemplo.com?",
      rotuloConfirmar: "Excluir",
      destrutivo: true
    });
    expect(document.getElementById("confirmacao-titulo").textContent).toBe("Excluir conta");
    expect(document.getElementById("confirmacao-mensagem").textContent)
      .toContain("ana@exemplo.com");
    expect(btnConfirmar().textContent).toBe("Excluir");
    expect(btnCancelar().textContent).toBe("Cancelar");
    btnConfirmar().click();
    await expect(promessa).resolves.toBe(true);
    expect(overlay()).toBeNull();
  });

  it("cancelar resolve false e não executa a ação", async () => {
    const { confirmarAcao } = carregarDialogo();
    let executou = false;
    const promessa = confirmarAcao({ titulo: "Remover", mensagem: "Remover este registro?", rotuloConfirmar: "Remover", destrutivo: true })
      .then((ok) => { if (ok) executou = true; return ok; });
    btnCancelar().click();
    await expect(promessa).resolves.toBe(false);
    expect(executou).toBe(false);
    expect(overlay()).toBeNull();
  });

  it("variante destrutiva é vermelha e foca o Cancelar; comum foca o confirmar", async () => {
    const { confirmarAcao } = carregarDialogo();
    const p1 = confirmarAcao({ mensagem: "Excluir?", rotuloConfirmar: "Excluir", destrutivo: true });
    expect(btnConfirmar().classList.contains("btn-danger-solid")).toBe(true);
    expect(document.activeElement).toBe(btnCancelar());
    btnCancelar().click();
    await p1;

    const p2 = confirmarAcao({ mensagem: "Marcar como pago?", rotuloConfirmar: "Marcar como pago" });
    expect(btnConfirmar().classList.contains("btn-primary")).toBe(true);
    expect(btnConfirmar().classList.contains("btn-danger-solid")).toBe(false);
    expect(document.activeElement).toBe(btnConfirmar());
    btnConfirmar().click();
    await expect(p2).resolves.toBe(true);
  });

  it("Esc e clique fora cancelam", async () => {
    const { confirmarAcao } = carregarDialogo();
    const p1 = confirmarAcao({ mensagem: "Excluir?", destrutivo: true });
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(p1).resolves.toBe(false);
    expect(overlay()).toBeNull();

    const p2 = confirmarAcao({ mensagem: "Excluir?", destrutivo: true });
    overlay().dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await expect(p2).resolves.toBe(false);
    expect(overlay()).toBeNull();
  });

  it("mensagem com nome malicioso entra como texto, não HTML", async () => {
    const { confirmarAcao } = carregarDialogo();
    const promessa = confirmarAcao({
      titulo: "Remover usuário",
      mensagem: 'Remover usuário "<img src=x onerror=alert(1)>" desta empresa?',
      rotuloConfirmar: "Remover",
      destrutivo: true
    });
    expect(document.querySelector(".confirmacao-box img")).toBeNull();
    expect(document.getElementById("confirmacao-mensagem").textContent).toContain("<img");
    btnCancelar().click();
    await promessa;
  });

  it("nenhum confirm() nativo sobra no app", () => {
    const arquivos = [];
    const varrer = (dir) => {
      for (const nome of fs.readdirSync(path.join(root, dir))) {
        const rel = `${dir}/${nome}`;
        if (fs.statSync(path.join(root, rel)).isDirectory()) varrer(rel);
        else if (/\.(js|html)$/.test(nome)) arquivos.push(rel);
      }
    };
    varrer("public/js");
    varrer("public/pages");
    varrer("public/modals");
    arquivos.push("public/app.html");
    for (const rel of arquivos) {
      expect(read(rel), rel).not.toMatch(/(?<![a-zA-Z_.])confirm\s*\(/);
    }
    // os chamadores migraram para o diálogo próprio
    // (21 desde a branch 5 de adiantamentos: excluir medição compensada)
    expect((appCore.match(/await confirmarAcao\(/g) || []).length).toBe(21);
    expect(dataCore).toContain("await confirmarAcao({");
  });

  it("CSS: diálogo acima do modal, botão destrutivo e alvo de toque", () => {
    expect(css).toContain(".confirmacao-overlay {");
    expect(css).toMatch(/\.confirmacao-overlay \{[^}]*z-index: 1100;/);
    expect(css).toContain(".btn-danger-solid { background: #DC2626;");
    expect(css).toContain(".confirmacao-footer .btn { min-height: 44px;");
    expect(css).toContain("white-space: pre-line;");
  });
});

describe("ux pacote 3 — modais de estoque no sistema padrão", () => {
  it("entrada e movimentação são fragmentos, sem overlay próprio", () => {
    for (const rel of ["public/modals/modal-entrada-estoque.html", "public/modals/modal-movimentacao-estoque.html"]) {
      const html = read(rel);
      expect(html, rel).not.toContain("modal-overlay");
      expect(html, rel).not.toContain("modal-box");
      expect(html, rel).toContain('class="modal-header"');
      expect(html, rel).toContain('class="modal-footer"');
    }
    expect(read("public/modals/modal-entrada-estoque.html")).toContain('onclick="closeModalEntrada()"');
    expect(read("public/modals/modal-movimentacao-estoque.html")).toContain('onclick="fecharModalMovimentacao()"');
  });

  it("app.html não pré-carrega mais os modais de estoque", () => {
    expect(appHtml).not.toContain("CARREGAR MODAIS ESTOQUE");
    expect(appHtml).not.toContain("carregarHTML('modals/modal-entrada-estoque.html')");
    expect(appHtml).not.toContain("carregarHTML('modals/modal-movimentacao-estoque.html')");
  });

  it("abrir/fechar passam por openModal/closeModal e salvar não pergunta descarte", () => {
    expect(appCore).toContain("await openModal('modal-entrada-estoque')");
    expect(appCore).toContain("fecharModalSalvo('modal-entrada-estoque')");
    expect(estoqueMod).toContain("await openModal('modal-movimentacao-estoque')");
    expect(estoqueMod).toContain("await closeModal('modal-movimentacao-estoque')");
    expect(estoqueMod).toContain("fecharModalSalvo('modal-movimentacao-estoque')");
    expect(estoqueMod).not.toContain("style.display = 'flex'");
    // editar pré-preenche e renova o snapshot (não pergunta descarte à toa)
    expect(estoqueMod).toContain("renovarSnapshotModal()");
    expect(appCore).toContain("window.renovarSnapshotModal = renovarSnapshotModal;");
  });
});
