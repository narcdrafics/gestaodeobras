// C1 — qualquer usuário convidado virava admin do próprio tenant.
// Vetores fechados aqui (database.rules.json, profiles/$uid):
//  1. Criação de perfil com role livre ('admin' escolhido pelo cliente).
//  2. Delete do próprio perfil (delete ignora .validate) + recriação como admin.
//  3. Mistura de fontes: tenantId de um convite + role de outro registro.
// Fluxos legítimos preservados:
//  - self-signup: users/<email> é criado com role 'admin' pelo
//    createTenantAccount (slug.js) antes do perfil — o perfil nasce 'admin'.
//  - convite: papel igual ao do convite, tenant igual ao do convite.
//  - passaporte global: papel igual ao de users/<email>.
//  - passaporte super_admin: perfil nasce 'admin'; o servidor promove depois.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const perfil = rules.profiles.$uid;
const EMAIL_KEY = "auth.token.email.toLowerCase().replace('.', ',')";

function parentesesBalanceados(expr) {
  let saldo = 0;
  for (const ch of expr) {
    if (ch === '(') saldo++;
    if (ch === ')') saldo--;
    if (saldo < 0) return false;
  }
  return saldo === 0;
}

describe('C1 — profiles/$uid sem escalação a admin', () => {
  it('role na criação é o papel do convite, casado com o tenant do convite', () => {
    const role = perfil.role['.validate'];
    expect(role).toContain(
      `newData.parent().child('tenantId').val() === root.child('invites/' + ${EMAIL_KEY} + '/tenantId').val()`
    );
    expect(role).toContain(
      `newData.val() === root.child('invites/' + ${EMAIL_KEY} + '/role').val()`
    );
  });

  it('role na criação é o papel do passaporte global, casado com o tenant do passaporte', () => {
    const role = perfil.role['.validate'];
    expect(role).toContain(
      `newData.parent().child('tenantId').val() === root.child('users/' + ${EMAIL_KEY} + '/tenantId').val()`
    );
    expect(role).toContain(
      `newData.val() === root.child('users/' + ${EMAIL_KEY} + '/role').val()`
    );
  });

  it("não existe mais alternativa livre de papel na criação", () => {
    const role = perfil.role['.validate'];
    expect(role).not.toContain("newData.val() === 'admin' ||");
    expect(role).not.toContain("newData.val() === 'rh' ||");
    expect(role).not.toContain("newData.val() === 'engenheiro' ||");
    expect(role).not.toContain("newData.val() === 'desativado'");
  });

  it("self-signup continua funcionando: users/ com role admin ancora perfil admin", () => {
    // createTenantAccount (slug.js) grava users/<email> com role 'admin'
    // antes do perfil; a âncora users/ permite role 'admin' nesse caso.
    const role = perfil.role['.validate'];
    expect(role).toContain(
      `newData.val() === root.child('users/' + ${EMAIL_KEY} + '/role').val()`
    );
  });

  it("passaporte super_admin cria o perfil como 'admin' (rebaixamento seguro)", () => {
    const role = perfil.role['.validate'];
    expect(role).toContain(
      `(newData.val() === 'admin' && root.child('users/' + ${EMAIL_KEY} + '/role').val() === 'super_admin')`
    );
    // ...mas nunca como super_admin.
    expect(role).not.toContain("newData.val() === 'super_admin'");
  });

  it('o dono não pode apagar o próprio perfil (delete ignora .validate)', () => {
    // A alternativa de update próprio agora exige newData.exists(): sem
    // ela, o delete passava porque todos os !newData.child(...).exists()
    // são verdadeiros quando newData é nulo.
    expect(perfil['.write']).toContain(
      "data.exists() && newData.exists() && (!newData.child('uid')"
    );
  });

  it('a criação do perfil exige role e tenantId presentes', () => {
    expect(perfil['.write']).toContain(
      "newData.child('role').exists() && newData.child('tenantId').exists()"
    );
  });

  it('super_admin continua podendo escrever/apagar perfis (remoção de usuário)', () => {
    // deleteTenant/deleteGlobalUser (super admin) usam a alternativa de
    // super_admin, que não exige newData.exists().
    expect(perfil['.write']).toContain(
      "root.child('profiles/' + auth.uid + '/role').val() === 'super_admin'"
    );
  });

  it('role continua imutável no update', () => {
    expect(perfil.role['.validate']).toContain(
      "data.exists() ? newData.val() === data.val()"
    );
    expect(perfil['.write']).toContain(
      "newData.child('role').val() === data.child('role').val()"
    );
  });

  it('as expressões alteradas têm parênteses balanceados', () => {
    expect(parentesesBalanceados(perfil.role['.validate'])).toBe(true);
    expect(parentesesBalanceados(perfil['.write'])).toBe(true);
  });
});
