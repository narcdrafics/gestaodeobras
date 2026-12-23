// C4 — bypass de super_admin apontava para o e-mail errado
// (database.rules.json, functions/claims.js, functions/super_admin.js,
// functions/set_super_admin.js, public/js/data_core.js).
//
// Problema: o bypass hardcoded de super_admin usava tonycampelo@gmail.com
// (74 ocorrências na auditoria; 82 no pattern auth.token.email nas rules),
// mas o superadmin real é expresiveuk@gmail.com (0 ocorrências). Tony
// confirmou que controla o e-mail antigo — por isso a correção TROCA o
// bypass para expresiveuk@gmail.com em vez de apenas removê-lo.
//
// Este teste trava a troca: o e-mail antigo não pode voltar como bypass em
// nenhum arquivo vivo, e o caminho de promoção (avaliarSuperAdmin /
// syncCustomClaims) autoriza o e-mail novo e nega o antigo.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { EMAIL_MESTRA, avaliarSuperAdmin } from '../../functions/claims.js';

const root = path.resolve(import.meta.dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const EMAIL_ANTIGO = 'tonycampelo@gmail.com';
const EMAIL_NOVO = 'expresiveuk@gmail.com';

describe('C4 — bypass de super_admin aponta para o superadmin real', () => {
  it('database.rules.json não contém o e-mail antigo e aponta para o novo', () => {
    const rulesText = read('database.rules.json');
    expect(rulesText).not.toContain(EMAIL_ANTIGO);
    expect(rulesText).toContain(`auth.token.email === '${EMAIL_NOVO}'`);
    // Trava a superfície do bypass: qualquer novo ponto de bypass precisa
    // ser deliberado e atualizar este teste.
    // 82 na correção C4 + 3 da F1 (os .validate novos de modulosPermitidos,
    // obrasPermitidas e acessoObras em profiles/$uid usam o escape padrão)
    // + 4 da matriz editável (.validate de permissoesRoles/meta e folhas,
    // mesmo escape padrão: cliente nunca escreve a config direto)
    // + 1 da trava de validação de medição (.validate de
    // medicao/$itemId/aprovacao: só admin muda o campo).
    const ocorrencias = rulesText.match(
      new RegExp(`auth\\.token\\.email === '${EMAIL_NOVO}'`, 'g')
    );
    expect(ocorrencias).toHaveLength(90);
  });

  it('EMAIL_MESTRA é o superadmin real', () => {
    expect(EMAIL_MESTRA).toBe(EMAIL_NOVO);
  });

  it('avaliarSuperAdmin autoriza o e-mail novo e nega o antigo', async () => {
    const novo = await avaliarSuperAdmin({
      uid: 'uidNovo',
      email: EMAIL_NOVO,
      currentClaims: {}
    });
    expect(novo).toEqual({ autorizado: true, motivo: 'email_mestre' });

    const antigo = await avaliarSuperAdmin({
      uid: 'uidAntigo',
      email: EMAIL_ANTIGO,
      currentClaims: {}
    });
    expect(antigo).toEqual({ autorizado: false, motivo: 'nao_autorizado' });
  });

  it('functions e cliente não referenciam mais o e-mail antigo', () => {
    for (const rel of [
      'functions/claims.js',
      'functions/super_admin.js',
      'functions/set_super_admin.js',
      'public/js/data_core.js',
      'docs/security/super-admin.md'
    ]) {
      const src = read(rel);
      expect(src, rel).not.toContain(EMAIL_ANTIGO);
      expect(src, rel).toContain(EMAIL_NOVO);
    }
  });

  it('o bootstrap de super_admin promove o e-mail novo', () => {
    const src = read('functions/set_super_admin.js');
    expect(src).toContain(`const email = '${EMAIL_NOVO}';`);
  });
});
