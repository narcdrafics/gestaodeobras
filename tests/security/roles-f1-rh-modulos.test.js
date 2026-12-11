// F1 — RH auto-concede módulos a si mesmo (auditoria de roles 11/12, A3 de 09/12).
// Vetores fechados aqui (database.rules.json):
//  1. Update próprio do perfil com modulosPermitidos/obrasPermitidas/acessoObras.
//  2. Delete só dos 3 campos (delete ignora .validate; a trava é no .write).
//  3. Criação do perfil já com módulos forjados (a âncora é o convite ou o
//     passaporte — auth_core.js copia os módulos de lá na criação).
//  4. Espelho users/<email>: o dono forjava os módulos lá e a criação do
//     perfil os copiava (globalData em auth_core.js).
// Fluxos legítimos preservados:
//  - admin define módulos do RH via cargos.js (Admin SDK, fora das rules);
//  - criação do perfil com módulos iguais aos do convite/passaporte;
//  - acessoObras 'todas' quando nenhuma âncora diz 'especificas' (default);
//  - toque de lastLogin e troca de nome no update próprio (não tocam os campos).
// Fora do escopo (deliberado): a leitura de profiles/.../modulosPermitidos
// nas 17 regras de módulo continua — agora ela só reflete valores que o
// servidor/super_admin gravou; removê-la atrasaria a propagação de módulos
// até o refresh do token (até 1h), sem ganho, pois a escrita está travada.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const perfil = rules.profiles.$uid;
const users = rules.users.$email;
const EMAIL_KEY = "auth.token.email.toLowerCase().replace('.', ',')";
const SUPER = "root.child('profiles/' + auth.uid + '/role').val() === 'super_admin'";

function parentesesBalanceados(expr) {
  let saldo = 0;
  for (const ch of expr) {
    if (ch === '(') saldo++;
    if (ch === ')') saldo--;
    if (saldo < 0) return false;
  }
  return saldo === 0;
}

describe('F1 — RH não auto-concede módulos', () => {
  it('update próprio trava modulosPermitidos (mudar e apagar)', () => {
    expect(perfil['.write']).toContain(
      "newData.child('modulosPermitidos').val() === data.child('modulosPermitidos').val()"
    );
    // Igualdade estrita, não o padrão (!exists() || ...) — esse permitiria apagar.
    expect(perfil['.write']).not.toContain("!newData.child('modulosPermitidos').exists()");
  });

  it('update próprio trava obrasPermitidas', () => {
    expect(perfil['.write']).toContain(
      "newData.child('obrasPermitidas').val() === data.child('obrasPermitidas').val()"
    );
    expect(perfil['.write']).not.toContain("!newData.child('obrasPermitidas').exists()");
  });

  it('update próprio trava acessoObras', () => {
    expect(perfil['.write']).toContain(
      "newData.child('acessoObras').val() === data.child('acessoObras').val()"
    );
    expect(perfil['.write']).not.toContain("!newData.child('acessoObras').exists()");
  });

  it('modulosPermitidos na criação só entra com o valor do convite ou do passaporte', () => {
    const v = perfil.modulosPermitidos['.validate'];
    expect(v).toContain(SUPER);
    expect(v).toContain('data.exists() ? newData.val() === data.val()');
    expect(v).toContain(
      `newData.val() === root.child('invites/' + ${EMAIL_KEY} + '/modulosPermitidos').val()`
    );
    expect(v).toContain(
      `newData.val() === root.child('users/' + ${EMAIL_KEY} + '/modulosPermitidos').val()`
    );
  });

  it('obrasPermitidas na criação só entra com o valor do convite ou do passaporte', () => {
    const v = perfil.obrasPermitidas['.validate'];
    expect(v).toContain(SUPER);
    expect(v).toContain('data.exists() ? newData.val() === data.val()');
    expect(v).toContain(
      `newData.val() === root.child('invites/' + ${EMAIL_KEY} + '/obrasPermitidas').val()`
    );
    expect(v).toContain(
      `newData.val() === root.child('users/' + ${EMAIL_KEY} + '/obrasPermitidas').val()`
    );
  });

  it("acessoObras na criação aceita 'todas' só quando nenhuma âncora é 'especificas'", () => {
    const v = perfil.acessoObras['.validate'];
    expect(v).toContain(SUPER);
    expect(v).toContain('data.exists() ? newData.val() === data.val()');
    expect(v).toContain(
      `newData.val() === root.child('invites/' + ${EMAIL_KEY} + '/acessoObras').val()`
    );
    expect(v).toContain(
      `newData.val() === root.child('users/' + ${EMAIL_KEY} + '/acessoObras').val()`
    );
    expect(v).toContain(
      `(newData.val() === 'todas' && root.child('invites/' + ${EMAIL_KEY} + '/acessoObras').val() !== 'especificas' && root.child('users/' + ${EMAIL_KEY} + '/acessoObras').val() !== 'especificas')`
    );
  });

  it('a criação do perfil não tem passe livre para os 3 campos (só o .validate ancora)', () => {
    const criacao = perfil['.write'].split('!data.exists()')[1];
    expect(criacao).not.toContain('modulosPermitidos');
    expect(criacao).not.toContain('obrasPermitidas');
    expect(criacao).not.toContain('acessoObras');
  });

  it('espelho users/<email> trava os 3 campos no update do dono', () => {
    for (const campo of ['modulosPermitidos', 'obrasPermitidas', 'acessoObras']) {
      expect(users['.write']).toContain(
        `newData.child('${campo}').val() === data.child('${campo}').val()`
      );
      expect(users['.write']).not.toContain(`!newData.child('${campo}').exists()`);
    }
  });

  it('admin continua definindo módulos pelo servidor (cargos.js, Admin SDK)', () => {
    const src = fs.readFileSync(path.join(root, 'functions', 'cargos.js'), 'utf8');
    expect(src).toContain('perfilUpdates.modulosPermitidos = modulos');
    expect(src).toContain('normalizarModulosRh(dados.modulosPermitidos, cargo)');
  });

  it('claims só copiam módulos de RH, e só do perfil travado', () => {
    const src = fs.readFileSync(path.join(root, 'functions', 'index.js'), 'utf8');
    expect(src).toContain("if (role === 'rh')");
    expect(src).toContain('claimsUpdate.modulosPermitidos');
  });

  it('as expressões alteradas têm parênteses balanceados', () => {
    expect(parentesesBalanceados(perfil['.write'])).toBe(true);
    expect(parentesesBalanceados(perfil.modulosPermitidos['.validate'])).toBe(true);
    expect(parentesesBalanceados(perfil.obrasPermitidas['.validate'])).toBe(true);
    expect(parentesesBalanceados(perfil.acessoObras['.validate'])).toBe(true);
    expect(parentesesBalanceados(users['.write'])).toBe(true);
  });
});
