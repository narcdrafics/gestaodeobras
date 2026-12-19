// Consentimento de cookies (LGPD / Consent Mode v2) — Obra Real.
// Testa a lógica pura do módulo e a presença do carregamento em todas as páginas públicas.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const consent = require('../public/js/cookie-consent.js');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const paginas = [
  'public/index.html',
  'public/login.html',
  'public/admin-login.html',
  'public/legal.html',
  'public/obrigado.html',
  'public/app.html'
];

function consentEvents() {
  return (window.dataLayer || []).filter((entry) => entry && entry[0] === 'consent');
}

function ultimaAtualizacao() {
  return consentEvents().filter((entry) => entry[1] === 'update').pop();
}

describe('consentimento de cookies — Consent Mode', () => {
  beforeEach(() => {
    window.dataLayer = [];
    localStorage.clear();
    document.cookie = `${consent.COOKIE_NAME}=; Max-Age=0; Path=/`;
    document.body.innerHTML = '';
    const style = document.getElementById('obrareal-cookie-consent-styles');
    if (style) style.remove();
  });

  it('envia consent default negado, mas mantém security_storage concedido', () => {
    consent.initConsent();

    const eventos = consentEvents();
    expect(eventos).toHaveLength(1);
    expect(eventos[0][1]).toBe('default');
    expect(eventos[0][2]).toMatchObject({
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      security_storage: 'granted'
    });
  });

  it('não duplica o default quando a inicialização é repetida', () => {
    consent.initConsent();
    consent.initConsent();

    expect(consentEvents().filter((entry) => entry[1] === 'default')).toHaveLength(1);
  });

  it('aplica update granted quando a escolha salva é accepted', () => {
    localStorage.setItem(consent.STORAGE_KEY, JSON.stringify({ choice: 'accepted' }));

    expect(consent.initConsent()).toBe('accepted');

    const update = ultimaAtualizacao();
    expect(update).toBeTruthy();
    expect(update[2]).toMatchObject({
      analytics_storage: 'granted',
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted'
    });
  });

  it('mantém denied quando a escolha salva é denied', () => {
    localStorage.setItem(consent.STORAGE_KEY, JSON.stringify({ choice: 'denied' }));

    expect(consent.initConsent()).toBe('denied');

    const update = ultimaAtualizacao();
    expect(update[2]).toMatchObject({
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
  });

  it('grava accepted no localStorage e libera as quatro finalidades', () => {
    consent.acceptAll();

    expect(consent.getStoredChoice()).toBe('accepted');
    const salvo = JSON.parse(localStorage.getItem(consent.STORAGE_KEY));
    expect(salvo.choice).toBe('accepted');
    expect(salvo.analytics_storage).toBe('granted');
    expect(salvo.ad_storage).toBe('granted');
    expect(ultimaAtualizacao()[2].analytics_storage).toBe('granted');
  });

  it('grava denied no localStorage e mantém todas as finalidades negadas', () => {
    consent.rejectAll();

    expect(consent.getStoredChoice()).toBe('denied');
    const salvo = JSON.parse(localStorage.getItem(consent.STORAGE_KEY));
    expect(salvo.choice).toBe('denied');
    expect(salvo.analytics_storage).toBe('denied');
    expect(ultimaAtualizacao()[2]).toMatchObject({
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
  });

  it('renderiza o banner em pt-BR com aceitar, recusar e link para /legal', () => {
    document.body.innerHTML = '<footer></footer>';

    consent.initUI();

    const banner = document.getElementById('obrareal-cookie-banner');
    expect(banner).not.toBeNull();
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('Cookies e privacidade');
    expect(banner.textContent).toContain('análise e marketing');
    expect(banner.textContent).toContain('Aceitar todos');
    expect(banner.textContent).toContain('Recusar');
    expect(banner.querySelector('a[href="/legal"]')).not.toBeNull();

    const prefs = document.querySelector('footer [data-cookie-preferences]');
    expect(prefs).not.toBeNull();
    expect(prefs.textContent).toContain('Preferências de cookies');
  });

  it('não exibe o banner quando já existe escolha salva', () => {
    localStorage.setItem(consent.STORAGE_KEY, JSON.stringify({ choice: 'denied' }));
    document.body.innerHTML = '<footer></footer>';

    consent.initUI();

    expect(document.getElementById('obrareal-cookie-banner').hidden).toBe(true);
  });

  it('reabre o banner pelo botão de preferências do rodapé', () => {
    document.body.innerHTML = '<footer></footer>';
    consent.initUI();

    const banner = document.getElementById('obrareal-cookie-banner');
    banner.querySelector('[data-cookie-accept]').click();
    expect(banner.hidden).toBe(true);
    expect(consent.getStoredChoice()).toBe('accepted');

    document.querySelector('[data-cookie-preferences]').click();
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('Preferência atual');
  });

  it('carrega antes do GTM em todas as páginas públicas preservando o ID e o evento gtm.js', () => {
    for (const rel of paginas) {
      const html = read(rel);
      const consentIndex = html.indexOf('js/cookie-consent.js');
      const gtmIndex = html.indexOf('GTM-PRDC97BH');

      expect(consentIndex, rel).toBeGreaterThan(-1);
      expect(gtmIndex, rel).toBeGreaterThan(-1);
      expect(consentIndex, rel).toBeLessThan(gtmIndex);
      expect(html, rel).toContain("w[l].push({'gtm.start':");
      expect(html, rel).toContain("})(window,document,'script','dataLayer','GTM-PRDC97BH');");
      expect(html, rel).toContain('data-cookie-preferences');
    }
  });
});
