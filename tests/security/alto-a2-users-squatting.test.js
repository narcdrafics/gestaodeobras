// A2 — squatting de users/<e-mail> (database.rules.json, users/$email .write).
//
// Problema: a 3ª alternativa da .write era
//   (!data.exists() && newData.child('uid').val() === auth.uid)
// sem checar que $email fosse o e-mail do autor. Qualquer usuário
// autenticado podia criar users/<e-mail-da-vítima> com uid próprio:
// (a) DoS de onboarding — a vítima não conseguia mais criar o próprio
//     users/<e-mail> (os updates exigem data.uid === auth.uid);
// (b) hijack de tenant no signup — a criação do perfil da vítima aceita
//     users/<e-mail-da-vítima>/tenantId como tenantId válido, e a vítima
//     teria o perfil criado dentro do tenant do atacante.
// Isso também é o resíduo conhecido que o fix C1 deixou: a âncora users/
// que o C1 usa para travar role/tenantId do perfil só fica sólida quando
// o squatting é corrigido.
//
// Correção (sugerida pela auditoria): na alternativa de criação, exigir
//   $email === auth.token.email.toLowerCase().replace('.', ',')
// o mesmo padrão que a 5ª alternativa da mesma regra já usava.
// Não foi mudado o fluxo de signup: a criação continua via cliente
// (self-signup em slug.js grava users/<próprio-e-mail> com uid próprio;
// criação manual de tenant pelo super_admin passa pela alternativa de
// super_admin, inalterada).
//
// O repo não tem emulador de rules/Java, então a verificação é estrutural
// sobre o JSON das regras, no padrão dos testes C1/C3/C4.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const write = rules.users.$email['.write'];

const EMAIL_KEY_CHECK = "$email === auth.token.email.toLowerCase().replace('.', ',')";

// Extrai o conteúdo do grupo externo "(alt1 || alt2 || ...)" da expressão
// "auth != null && ( ... )" e divide nas alternativas || de nível superior.
function topLevelAlternatives(expr) {
  const open = expr.indexOf('(');
  let depth = 0;
  let close = -1;
  for (let i = open; i < expr.length; i++) {
    if (expr[i] === "'") {
      // pula string literal
      i++;
      while (i < expr.length && expr[i] !== "'") i++;
      continue;
    }
    if (expr[i] === '(') depth++;
    if (expr[i] === ')') {
      depth--;
      if (depth === 0) { close = i; break; }
    }
  }
  expect(open).toBeGreaterThan(-1);
  expect(close).toBeGreaterThan(open);
  const inner = expr.slice(open + 1, close);
  const parts = [];
  let d = 0;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "'") {
      cur += c;
      i++;
      while (i < inner.length && inner[i] !== "'") { cur += inner[i]; i++; }
      if (i < inner.length) cur += inner[i];
      continue;
    }
    if (c === '(') d++;
    if (c === ')') d--;
    if (d === 0 && inner.slice(i, i + 2) === '||') {
      parts.push(cur);
      cur = '';
      i++;
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts.map((p) => p.trim());
}

describe('A2 — users/<email> não permite squatting sob e-mail de terceiros', () => {
  it('toda alternativa de criação exige que $email seja o e-mail do autor', () => {
    const alts = topLevelAlternatives(write);
    // Trava estrutural: qualquer nova alternativa precisa ser revisada aqui.
    expect(alts).toHaveLength(5);
    for (const alt of alts) {
      if (alt.includes('!data.exists()') && alt.includes("newData.child('uid')")) {
        expect(alt, `alternativa sem checagem de e-mail: ${alt}`).toContain(EMAIL_KEY_CHECK);
      }
    }
  });

  it('a alternativa vulnerável antiga não existe mais', () => {
    // O fragmento nu ainda aparece DENTRO da 5ª alternativa, mas lá ele é
    // guardado pelo $email === auth.token.email no início da alternativa.
    // O que não pode existir é uma alternativa de nível superior que seja
    // só a criação sem a checagem de e-mail.
    const alts = topLevelAlternatives(write);
    expect(alts).not.toContain(
      "(!data.exists() && newData.child('uid').val() === auth.uid)"
    );
    expect(write).toContain(
      "(!data.exists() && newData.child('uid').val() === auth.uid && auth.token.email != null && " +
        EMAIL_KEY_CHECK +
        ')'
    );
  });

  it('self-signup continua funcionando: criação com e-mail próprio e uid próprio', () => {
    const alts = topLevelAlternatives(write);
    // buildAccountUpdates (slug.js) grava users/<próprio-e-mail> com
    // uid próprio — passa pela alternativa de criação corrigida (e também
    // pelo ramo de criação da 5ª alternativa, que já exigia o e-mail).
    const criacaoPropria = alts.filter(
      (a) =>
        a.includes('!data.exists()') &&
        a.includes("newData.child('uid').val() === auth.uid") &&
        a.includes(EMAIL_KEY_CHECK)
    );
    expect(criacaoPropria.length).toBeGreaterThanOrEqual(1);
  });

  it('update próprio continua funcionando (uid/role/tenantId travados)', () => {
    const alts = topLevelAlternatives(write);
    const updateProprio = alts.filter(
      (a) =>
        a.includes('data.exists()') &&
        a.includes("data.child('uid').val() === auth.uid") &&
        a.includes("newData.child('role').val() === data.child('role').val()") &&
        a.includes("newData.child('tenantId').val() === data.child('tenantId').val()")
    );
    expect(updateProprio.length).toBeGreaterThanOrEqual(1);
  });

  it('super_admin continua podendo escrever em users/<email>', () => {
    const alts = topLevelAlternatives(write);
    // Criação manual de tenant (app_core.js) grava users/<e-mail-do-dono>
    // sem uid, pelo super_admin — passa pela 1ª alternativa.
    const superAdmin = alts.filter(
      (a) =>
        a.includes("root.child('profiles/' + auth.uid + '/role').val() === 'super_admin'") ||
        a.includes("auth.token.email === 'expresiveuk@gmail.com'")
    );
    expect(superAdmin.length).toBeGreaterThanOrEqual(1);
  });

  it('a âncora users/ do C1 continua sólida: perfil ancora role/tenantId em users/<próprio-e-mail>', () => {
    const roleValidate = rules.profiles.$uid.role['.validate'];
    expect(roleValidate).toContain(
      "root.child('users/' + auth.token.email.toLowerCase().replace('.', ',') + '/role').val()"
    );
    const tenantValidate = rules.profiles.$uid.tenantId['.validate'];
    expect(tenantValidate).toContain(
      "root.child('users/' + auth.token.email.toLowerCase().replace('.', ',') + '/tenantId').val()"
    );
  });
});
