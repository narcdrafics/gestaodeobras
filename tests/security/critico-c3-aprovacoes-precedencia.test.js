// C3 — precedência || na regra de aprovacoes/$id (database.rules.json,
// tenants/$tenantId/aprovacoes/$id .write).
//
// Problema confirmado por parsing estrutural da expressão (o repo não tem
// emulador de rules/Java, então não há teste comportamental no simulador):
// a regra tinha 6 alternativas || de nível superior; o prefixo de segurança
// da decisão (pendente, não expirada, payload imutável, decididoPor ===
// auth.uid, decididoEm numérico, motivo se rejeitado, demais campos iguais,
// sem expiradoEm/aplicadoEm) só se ligava à alternativa do admin. RH e
// engenheiro decidiam por escrita direta no RTDB sem nenhuma dessas travas:
// RH reescrevia o payload e decidia pedidos expirados/rejeitados (e podia
// até fabricar um pedido já aprovado do zero), engenheiro reescrevia o
// payload de movimentação de estoque e auto-aprovava. O trigger
// (aplicarAprovacaoPorId/podeAplicar) não neutraliza isso: ele não tem o
// "antes" para comparar o payload, aceita decididoPor/decididoPorPapel
// arbitrários (só confere que existem e que o papel pode decidir) e aceita
// transição rejeitado -> aprovado. A API decidir() é segura, mas ela usa
// Admin SDK — as rules são a barreira para escrita direta, e era essa
// barreira que estava furada.
//
// Correção: 2 parênteses — o prefixo de segurança agora envolve o grupo
// (admin || rh || engenheiro), valendo para os três papéis. Criação
// (encarregado/mestre, engenheiro, RH) e prefixo externo (auth, tenantId,
// billingState) não mudaram.
//
// Fluxos legítimos preservados:
//  - criação direta pelo cliente (aprovacoes_ui.js push().set()) —
//    alternativas 1-3, com !data.exists() e status 'pendente'.
//  - decisão via API decidirAprovacaoApi (Admin SDK, ignora rules) — a API
//    escreve só status/decididoPor/decididoEm/decididoPorPapel, sem tocar
//    em payload/tipo/solicitadoPor/etc., então o prefixo vale para ela.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const write = rules.tenants.$tenantId.aprovacoes.$id['.write'];

// ---------- mini-parser de expressões booleanas das RTDB rules ----------
// Precedência: ?: < || < && < comparação < +|- < *|/|% < unário < primário.
function tokenize(s) {
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const op3 = s.slice(i, i + 3);
    const op2 = s.slice(i, i + 2);
    if (['&&', '||', '===', '!==', '==', '!=', '<=', '>='].includes(op3) || ['&&', '||', '==', '!=', '<=', '>='].includes(op2)) {
      const op = ['===', '!=='].includes(op3) ? op3 : op2;
      toks.push({ t: op }); i += op.length; continue;
    }
    if ('()!<>+-*/%?:.,'.includes(c)) { toks.push({ t: c }); i++; continue; }
    if (c === "'") {
      let j = i + 1, v = '';
      while (j < s.length && s[j] !== "'") { v += s[j] === '\\' ? s[++j] : s[j]; j++; }
      toks.push({ t: 'str', v }); i = j + 1; continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      toks.push({ t: 'num', v: s.slice(i, j) }); i = j; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < s.length && /[A-Za-z0-9_$]/.test(s[j])) j++;
      toks.push({ t: 'id', v: s.slice(i, j) }); i = j; continue;
    }
    throw new Error('char inesperado ' + JSON.stringify(c) + ' @' + i);
  }
  toks.push({ t: 'EOF' });
  return toks;
}

