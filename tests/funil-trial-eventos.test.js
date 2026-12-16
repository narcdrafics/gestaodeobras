// tests/funil-trial-eventos.test.js
// Funil do trial: disparo único por tenant, consentimento de cookies,
// tenant antigo sem evento retroativo e parâmetros do evento.
import { describe, it, expect, beforeEach } from 'vitest';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?funil-trial';

const DIA = 24 * 60 * 60 * 1000;
const AGORA = Date.UTC(2026, 11, 15, 12, 0, 0);
// Trial começou 5 dias atrás -> expira em 25 dias.
const TRIAL_EXPIRACAO = AGORA + 25 * DIA;

function contexto(extra = {}) {
  return {
    jaExistia: false,
    tenantId: 'tenant-teste',
    planoPretendido: 'pro',
    trialExpiracao: TRIAL_EXPIRACAO,
    agora: AGORA,
    ...extra
  };
}

function eventos() {
  return (window.dataLayer || []).filter((e) => e && typeof e.event === 'string');
}

beforeEach(() => {
  window.dataLayer = [];
  window.localStorage.clear();
  window.ObraCookieConsent = { getStoredChoice: () => 'accepted' };
});

describe('obrTrackFunil', () => {
  it('dispara o degrau com plano_pretendido e dias_desde_cadastro', () => {
    const disparou = window.obrTrackFunil('first_worker_registered', contexto());
    expect(disparou).toBe(true);
    expect(eventos()).toEqual([
      { event: 'first_worker_registered', plano_pretendido: 'pro', dias_desde_cadastro: 5 }
    ]);
  });

  it('dispara uma única vez por tenant+evento', () => {
    expect(window.obrTrackFunil('first_presence_registered', contexto())).toBe(true);
    expect(window.obrTrackFunil('first_presence_registered', contexto())).toBe(false);
    expect(eventos()).toHaveLength(1);
    // Outro tenant ainda dispara o mesmo degrau.
    expect(window.obrTrackFunil('first_presence_registered', contexto({ tenantId: 'outro' }))).toBe(true);
    expect(eventos()).toHaveLength(2);
  });

  it('sem consentimento aceito não dispara (recusado ou sem resposta)', () => {
    window.ObraCookieConsent = { getStoredChoice: () => 'denied' };
    expect(window.obrTrackFunil('first_financial_entry', contexto())).toBe(false);
    window.ObraCookieConsent = { getStoredChoice: () => null };
    expect(window.obrTrackFunil('first_financial_entry', contexto())).toBe(false);
    delete window.ObraCookieConsent;
    expect(window.obrTrackFunil('first_financial_entry', contexto())).toBe(false);
    expect(eventos()).toHaveLength(0);
  });

  it('aceite depois do primeiro salvamento não gera first falso (jaExistia)', () => {
    window.ObraCookieConsent = { getStoredChoice: () => 'denied' };
    expect(window.obrTrackFunil('first_worker_registered', contexto())).toBe(false);
    // Usuário aceita o banner e cadastra o segundo trabalhador:
    window.ObraCookieConsent = { getStoredChoice: () => 'accepted' };
    expect(window.obrTrackFunil('first_worker_registered', contexto({ jaExistia: true }))).toBe(false);
    expect(eventos()).toHaveLength(0);
  });

  it('tenant antigo (coleção já tinha registros) não gera evento retroativo', () => {
    expect(window.obrTrackFunil('whatsapp_bot_linked', contexto({ jaExistia: true }))).toBe(false);
    expect(eventos()).toHaveLength(0);
    // E fica marcado: nem um jaExistia=false posterior dispara.
    expect(window.obrTrackFunil('whatsapp_bot_linked', contexto())).toBe(false);
    expect(eventos()).toHaveLength(0);
  });

  it('sem trialExpiracao omite dias_desde_cadastro; sem plano omite plano', () => {
    window.obrTrackFunil('first_financial_entry', contexto({
      planoPretendido: null,
      trialExpiracao: null
    }));
    expect(eventos()).toEqual([{ event: 'first_financial_entry' }]);
  });

  it('evento fora da lista do funil é ignorado', () => {
    expect(window.obrTrackFunil('sign_up', contexto())).toBe(false);
    expect(window.obrTrackFunil('qualquer_coisa', contexto())).toBe(false);
    expect(eventos()).toHaveLength(0);
  });
});
