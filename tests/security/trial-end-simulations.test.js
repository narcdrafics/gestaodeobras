// Simulações determinísticas do fim do trial com relógio fixo: janela de aviso
// (14 a 1 dias), expiração, encerramento e transições aplicadas pelo job diário.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  calcularBillingState,
  atualizarBillingStatesJob,
  MS_DIA,
  TRIAL_READONLY_DAYS
} from '../../functions/billing.js';

const AGORA = Date.parse('2026-06-01T12:00:00.000Z');
const dias = (n) => n * MS_DIA;
const raiz = path.resolve(import.meta.dirname, '../..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8');

const appCore = ler('public/js/app_core.js');
const dataCore = ler('public/js/data_core.js');

function trial(diasAteExpiracao) {
  return {
    plano: 'free_trial',
    trialExpiracao: AGORA + dias(diasAteExpiracao),
    billingState: 'ativo'
  };
}

function makeFakeDb(tenants) {
  const state = { tenants: JSON.parse(JSON.stringify(tenants)) };
  const written = [];

  return {
    written,
    ref(caminho = '') {
      return {
        async once() {
          return { val: () => (caminho === 'tenants' ? state.tenants : null) };
        },
        async update(updates) {
          written.push(updates);
          for (const [key, value] of Object.entries(updates)) {
            const partes = key.split('/').filter(Boolean);
            let alvo = state;
            for (const parte of partes.slice(0, -1)) alvo = alvo[parte];
            alvo[partes[partes.length - 1]] = value;
          }
        }
      };
    }
  };
}

describe('simulação — janela de aviso do trial (14 a 1 dias)', () => {
  it.each([14, 13, 7, 3, 2, 1])(
    'com %i dia(s) restante(s) o tenant segue ativo e informa o contador',
    (restante) => {
      const r = calcularBillingState(trial(restante), AGORA);
      expect(r.billingState).toBe('ativo');
      expect(r.motivo).toBe('trial_vigente');
      expect(r.diasRestantes).toBe(restante);
    }
  );

  it('a UI exibe o banner apenas entre 14 e 1 dias restantes', () => {
    expect(appCore).toContain('data.daysLeftTrial <= 14');
    expect(appCore).toContain('data.daysLeftTrial > 0');
    expect(appCore).toContain("daysLeft <= 1 ? 'últimas 24 horas'");
    expect(appCore).toContain('`${daysLeft} dias restantes`');
  });

  it('o contador da UI é derivado de trialExpiracao menos o relógio do navegador', () => {
    expect(dataCore).toContain('data.plano === \'free_trial\' && data.trialExpiracao');
    expect(dataCore).toContain('Math.ceil(msLeft / (1000 * 60 * 60 * 24))');
  });

  it('com 15 dias o trial está ativo, mas fora da janela do aviso', () => {
    const r = calcularBillingState(trial(15), AGORA);
    expect(r.billingState).toBe('ativo');
    expect(r.diasRestantes).toBe(15);
  });
});

describe('simulação — trial expirado (somente leitura)', () => {
  it.each([
    [0, TRIAL_READONLY_DAYS],
    [-1, TRIAL_READONLY_DAYS - 1],
    [-3, TRIAL_READONLY_DAYS - 3],
    [-6, 1],
    [-TRIAL_READONLY_DAYS, 0]
  ])('expirado há %i dia(s) fica em somente_leitura com %i dia(s) de tolerância', (offset, restante) => {
    const r = calcularBillingState(trial(offset), AGORA);
    expect(r.billingState).toBe('somente_leitura');
    expect(r.motivo).toBe('trial_expirado');
    expect(r.diasRestantes).toBe(restante);
  });

  it('a UI avisa que edições e lançamentos estão bloqueados', () => {
    expect(dataCore).toContain('Modo Somente Leitura');
  });
});

describe('simulação — trial encerrado (bloqueado)', () => {
  it('um milissegundo após a tolerância de 7 dias o tenant bloqueia', () => {
    const r = calcularBillingState({
      plano: 'free_trial',
      trialExpiracao: AGORA - dias(TRIAL_READONLY_DAYS) - 1
    }, AGORA);
    expect(r).toMatchObject({ billingState: 'bloqueado', motivo: 'trial_encerrado' });
  });

  it('bloqueio forçado prevalece sobre um trial ainda vigente', () => {
    const r = calcularBillingState({
      ...trial(10),
      status: 'bloqueado_pagamento',
      motivoBloqueio: 'chargeback'
    }, AGORA);
    expect(r).toMatchObject({ billingState: 'bloqueado', motivo: 'chargeback' });
  });

  it('a UI mostra a tela de período de testes encerrado', () => {
    expect(dataCore).toContain('Período de Testes Encerrado');
  });
});

describe('simulação — job diário de cobrança', () => {
  it('aplica apenas as transições de fim de trial e preserva os demais tenants', async () => {
    const db = makeFakeDb({
      aviso14: trial(14),
      ultimoDia: trial(1),
      expirado: trial(-2),
      encerrado: { ...trial(-(TRIAL_READONLY_DAYS + 1)), billingState: 'somente_leitura' },
      MASTER_SYSTEM: { ...trial(-999), billingState: 'ativo' }
    });

    const resultado = await atualizarBillingStatesJob(db, AGORA);

    expect(resultado.total).toBe(5);
    expect(resultado.alterados).toBe(2);
    expect(db.written).toHaveLength(1);

    const updates = db.written[0];
    expect(updates['tenants/expirado/billingState']).toBe('somente_leitura');
    expect(updates['tenants/expirado/billingStateMotivo']).toBe('trial_expirado');
    expect(updates['tenants/expirado/billingStateAtualizadoEm']).toBe(AGORA);
    expect(updates['tenants/encerrado/billingState']).toBe('bloqueado');
    expect(updates['tenants/encerrado/billingStateMotivo']).toBe('trial_encerrado');
    expect(updates['tenants/encerrado/billingStateAtualizadoEm']).toBe(AGORA);

    for (const id of ['aviso14', 'ultimoDia', 'MASTER_SYSTEM']) {
      expect(updates[`tenants/${id}/billingState`]).toBeUndefined();
    }

    const snapshot = await db.ref('tenants').once('value');
    expect(snapshot.val().expirado.billingState).toBe('somente_leitura');
    expect(snapshot.val().encerrado.billingState).toBe('bloqueado');
  });

  it('a segunda execução não regrava estados já atualizados', async () => {
    const db = makeFakeDb({ expirado: trial(-2) });

    const primeira = await atualizarBillingStatesJob(db, AGORA);
    const segunda = await atualizarBillingStatesJob(db, AGORA);

    expect(primeira.alterados).toBe(1);
    expect(segunda.alterados).toBe(0);
    expect(db.written).toHaveLength(1);
  });

  it('o job não grava contadores nem campos protegidos do tenant', async () => {
    const db = makeFakeDb({ expirado: trial(-2) });
    await atualizarBillingStatesJob(db, AGORA);

    for (const chave of Object.keys(db.written[0])) {
      expect(chave).toMatch(/^tenants\/[^/]+\/(billingState|billingStateMotivo|billingStateAtualizadoEm)$/);
    }
  });
});
