// Regressão 23/12/2026: solicitar aprovação negava com PERMISSION_DENIED.
// O cliente desvia para aprovação (requerAprovacao) tipos que o ramo de
// CRIAÇÃO manual das rules não permitia ao papel: encarregado sem
// medicao_fechamento/financeiro/orçamento/compra, engenheiro sem
// trabalhador_*, RH sem medicao_correcao e preso ao override, comprador
// sem ramo nenhum (medição com valor desvia para todo não-admin).
// A criação agora é gerada do catálogo (podeSolicitarAprovacao).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const catalogo = require("../functions/permissoes.js");
const root = path.resolve(import.meta.dirname, "..");
const rules = JSON.parse(fs.readFileSync(path.join(root, "database.rules.json"), "utf8")).rules;
const write = rules.tenants.$tenantId.aprovacoes.$id[".write"];

class Snap {
  constructor(raiz, caminho = []) { this.raiz = raiz; this.caminho = caminho; }
  get valor() { return this.caminho.reduce((a, k) => (a == null ? null : a[k]), this.raiz); }
  child(p) { return new Snap(this.raiz, [...this.caminho, ...String(p).split("/").filter(Boolean)]); }
  parent() { return new Snap(this.raiz, this.caminho.slice(0, -1)); }
  val() { return this.valor === undefined ? null : this.valor; }
  exists() { return this.valor != null; }
  isString() { return typeof this.valor === "string"; }
  isNumber() { return typeof this.valor === "number"; }
  isBoolean() { return typeof this.valor === "boolean"; }
}

const TIPOS = Object.keys(catalogo.MODULO_POR_TIPO_SOLICITACAO);

function avaliar(estado, novoEstado, auth) {
  return Function("auth", "root", "data", "newData", "now", "$tenantId", "$id",
    "return (" + write + ")")(
    auth, new Snap(estado),
    new Snap(estado, ["tenants", "t1", "aprovacoes", "x"]),
    new Snap(novoEstado, ["tenants", "t1", "aprovacoes", "x"]),
    Date.now(), "t1", "x");
}

function solicitar(role, tipo, { override = null, config = null } = {}) {
  const perfil = { role, tenantId: "t1" };
  if (override) perfil.modulosPermitidos = override;
  const tenant = { billingState: "ativo", emailAdmin: "a@a.com", aprovacoes: {} };
  if (config) tenant.config = { permissoesRoles: config };
  const estado = { profiles: { u1: perfil }, tenants: { t1: tenant } };
  const agora = Date.now();
  const novo = JSON.parse(JSON.stringify(estado));
  novo.tenants.t1.aprovacoes.x = {
    id: "x", tipo, status: "pendente", solicitadoPor: "u1",
    solicitadoEm: agora, expiraEm: agora + 1296000000,
    descricao: "d", payload: { obra: "o1" }, alvo: ""
  };
  const auth = { uid: "u1", token: { uid: "u1", email: "u@a.com", role, tenantId: "t1" } };
  return avaliar(estado, novo, auth);
}

function decidir(role, tipo, solicitante = "outro") {
  const agora = Date.now();
  const payload = { obra: "o1" };
  const ap = { tipo, status: "pendente", solicitadoPor: solicitante,
    solicitadoEm: agora - 1000, expiraEm: agora + 100000, payload };
  const estado = { profiles: { u1: { role, tenantId: "t1" } },
    tenants: { t1: { billingState: "ativo", emailAdmin: "a@a.com", aprovacoes: { x: ap } } } };
  const novo = JSON.parse(JSON.stringify(estado));
  // payload compartilhado: igualdade de objeto do avaliador local.
  novo.tenants.t1.aprovacoes.x = { ...ap, status: "aprovado", decididoPor: "u1",
    decididoEm: agora, decididoPorPapel: role, notificarAdmin: true };
  const auth = { uid: "u1", token: { uid: "u1",
    email: role === "admin" ? "a@a.com" : "u@a.com", role, tenantId: "t1" } };
  return avaliar(estado, novo, auth);
}

describe("solicitar aprovação — rules de criação", () => {
  it("encarregado e engenheiro solicitam todos os tipos (desvio do cliente)", () => {
    for (const role of ["encarregado", "engenheiro"]) {
      for (const tipo of TIPOS) expect(solicitar(role, tipo), role + "/" + tipo).toBe(true);
    }
  });

  it("regressão direta: encarregado solicita medicao_fechamento", () => {
    expect(solicitar("encarregado", "medicao_fechamento")).toBe(true);
  });

  it("comprador só solicita medicao_fechamento; admin e pendente não solicitam", () => {
    for (const tipo of TIPOS) {
      expect(solicitar("comprador", tipo), tipo).toBe(tipo === "medicao_fechamento");
      expect(solicitar("admin", tipo), tipo).toBe(false);
      expect(solicitar("pendente", tipo), tipo).toBe(false);
    }
  });

  it("RH sem override solicita no menu padrão e com matriz concedida", () => {
    expect(solicitar("rh", "trabalhador_add")).toBe(true);
    expect(solicitar("rh", "medicao_fechamento")).toBe(true);
    expect(solicitar("rh", "medicao_correcao")).toBe(false);
    expect(solicitar("rh", "financeiro_lancamento")).toBe(false);
    expect(solicitar("rh", "financeiro_lancamento",
      { config: { rh: { financeiro: true } } })).toBe(true);
  });

  it("RH com override: override vence a matriz", () => {
    expect(solicitar("rh", "medicao_correcao", { override: { medicao: true } })).toBe(false);
    expect(solicitar("rh", "medicao_fechamento", { override: { funcionarios: true } })).toBe(false);
    expect(solicitar("rh", "trabalhador_add", { override: { funcionarios: true } })).toBe(true);
  });

  it("módulo revogado na matriz bloqueia a solicitação", () => {
    expect(solicitar("encarregado", "medicao_fechamento",
      { config: { encarregado: { medicoes: false } } })).toBe(false);
    expect(solicitar("comprador", "medicao_fechamento",
      { config: { comprador: { medicoes: false } } })).toBe(false);
    expect(solicitar("engenheiro", "trabalhador_add",
      { config: { engenheiro: { trabalhadores: false } } })).toBe(false);
  });

  it("catálogo podeSolicitarAprovacao concorda com as rules", () => {
    for (const role of ["encarregado", "engenheiro", "comprador", "rh", "admin", "pendente"]) {
      for (const tipo of TIPOS) {
        expect(catalogo.podeSolicitarAprovacao(role, tipo, {}), role + "/" + tipo)
          .toBe(solicitar(role, tipo));
      }
    }
  });

  it("decisão restrita intacta: medição admin-only, auto-aprovação proibida", () => {
    expect(decidir("admin", "medicao_fechamento")).toBe(true);
    expect(decidir("admin", "medicao_correcao")).toBe(true);
    for (const role of ["encarregado", "engenheiro", "comprador", "rh"]) {
      expect(decidir(role, "medicao_fechamento"), role).toBe(false);
      expect(decidir(role, "medicao_correcao"), role).toBe(false);
    }
    expect(decidir("admin", "medicao_fechamento", "u1")).toBe(false);
    expect(decidir("engenheiro", "movimentacao_estoque")).toBe(true);
  });
});