function parse(s) {
  const toks = tokenize(s);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (t) => { const tok = next(); if (tok.t !== t) throw new Error(`esperava ${t}, veio ${JSON.stringify(tok)}`); };
  function primary() {
    const tok = next();
    if (tok.t === '(') { const e = ternary(); expect(')'); return e; }
    if (tok.t === 'id' || tok.t === 'num' || tok.t === 'str') {
      let node = { kind: tok.t, v: tok.v, src: tok.t === 'str' ? `'${tok.v}'` : tok.v };
      while (true) {
        if (peek().t === '.') { next(); const a = next(); node = { kind: 'dot', src: node.src + '.' + a.v }; }
        else if (peek().t === '(') {
          next(); const args = [];
          if (peek().t !== ')') { args.push(ternary()); while (peek().t === ',') { next(); args.push(ternary()); } }
          expect(')'); node = { kind: 'call', src: node.src + '(' + args.map((a) => a.src).join(', ') + ')' };
        } else if (peek().t === '[') {
          next(); const idx = ternary(); expect(']'); node = { kind: 'idx', src: node.src + '[' + idx.src + ']' };
        } else break;
      }
      return node;
    }
    throw new Error('primário inesperado ' + JSON.stringify(tok));
  }
  function unary() {
    if (peek().t === '!') { next(); const o = unary(); return { kind: 'not', src: '!' + o.src }; }
    return primary();
  }
  function mul() { let l = unary(); while (['*', '/', '%'].includes(peek().t)) { const op = next().t; const r = unary(); l = { kind: 'bin', op, src: `${l.src} ${op} ${r.src}` }; } return l; }
  function add() { let l = mul(); while (['+', '-'].includes(peek().t)) { const op = next().t; const r = mul(); l = { kind: 'bin', op, src: `${l.src} ${op} ${r.src}` }; } return l; }
  function cmp() { let l = add(); while (['===', '!==', '==', '!=', '<', '>', '<=', '>='].includes(peek().t)) { const op = next().t; const r = add(); l = { kind: 'bin', op, src: `${l.src} ${op} ${r.src}` }; } return l; }
  function and() { let l = cmp(); while (peek().t === '&&') { next(); const r = cmp(); l = { kind: 'and', items: [...(l.kind === 'and' ? l.items : [l]), r], src: `${l.src} && ${r.src}` }; } return l; }
  function or() { let l = and(); while (peek().t === '||') { next(); const r = and(); l = { kind: 'or', items: [...(l.kind === 'or' ? l.items : [l]), r], src: `${l.src} || ${r.src}` }; } return l; }
  function ternary() { const c = or(); if (peek().t === '?') { next(); const a = ternary(); expect(':'); const b = ternary(); return { kind: 'tern', src: `${c.src} ? ${a.src} : ${b.src}` }; } return c; }
  const ast = ternary();
  if (peek().t !== 'EOF') throw new Error('resto inesperado ' + JSON.stringify(peek()));
  return ast;
}

function flatAnd(node) {
  return node.kind === 'and' ? node.items.flatMap(flatAnd) : [node];
}
function flatOr(node) {
  return node.kind === 'or' ? node.items.flatMap(flatOr) : [node];
}

const ast = parse(write);
const topAnd = ast.kind === 'and' ? ast.items : [ast];
const grupo = topAnd[topAnd.length - 1];
const alternativas = flatOr(grupo);

const GUARDAS_DECISAO = [
  "data.exists()",
  "data.child('status').val() === 'pendente'",
  "now < data.child('expiraEm').val()",
  "newData.child('status').val() === 'aprovado'",
  "newData.child('status').val() === 'rejeitado'",
  "newData.child('decididoPor').val() === auth.uid",
  "newData.child('decididoEm').isNumber()",
  "newData.child('payload').val() === data.child('payload').val()",
  "newData.child('tipo').val() === data.child('tipo').val()",
  "newData.child('solicitadoPor').val() === data.child('solicitadoPor').val()",
  "newData.child('solicitadoEm').val() === data.child('solicitadoEm').val()",
  "newData.child('expiraEm').val() === data.child('expiraEm').val()",
  "newData.child('alertas').val() === data.child('alertas').val()",
  "!newData.child('expiradoEm').exists()",
  "!newData.child('aplicadoEm').exists()",
];

