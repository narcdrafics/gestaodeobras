/*!
 * ObraReal — consentimento de cookies (LGPD / Google Consent Mode v2).
 *
 * Carregado antes do GTM para que o estado padrão (denied) exista antes de
 * qualquer tag do Google ser avaliada. A escolha do usuário fica em cookie
 * no domínio .obrareal.com (vale na landing e nos subdomínios de tenant),
 * com espelho em localStorage na chave "obrareal-cookie-consent" para
 * migração suave de quem já tinha escolhido antes do cookie compartilhado.
 *
 * UMD simples: no navegador expõe window.ObraCookieConsent e inicializa;
 * em testes/CommonJS exporta a API sem tocar no DOM automaticamente.
 */
(function (root, factory) {
  var api = factory(root);

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
    return;
  }

  root.ObraCookieConsent = api;
  if (root.document) {
    // O default precisa ser enviado imediatamente, antes do GTM.
    api.initConsent();
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', function () {
        api.initUI();
      });
    } else {
      api.initUI();
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var STORAGE_KEY = 'obrareal-cookie-consent';
  var COOKIE_NAME = STORAGE_KEY;
  var COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
  var BANNER_ID = 'obrareal-cookie-banner';
  var STYLE_ID = 'obrareal-cookie-consent-styles';
  var VERSION = 1;

  var CONSENT_DEFAULT = {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    security_storage: 'granted',
    wait_for_update: 500
  };

  var CONSENT_GRANTED = {
    analytics_storage: 'granted',
    ad_storage: 'granted',
    ad_user_data: 'granted',
    ad_personalization: 'granted',
    security_storage: 'granted'
  };

  var CONSENT_DENIED = {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    security_storage: 'granted'
  };

  var COOKIE_CSS = [
    '.obrareal-cookie-banner{position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483646;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;max-width:980px;margin:0 auto;padding:18px 20px;background:#14171C;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.35);font-family:var(--font-main,"Inter",system-ui,sans-serif);font-size:13px;line-height:1.55}',
    '.obrareal-cookie-banner[hidden]{display:none!important}',
    '.obrareal-cookie-banner__copy{flex:1 1 460px;min-width:0}',
    '.obrareal-cookie-banner__title{display:block;margin:0 0 4px;color:#fff;font-size:14px;font-weight:700}',
    '.obrareal-cookie-banner p{margin:0;color:rgba(255,255,255,.78)}',
    '.obrareal-cookie-banner__current{margin-top:6px!important;font-size:12px!important;color:rgba(255,255,255,.58)!important}',
    '.obrareal-cookie-banner__current[hidden]{display:none!important}',
    '.obrareal-cookie-banner a{color:#FFB27A;text-decoration:underline}',
    '.obrareal-cookie-banner__actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
    '.obrareal-cookie-banner button{font:inherit;cursor:pointer;border-radius:8px;padding:10px 16px;font-weight:600;transition:background-color .15s ease,border-color .15s ease,opacity .15s ease}',
    '.obrareal-cookie-banner__accept{background:var(--accent,#F26B1D);border:1px solid var(--accent,#F26B1D);color:#fff}',
    '.obrareal-cookie-banner__accept:hover{opacity:.9}',
    '.obrareal-cookie-banner__reject{background:transparent;border:1px solid rgba(255,255,255,.35);color:#fff}',
    '.obrareal-cookie-banner__reject:hover{background:rgba(255,255,255,.08)}',
    '.obrareal-cookie-prefs{font:inherit;cursor:pointer;background:none;border:0;padding:6px 8px;color:inherit;text-decoration:underline;font-size:12px;line-height:1.4;opacity:.85}',
    '.obrareal-cookie-prefs:hover{opacity:1}',
    '.obrareal-cookie-prefs--footer{display:inline-block;vertical-align:middle}',
    '.obrareal-cookie-prefs--fixed{position:fixed;left:16px;bottom:16px;z-index:2147483645;padding:8px 12px;background:#14171C;color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:8px;text-decoration:none;box-shadow:0 6px 18px rgba(0,0,0,.2);opacity:1}',
    '.obrareal-cookie-prefs-footer{height:0;overflow:visible}',
    '@media(max-width:640px){.obrareal-cookie-banner{left:12px;right:12px;bottom:12px;padding:16px}.obrareal-cookie-banner__actions{width:100%}.obrareal-cookie-banner__actions button{flex:1 1 auto}.obrareal-cookie-prefs--fixed{left:12px;bottom:12px}}'
  ].join('\n');

  function getDocument() {
    return root && root.document ? root.document : null;
  }

  function getStorage() {
    try {
      return root && root.localStorage ? root.localStorage : null;
    } catch (error) {
      return null;
    }
  }

  function getDataLayer() {
    if (!root.dataLayer) root.dataLayer = [];
    return root.dataLayer;
  }

  function pushGtag() {
    // O GTM aceita o mesmo objeto "arguments" usado pelo snippet oficial.
    getDataLayer().push(arguments);
  }

  function clone(value) {
    var result = {};
    for (var key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) result[key] = value[key];
    }
    return result;
  }

  function hasDefaultConsent() {
    var layer = getDataLayer();
    for (var i = 0; i < layer.length; i += 1) {
      var entry = layer[i];
      if (entry && entry[0] === 'consent' && entry[1] === 'default') return true;
    }
    return false;
  }

  function applyDefaultConsent() {
    if (!hasDefaultConsent()) {
      pushGtag('consent', 'default', clone(CONSENT_DEFAULT));
    }
  }

  function updateConsent(choice) {
    var payload = choice === 'accepted' ? CONSENT_GRANTED : CONSENT_DENIED;
    pushGtag('consent', 'update', clone(payload));
    return clone(payload);
  }

  function parseChoiceRecord(raw) {
    if (!raw) return null;

    if (raw === 'accepted' || raw === 'denied') {
      return { version: VERSION, choice: raw, updatedAt: null };
    }

    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;

      var choice = parsed.choice || parsed.consent;
      if (choice !== 'accepted' && choice !== 'denied') {
        if (parsed.analytics_storage === 'granted' || parsed.analytics === true) choice = 'accepted';
        else if (parsed.analytics_storage === 'denied' || parsed.analytics === false) choice = 'denied';
      }

      if (choice !== 'accepted' && choice !== 'denied') return null;
      return {
        version: parsed.version || VERSION,
        choice: choice,
        updatedAt: parsed.updatedAt || parsed.updated_at || null
      };
    } catch (error) {
      return null;
    }
  }

  function buildChoiceRecord(choice, updatedAt) {
    var accepted = choice === 'accepted';
    return {
      version: VERSION,
      choice: choice,
      analytics: accepted,
      analytics_storage: accepted ? 'granted' : 'denied',
      ad_storage: accepted ? 'granted' : 'denied',
      ad_user_data: accepted ? 'granted' : 'denied',
      ad_personalization: accepted ? 'granted' : 'denied',
      updatedAt: updatedAt || new Date().toISOString()
    };
  }

  function cookieDomainForHostname(hostname) {
    var host = String(hostname || '').toLowerCase();
    return (host === 'obrareal.com' || host.slice(-13) === '.obrareal.com')
      ? '.obrareal.com'
      : null;
  }

  function writeConsentCookie(record) {
    var doc = getDocument();
    if (!doc || !record) return false;
    try {
      var parts = [
        COOKIE_NAME + '=' + encodeURIComponent(JSON.stringify(record)),
        'Path=/',
        'Max-Age=' + COOKIE_MAX_AGE_SECONDS,
        'SameSite=Lax'
      ];
      var location = root && root.location ? root.location : null;
      var domain = cookieDomainForHostname(location && location.hostname);
      if (domain) parts.push('Domain=' + domain);
      if (location && location.protocol === 'https:') parts.push('Secure');
      doc.cookie = parts.join('; ');
      return true;
    } catch (error) {
      return false;
    }
  }

  function readCookieChoiceRecord() {
    var doc = getDocument();
    if (!doc || !doc.cookie) return null;
    var prefix = COOKIE_NAME + '=';
    var cookies = String(doc.cookie).split(';');
    for (var i = 0; i < cookies.length; i += 1) {
      var cookie = cookies[i].trim();
      if (cookie.indexOf(prefix) !== 0) continue;
      var raw = cookie.slice(prefix.length);
      try { raw = decodeURIComponent(raw); } catch (error) { /* usa o valor cru */ }
      return parseChoiceRecord(raw);
    }
    return null;
  }

  function syncLocalChoice(record) {
    var storage = getStorage();
    if (!storage || !record) return;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(
        buildChoiceRecord(record.choice, record.updatedAt)
      ));
    } catch (error) {
      // Modo privado/quota: o cookie compartilhado continua valendo.
    }
  }

  function readLocalChoiceRecord() {
    var storage = getStorage();
    if (!storage) return null;
    try {
      return parseChoiceRecord(storage.getItem(STORAGE_KEY));
    } catch (error) {
      return null;
    }
  }

  function readChoiceRecord() {
    // O cookie .obrareal.com é a fonte compartilhada entre origens. Se ele
    // ainda não existe, migra a escolha antiga do localStorage desta origem
    // sem mostrar o banner de novo.
    var cookieRecord = readCookieChoiceRecord();
    if (cookieRecord) {
      syncLocalChoice(cookieRecord);
      return cookieRecord;
    }
    var localRecord = readLocalChoiceRecord();
    if (localRecord) {
      writeConsentCookie(buildChoiceRecord(localRecord.choice, localRecord.updatedAt));
    }
    return localRecord;
  }

  function getStoredChoice() {
    var record = readChoiceRecord();
    return record ? record.choice : null;
  }

  function saveChoice(choice) {
    if (choice !== 'accepted' && choice !== 'denied') return null;

    var record = buildChoiceRecord(choice);
    syncLocalChoice(record);
    writeConsentCookie(record);
    return record;
  }

  function injectStyles(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = COOKIE_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function setCurrentPreference(choice) {
    var doc = getDocument();
    if (!doc) return;
    var node = doc.querySelector('[data-cookie-current]');
    if (!node) return;

    if (choice === 'accepted' || choice === 'denied') {
      node.hidden = false;
      node.textContent = choice === 'accepted'
        ? 'Preferência atual: cookies de análise e marketing aceitos.'
        : 'Preferência atual: somente cookies essenciais.';
    } else {
      node.hidden = true;
      node.textContent = '';
    }
  }

  function ensureBanner(doc) {
    var existing = doc.getElementById(BANNER_ID);
    if (existing) return existing;

    var banner = doc.createElement('div');
    banner.id = BANNER_ID;
    banner.className = 'obrareal-cookie-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-modal', 'false');
    banner.setAttribute('aria-label', 'Consentimento de cookies');
    banner.setAttribute('aria-live', 'polite');
    banner.hidden = true;
    banner.innerHTML = [
      '<div class="obrareal-cookie-banner__copy">',
      '  <strong class="obrareal-cookie-banner__title">Cookies e privacidade</strong>',
      '  <p>Usamos cookies de análise e marketing para entender como o site é usado e melhorar campanhas. Você pode aceitar todos ou recusar os não essenciais. Os cookies de segurança continuam ativos. <a href="/legal">Saiba mais</a>.</p>',
      '  <p class="obrareal-cookie-banner__current" data-cookie-current hidden></p>',
      '</div>',
      '<div class="obrareal-cookie-banner__actions">',
      '  <button type="button" class="obrareal-cookie-banner__accept" data-cookie-accept>Aceitar todos</button>',
      '  <button type="button" class="obrareal-cookie-banner__reject" data-cookie-reject>Recusar</button>',
      '</div>'
    ].join('\n');

    var accept = banner.querySelector('[data-cookie-accept]');
    var reject = banner.querySelector('[data-cookie-reject]');

    if (accept) {
      accept.addEventListener('click', function (event) {
        if (event) event.preventDefault();
        acceptAll();
      });
    }
    if (reject) {
      reject.addEventListener('click', function (event) {
        if (event) event.preventDefault();
        rejectAll();
      });
    }
    banner.addEventListener('keydown', function (event) {
      if (event && event.key === 'Escape') closePreferences();
    });

    doc.body.appendChild(banner);
    return banner;
  }

  function showBanner() {
    var doc = getDocument();
    if (!doc || !doc.body) return null;
    injectStyles(doc);
    var banner = ensureBanner(doc);
    var record = readChoiceRecord();
    setCurrentPreference(record ? record.choice : null);
    banner.hidden = false;
    banner.setAttribute('aria-hidden', 'false');
    return banner;
  }

  function hideBanner() {
    var doc = getDocument();
    if (!doc) return;
    var banner = doc.getElementById(BANNER_ID);
    if (banner) {
      banner.hidden = true;
      banner.setAttribute('aria-hidden', 'true');
    }
  }

  function closePreferences() {
    hideBanner();
  }

  function openPreferences() {
    applyDefaultConsent();
    var banner = showBanner();
    if (banner) {
      var accept = banner.querySelector('[data-cookie-accept]');
      if (accept && typeof accept.focus === 'function') accept.focus();
    }
    return banner;
  }

  function createFallbackPreferencesLink(doc) {
    if (!doc || !doc.body || doc.getElementById('obrareal-cookie-preferences')) return;

    var button = doc.createElement('button');
    button.type = 'button';
    button.id = 'obrareal-cookie-preferences';
    button.className = 'obrareal-cookie-prefs';
    button.setAttribute('data-cookie-preferences', '');
    button.setAttribute('data-cookie-bound', '1');
    button.textContent = 'Preferências de cookies';
    button.addEventListener('click', function (event) {
      if (event) event.preventDefault();
      openPreferences();
    });

    var footer = doc.querySelector('footer');
    if (footer) {
      button.className += ' obrareal-cookie-prefs--footer';
      footer.appendChild(button);
    } else {
      button.className += ' obrareal-cookie-prefs--fixed';
      doc.body.appendChild(button);
    }
  }

  function bindPreferencesLinks(doc) {
    if (!doc) return;

    var links = doc.querySelectorAll('[data-cookie-preferences]');
    for (var i = 0; i < links.length; i += 1) {
      var link = links[i];
      if (link.getAttribute('data-cookie-bound') === '1') continue;
      link.setAttribute('data-cookie-bound', '1');
      link.addEventListener('click', function (event) {
        if (event) event.preventDefault();
        openPreferences();
      });
    }

    if (!doc.querySelector('[data-cookie-preferences]')) {
      createFallbackPreferencesLink(doc);
    }
  }

  function initUI() {
    var doc = getDocument();
    if (!doc || !doc.body) return;

    injectStyles(doc);
    bindPreferencesLinks(doc);
    ensureBanner(doc);

    if (readChoiceRecord()) hideBanner();
    else showBanner();
  }

  function initConsent() {
    applyDefaultConsent();
    var record = readChoiceRecord();
    if (record) updateConsent(record.choice);
    return record ? record.choice : null;
  }

  function setChoice(choice) {
    if (choice !== 'accepted' && choice !== 'denied') return null;

    var record = saveChoice(choice);
    updateConsent(choice);
    setCurrentPreference(choice);
    hideBanner();
    return record;
  }

  function acceptAll() {
    return setChoice('accepted');
  }

  function rejectAll() {
    return setChoice('denied');
  }

  function init() {
    initConsent();
    initUI();
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    COOKIE_NAME: COOKIE_NAME,
    COOKIE_MAX_AGE_SECONDS: COOKIE_MAX_AGE_SECONDS,
    cookieDomainForHostname: cookieDomainForHostname,
    CONSENT_DEFAULT: CONSENT_DEFAULT,
    CONSENT_GRANTED: CONSENT_GRANTED,
    CONSENT_DENIED: CONSENT_DENIED,
    initConsent: initConsent,
    initUI: initUI,
    init: init,
    getStoredChoice: getStoredChoice,
    saveChoice: saveChoice,
    applyDefaultConsent: applyDefaultConsent,
    updateConsent: updateConsent,
    acceptAll: acceptAll,
    rejectAll: rejectAll,
    openPreferences: openPreferences,
    closePreferences: closePreferences,
    showBanner: showBanner,
    hideBanner: hideBanner
  };
});