describe('C3 — aprovacoes/$id: prefixo de decisão vale para admin, RH e engenheiro', () => {
  it('o grupo de alternativas tem exatamente 5: 4 criações + 1 decisão', () => {
    expect(grupo.kind).toBe('or');
    expect(alternativas).toHaveLength(5);
  });

  it('o prefixo externo (auth, tenant, billing) continua valendo para todas', () => {
    expect(topAnd[0].src).toContain('auth != null');
    expect(write).toContain("root.child('profiles/' + auth.uid + '/tenantId').val() === $tenantId");
    expect(write).toContain("root.child('tenants/' + $tenantId + '/billingState').val() !== 'somente_leitura'");
    expect(write).toContain("root.child('tenants/' + $tenantId + '/billingState').val() !== 'bloqueado'");
  });

  it('alternativas 1-4 são criação (roles editáveis, incl. comprador medição)', () => {
    for (const alt of alternativas.slice(0, 4)) {
      expect(alt.src).toContain('!data.exists()');
      expect(alt.src).toContain("newData.child('status').val() === 'pendente'");
      expect(alt.src).toContain("newData.child('expiraEm').val() === newData.child('solicitadoEm').val() + 1296000000");
      expect(alt.src).not.toContain('decididoPorPapel');
    }
  });

  it('a alternativa de decisão carrega TODAS as guardas de segurança', () => {
    const decisao = alternativas[4];
    for (const guarda of GUARDAS_DECISAO) {
      expect(decisao.src).toContain(guarda);
    }
    expect(decisao.src).toContain("newData.child('status').val() !== 'rejeitado'");
    expect(decisao.src).toContain("newData.child('motivo').isString()");
  });

  it('a alternativa de decisão é um único && cujo último termo é (admin || roles editáveis)', () => {
    // Matriz editável: todo role editável pode decidir se a config liberar
    // aprovações + módulo do tipo; os ramos continuam DENTRO da
    // alternativa de decisão (guardas do C3), nunca soltos.
    const decisao = alternativas[4];
    const conjunctos = flatAnd(decisao);
    const ultimo = conjunctos[conjunctos.length - 1];
    expect(ultimo.kind).toBe('or');
    const papeis = flatOr(ultimo);
    expect(papeis).toHaveLength(5);
    expect(papeis[0].src).toContain("decididoPorPapel').val() === 'admin'");
    expect(papeis[1].src).toContain("decididoPorPapel').val() === 'engenheiro'");
    expect(papeis[2].src).toContain("decididoPorPapel').val() === 'encarregado'");
    expect(papeis[3].src).toContain("decididoPorPapel').val() === 'comprador'");
    expect(papeis[4].src).toContain("decididoPorPapel').val() === 'rh'");
    for (const ramo of papeis.slice(1)) {
      expect(ramo.src).toContain('config/permissoesRoles/');
      expect(ramo.src).not.toContain("medicao_correcao");
    }
  });

  it('nenhuma decisão de RH ou engenheiro existe como alternativa solta (o buraco do C3)', () => {
    for (const alt of alternativas) {
      if (alt.src.includes("decididoPorPapel').val() === 'rh'") || alt.src.includes("decididoPorPapel').val() === 'engenheiro'")) {
        // Se menciona RH/engenheiro decidindo, tem que ser dentro da
        // alternativa de decisão — que carrega o payload imutável.
        expect(alt.src).toContain("newData.child('payload').val() === data.child('payload').val()");
        expect(alt.src).toContain("newData.child('decididoPor').val() === auth.uid");
        expect(alt.src).toContain('now < data.child(\'expiraEm\').val()');
      }
    }
    // E o padrão vulnerável antigo não existe mais: o prefixo ligado direto
    // ao grupo do admin com só 2 parênteses (o 3º parêntese é o do grupo).
    expect(write).not.toContain("!newData.child('aplicadoEm').exists() && ((auth.token.role === 'admin'");
  });

  it('o grupo de decisão abre com parêntese explícito logo após o prefixo', () => {
    expect(write).toContain("!newData.child('aplicadoEm').exists() && (((auth.token.role === 'admin'");
  });
});
