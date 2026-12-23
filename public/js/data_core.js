// Contato/suporte somente por e-mail (decisão do Tony, 12/12/2026):
// nenhum canal de contato leva ao WhatsApp do negócio.
window.APP_EMAIL_SUPORTE = 'contato@obrareal.com';
window.openEmailSuporte = function(assunto, corpo) {
  const params = [];
  if (assunto) params.push('subject=' + encodeURIComponent(assunto));
  if (corpo) params.push('body=' + encodeURIComponent(corpo));
  window.location.href = 'mailto:' + window.APP_EMAIL_SUPORTE +
    (params.length ? '?' + params.join('&') : '');
};
// Número do BOT de WhatsApp (funcionalidade do produto): usado só para o
// cliente abrir a conversa com o assistente ao configurar a automação.
// Não é canal de contato/suporte.
window.APP_WHATSAPP_BOT = ["5598", "98526", "2006"].join("");

const staticDB = {
  config: {
    nomeEmpresa: 'ObraReal',
    // Marca d'água: o texto é sempre o nome da empresa (white-label).
    marcaDaguaApp: false,
    marcaDaguaRelatorios: false,
    limiteObras: 1,
    limiteUsuarios: 1,
    limiteTrabalhadores: 9999,
  },
  usuarios: [],
  obras: [],
  trabalhadores: [],
  presenca: [],
  tarefas: [],
  estoque: [],
  movEstoque: [],
  compras: [],
  financeiro: [],
  orcamento: [],
  medicao: [],
  almocos: [],
  fotos_obra: [],
};

// apiKey é o identificador Web público do Firebase (não é credencial de admin).
// A proteção real vem das rules do RTDB/Storage, domínios autorizados no Auth e,
// quando habilitado, App Check. Nunca coloque segredos de Admin SDK aqui.
const firebaseConfig = {
  apiKey: "AIzaSyD9i1vMwmJwiUfwUKetxrzIO6Bm5K-5oro",
  authDomain: "controle-obras-c889d.firebaseapp.com",
  databaseURL: "https://controle-obras-c889d-default-rtdb.firebaseio.com",
  projectId: "controle-obras-c889d",
  storageBucket: "controle-obras-c889d.firebasestorage.app",
  messagingSenderId: "570296468947",
  appId: "1:570296468947:web:fff3403f8fbb72225d1b26",
  measurementId: "G-KVPEMVBXTY"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

let dbRef = null;
// Listener separado: quando o tenant está bloqueado as regras negam a leitura do nó
// inteiro, mas o campo billingState continua legível para exibir a tela de bloqueio.
let billingStateRef = null;
let lastTenantData = null;
let DB = JSON.parse(JSON.stringify(staticDB));
let isFirstLoad = true;
let CURRENT_TENANT_ID = null; // SaaS: Armazena o ID do tenant detectado por subdomínio

// Promise do primeiro sync com a nuvem (ou do cache local). Resolve quando o DB
// deixa de ser o staticDB vazio do boot. auth_core.js aguarda antes do primeiro
// showPage, para o painel não pintar zerado no login.
let _dbReadyResolve = null;
let _dbReadySettled = false;
const dbReadyPromise = new Promise((resolve) => { _dbReadyResolve = resolve; });
window.dbReadyPromise = dbReadyPromise;

function _resolverDbReady() {
  if (_dbReadySettled) return;
  _dbReadySettled = true;
  if (typeof _dbReadyResolve === 'function') _dbReadyResolve();
}

// Retentativas do primeiro `value` nulo e do PERMISSION_DENIED (conta nova:
// propagação lenta / Custom Claims). Limitadas: o vazio de um tenant novo de
// verdade continua sendo aceito depois de esgotadas.
let _nullReadRetries = 0;
const NULL_READ_MAX_RETRIES = 3;
const NULL_READ_RETRY_MS = 1000;
let _permissionRetryDone = false;

function ensureSchema(db) {
  const safe = db && typeof db === 'object' ? db : {};
  safe.config = safe.config || JSON.parse(JSON.stringify(staticDB.config));
  // Paleta de cores por empresa aposentada (13/12/2026): valor salvo antigo
  // e ignorado e nunca regravado (carga e persistencia passam por aqui).
  delete safe.config.esquemaCores;
  safe.usuarios = Array.isArray(safe.usuarios) ? safe.usuarios : [];
  safe.obras = Array.isArray(safe.obras) ? safe.obras : [];
  safe.trabalhadores = Array.isArray(safe.trabalhadores) ? safe.trabalhadores : [];
  safe.presenca = Array.isArray(safe.presenca) ? safe.presenca : [];
  safe.tarefas = Array.isArray(safe.tarefas) ? safe.tarefas : [];
  safe.estoque = Array.isArray(safe.estoque) ? safe.estoque : [];
  safe.movEstoque = Array.isArray(safe.movEstoque) ? safe.movEstoque : [];
  safe.compras = Array.isArray(safe.compras) ? safe.compras : [];
  safe.financeiro = Array.isArray(safe.financeiro) ? safe.financeiro : [];
  safe.orcamento = Array.isArray(safe.orcamento) ? safe.orcamento : [];
  safe.medicao = Array.isArray(safe.medicao) ? safe.medicao : [];
  safe.almocos = Array.isArray(safe.almocos) ? safe.almocos : [];
  // Foto de obra enviada via bot: o servidor grava como mapa
  // (push); aqui vira lista para a galeria.
  safe.fotos_obra = Array.isArray(safe.fotos_obra)
    ? safe.fotos_obra
    : Object.values(safe.fotos_obra || {});

  // Migração idempotente (carga local, Firebase e persistência passam por aqui).
  // Chamada no fim para não interferir na criação dos arrays acima.
  if (typeof window !== 'undefined' && typeof window.migrateServiceIds === 'function') {
    window.migrateServiceIds(safe);
  }
  return safe;
}

// Limites efetivos do plano. Fonte: campo protegido pelas Firebase Rules.
// O fallback é sempre o plano mais restrito (nunca "ilimitado").
const PLAN_DEFAULTS = { obras: 1, usuarios: 1, trabalhadores: 9999 };

function _getBillingSessionUser() {
  try {
    return JSON.parse(sessionStorage.getItem('gestaoUser') || '{}') || {};
  } catch (e) {
    return {};
  }
}

/**
 * Espelho local (somente UX) de calcularBillingState() no servidor.
 * Nunca substitui as regras do RTDB — apenas antecipa a tela enquanto o job diário não roda.
 */
function calcularEstadoBillingLocal(data, agora = Date.now()) {
  const DIAM = 24 * 60 * 60 * 1000;
  const t = data || {};

  // Demo pública: sempre somente leitura, mesmo sem billingState gravado.
  if (t.demo === true) return 'somente_leitura';

  if (t.status === 'bloqueado_pagamento' || t.status === 'bloqueado') return 'bloqueado';

  if (t.plano === 'free_trial') {
    const expiracao = Number(t.trialExpiracao) || 0;
    if (!expiracao) return 'ativo';
    const msApos = agora - expiracao;
    if (msApos <= 0) return 'ativo';
    if (msApos <= 7 * DIAM) return 'somente_leitura';
    return 'bloqueado';
  }

  const vencimento = Number(t.planoVencimento) || 0;
  const carenciaAte = Number(t.carenciaAte) || 0;
  const carenciaValida = carenciaAte > 0 &&
    (carenciaAte > agora || (vencimento > 0 && agora >= vencimento));

  if (!carenciaValida) {
    if (!vencimento || agora < vencimento) return 'ativo';
    if (agora <= vencimento + (5 * DIAM)) return 'carencia';
  } else if (agora <= carenciaAte) {
    return 'carencia';
  }

  const inicioLeitura = carenciaValida ? carenciaAte : vencimento + (5 * DIAM);
  if (agora <= inicioLeitura + (7 * DIAM)) return 'somente_leitura';
  return 'bloqueado';
}

/**
 * Renderiza o estado de cobrança no front-end:
 *  - 'bloqueado': Exibe tela com opções de reativação imediata (sem alert/logout intrusivo).
 *  - 'somente_leitura': Exibe banner informando que novos lançamentos estão travados no servidor.
 *  - 'carencia': Exibe banner de alerta de tolerância para regularização.
 *
 * Este cálculo é apenas experiência de uso: as regras do RTDB são a autoridade.
 */
function renderBillingEnforcement(data) {
  if (!data || typeof data !== 'object') return;

  // Guardado para que a troca de página (showPage) possa reaplicar o estado ao banner.
  window.__lastBillingData = data;

  const sessionUser = _getBillingSessionUser();
  const isSuperAdmin = sessionUser.role === 'super_admin' || sessionUser.email === 'expresiveuk@gmail.com';
  const isMasterTenant = _currentTenantId === 'MASTER_SYSTEM' || CURRENT_TENANT_ID === 'MASTER_SYSTEM';

  if (isSuperAdmin || isMasterTenant) {
    window.IS_READONLY_MODE = false;
    const bs = document.getElementById('screen-blocked');
    if (bs) bs.style.display = 'none';
    const bc = document.getElementById('billing-banner-container');
    if (bc) bc.style.display = 'none';
    return;
  }

  const agora = Date.now();
  let state = data.billingState;

  // Fallback client-side para garantir experiência imediata enquanto o job não roda.
  if (!state) state = calcularEstadoBillingLocal(data, agora);

  const blockedScreen = document.getElementById('screen-blocked');
  const bannerContainer = document.getElementById('billing-banner-container');

  if (state === 'bloqueado') {
    window.IS_READONLY_MODE = true;
    if (blockedScreen) {
      blockedScreen.style.display = 'flex';
      const titleEl = document.getElementById('blocked-title');
      const descEl = document.getElementById('blocked-desc');
      if (data.plano === 'free_trial') {
        if (titleEl) titleEl.textContent = 'Período de Testes Encerrado';
        if (descEl) descEl.textContent = 'Seus 30 dias de teste grátis e a tolerância de leitura terminaram. Todos os seus dados continuam salvos com segurança. Seu endereço personalizado voltou ao original; assine o Pro para voltar a usá-lo. Escolha um plano abaixo para reativar seu acesso:';
      } else {
        if (titleEl) titleEl.textContent = 'Assinatura Suspensa';
        if (descEl) descEl.textContent = 'Sua assinatura expirou. Todos os seus dados, fotos e medições continuam preservados no servidor. Escolha um plano abaixo para liberar o sistema na hora:';
      }
    }
    if (bannerContainer) bannerContainer.style.display = 'none';
    return;
  }

  if (blockedScreen) blockedScreen.style.display = 'none';

  if (state === 'somente_leitura') {
    window.IS_READONLY_MODE = true;
    if (bannerContainer) {
      bannerContainer.style.display = 'block';
      // Demo pública: banner próprio, sem falar de plano expirado nem oferecer reativação.
      if (data.demo === true) {
        bannerContainer.innerHTML = `
          <div class="billing-banner readonly-banner demo-banner">
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="material-symbols-outlined md-20" style="color:#d97706;">visibility</span>
              <div>
                <b>Demonstração — dados de exemplo; edições desativadas.</b> Você está explorando o painel com dados fictícios. Nada do que tentar alterar será salvo.
              </div>
            </div>
            <a class="btn btn-primary btn-sm demo-banner-cta" href="https://obrareal.com/login?mode=signup" target="_blank" rel="noopener">
              Quero o ObraReal para minha empresa
            </a>
          </div>
        `;
      } else {
        bannerContainer.innerHTML = `
          <div class="billing-banner readonly-banner">
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="material-symbols-outlined md-20" style="color:#d97706;">visibility</span>
              <div>
                <b>Modo Somente Leitura:</b> Seu plano expirou. Seus dados estão salvos, mas edições e novos lançamentos estão bloqueados no servidor. Seu endereço personalizado voltou ao original; assine o Pro para mantê-lo.
              </div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="showPage('admin')" style="white-space:nowrap; margin-left:auto;">
              Reativar Plano
            </button>
          </div>
        `;
      }
    }
  } else if (state === 'carencia') {
    window.IS_READONLY_MODE = false;
    if (bannerContainer) {
      bannerContainer.style.display = 'block';
      bannerContainer.innerHTML = `
        <div class="billing-banner grace-banner">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="material-symbols-outlined md-20" style="color:#f59e0b;">warning</span>
            <div>
              <b>Aviso de Cobrança:</b> A renovação do seu plano está pendente. Você está no período de carência. Regularize para não perder o acesso.
            </div>
          </div>
          <button class="btn btn-primary btn-sm" onclick="showPage('admin')" style="white-space:nowrap; margin-left:auto; background:#f59e0b; border-color:#f59e0b;">
            Regularizar Pagamento
          </button>
        </div>
      `;
    }
  } else {
    window.IS_READONLY_MODE = false;
    if (bannerContainer) bannerContainer.style.display = 'none';
  }
}
window.renderBillingEnforcement = renderBillingEnforcement;

function getPlanLimits() {
  const cfg = (DB && DB.config) || {};
  const numero = (valor, fallback) => {
    const n = Number(valor);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    obras: numero(cfg.limiteObras, PLAN_DEFAULTS.obras),
    usuarios: numero(cfg.limiteUsuarios, PLAN_DEFAULTS.usuarios),
    trabalhadores: numero(cfg.limiteTrabalhadores, PLAN_DEFAULTS.trabalhadores),
  };
}
window.getPlanLimits = getPlanLimits;

/**
 * Capacidades do plano atual. A matriz vive em js/plan_features.js e é espelhada
 * nas Cloud Functions; aqui só adaptamos ao estado carregado em DB.
 */
function currentPlan() {
  return (DB && DB.plano) || 'free_trial';
}
window.currentPlan = currentPlan;

window.hasFeature = function hasFeature(nome) {
  if (!window.OBRA_FEATURES) return false;
  return window.OBRA_FEATURES.hasFeature(nome, currentPlan(), {
    billingState: window.__billingState,
    trialExpiracao: DB && DB.trialExpiracao
  });
};
window.featureInfo = function featureInfo(nome) {
  return window.OBRA_FEATURES ? window.OBRA_FEATURES.descrever(nome) : null;
};
/** Barreira para ações chamadas diretamente (atalhos, console, código legado). */
window.requireFeature = function requireFeature(nome) {
  if (typeof window.hasFeature === 'function' && window.hasFeature(nome)) return true;
  if (typeof window.showUpgradeModal === 'function') window.showUpgradeModal(nome);
  return false;
};

// ==================== SUBDOMAIN & SAAS CONTEXT ====================
function detectSubdomain() {
  const host = String(window.location.hostname || '').toLowerCase();
  const urlParams = new URLSearchParams(window.location.search);
  const tenantParam = urlParams.get('tenant');
  // Em produção o hostname é a autoridade: ?tenant= serve apenas para
  // dev/staging (localhost, web.app, firebaseapp.com).
  const isProducao = host === 'obrareal.com' || host.endsWith('.obrareal.com');
  if (tenantParam && !isProducao) return tenantParam;

  // Ignora domínios técnicos do Firebase e Localhost (ambientes de dev/staging)
  if (host.includes('web.app') || host.includes('firebaseapp.com') || host.includes('localhost')) {
    return null;
  }

  const parts = host.split('.');
  // Evita detectar 'www' como subdomínio de cliente
  if (parts.length > 2 && parts[0] !== 'www') {
    return parts[0];
  }
  return null;
}

// Cache de curta duração: usado SOMENTE se REST e SDK falharem (ex.: queda de rede).
// Nunca é a primeira fonte, para não validar login contra um tenant renomeado.
const _tenantCtxCache = new Map();
const _cacheKeyTenant = (slug) => `tenantCtx:${slug}`;
const _CACHE_TENANT_MS = 10 * 60 * 1000;

function _readTenantCtxCache(slug) {
  const chave = _cacheKeyTenant(slug);
  try {
    const bruto = sessionStorage.getItem(chave);
    if (bruto) {
      const item = JSON.parse(bruto);
      if (item && item.slug === slug && Date.now() - item.em < _CACHE_TENANT_MS && item.pub) {
        return item.pub;
      }
    }
  } catch (e) { /* cache corrompida ou storage desabilitado: ignora */ }
  return _tenantCtxCache.get(chave) || null;
}

function _saveTenantCtxCache(slug, pub) {
  const chave = _cacheKeyTenant(slug);
  _tenantCtxCache.set(chave, pub);
  try {
    sessionStorage.setItem(chave, JSON.stringify({ slug, em: Date.now(), pub }));
  } catch (e) { /* storage cheio: segue sem cache */ }
}

// O SDK do RTDB mantém um WebSocket persistente e pode ficar pendurado quando a
// rede/proxy não renova a conexão. O nó tenants_public/$slug é de leitura pública,
// então um GET REST resolve sem depender do WebSocket (e o CSP já libera o host).
async function _fetchTenantPublicRest(slug) {
  const base = String(firebaseConfig.databaseURL || '').replace(/\/+$/, '');
  const url = `${base}/tenants_public/${encodeURIComponent(slug)}.json`;
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
  try {
    const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const pub = await resp.json();
    return pub && typeof pub === 'object' && !Array.isArray(pub) ? pub : null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function _resolverTenantLegado(slug) {
  if (!firebase.auth().currentUser) return null;
  try {
    const snap = await comLimite(
      firebase.database().ref('tenants').orderByChild('config/slug').equalTo(slug).once('value'),
      6000,
      'Tempo limite ao resolver tenant legado.'
    );
    const encontrados = snap.val();
    return encontrados ? Object.keys(encontrados)[0] : null;
  } catch (e) {
    console.warn('Aviso ao resolver tenant legado por slug:', e.code || e.message);
    return null;
  }
}

async function loadTenantBySlug(slug) {
  if (!slug) return null;

  // 1) REST (caminho normal — rápido e sem WebSocket).
  let pub = null;
  try {
    pub = await _fetchTenantPublicRest(slug);
  } catch (e) {
    console.warn('Aviso ao buscar tenant por REST:', e.code || e.message);
  }

  // 2) SDK como segunda fonte (pode ter cache local do próprio SDK).
  if (!pub) {
    try {
      const pubSnap = await comLimite(
        firebase.database().ref(`tenants_public/${slug}`).once('value'),
        6000,
        'Tempo limite na leitura do tenant pelo SDK.'
      );
      pub = pubSnap.val();
    } catch (e) {
      if (e.code !== 'PERMISSION_DENIED') {
        console.warn('Aviso ao buscar tenant por slug:', e.code || e.message);
      }
    }
  }

  // 3) Só agora usa o cache da sessão, se as duas fontes falharam.
  if (!pub) pub = _readTenantCtxCache(slug);

  if (!pub) {
    console.warn(`Tenant "${slug}" não encontrado em tenants_public nem no cache da sessão.`);
  }

  if (pub) {
    _saveTenantCtxCache(slug, pub);
    const tenantId = pub.tenantId || await _resolverTenantLegado(slug);
    return { id: tenantId || slug, data: { config: pub } };
  }

  // Fallback: tenant legado cujo ID difere do slug (sem nó público).
  const tenantIdLegado = await _resolverTenantLegado(slug);
  if (tenantIdLegado) {
    try {
      const snap = await comLimite(
        firebase.database().ref(`tenants/${tenantIdLegado}`).once('value'),
        6000,
        'Tempo limite ao ler tenant legado.'
      );
      const dados = snap.val();
      if (dados) {
        _saveTenantCtxCache(slug, dados.config || {});
        return { id: tenantIdLegado, data: dados };
      }
    } catch (e) {
      console.warn('Aviso ao ler tenant legado:', e.code || e.message);
    }
  }
  return null;
}

function loadLegacyLocalIfAny() {
  try {
    const oldLocal = localStorage.getItem('gestaoObraDB');
    if (!oldLocal) return JSON.parse(JSON.stringify(staticDB));
    return restaurarFotosLocais(ensureSchema(JSON.parse(oldLocal)));
  } catch (e) {
    return JSON.parse(JSON.stringify(staticDB));
  }
}

let _currentTenantId = null;
let _isPersisting = false;
// Super Admin: tenant ativo selecionado para operações de escrita
let superAdminActiveTenant = null; // { id, nome, dbRef }

// Aplica o mesmo pipeline de papéis/obras tanto ao snapshot do Firebase quanto ao
// cache local. Sem isso, o cache de um usuário restrito podia renderizar dados de
// outras obras antes da primeira resposta da nuvem.
function aplicarEscopoLocal(data) {
  const sessao = _getBillingSessionUser();
  const papel = _sessionRole(sessao);
  const permitidas = typeof window.getObrasPermitidas === 'function'
    ? window.getObrasPermitidas(data && data.usuarios, sessao.email, papel)
    : null;
  return ensureSchema(window.filterDbByObras(
    sanitizeComprasForRole(data, papel, modulosRhSessao(),
      data && data.config && data.config.permissoesRoles), permitidas
  ));
}

// As fotos base64 ficam só no localStorage. Sem restaurar também no caminho do
// cache, a tela abre sem elas até o snapshot da nuvem chegar.
function restaurarFotosLocais(db) {
  try {
    const fotosMap = JSON.parse(localStorage.getItem('gestaoObraFotos') || '{}');
    if (!fotosMap || typeof fotosMap !== 'object' || Array.isArray(fotosMap)) return db;
    const restaurado = { ...db };
    if (Array.isArray(db.trabalhadores)) {
      restaurado.trabalhadores = db.trabalhadores.map(t =>
        (!t.foto && fotosMap[t.cod] ? { ...t, foto: fotosMap[t.cod] } : t));
    }
    if (Array.isArray(db.tarefas)) {
      restaurado.tarefas = db.tarefas.map(t => {
        const savedFoto = fotosMap['tf_' + t.cod];
        if (!savedFoto) return t;
        const restauradas = (Array.isArray(savedFoto) ? savedFoto : [savedFoto]).filter(Boolean);
        const atuais = Array.isArray(t.photos) ? t.photos.filter(Boolean) : [];
        const fotos = [...new Set([...atuais, ...(t.photoUrl ? [t.photoUrl] : []), ...restauradas])].filter(Boolean);
        return { ...t, photoUrl: t.photoUrl || fotos[0] || '', photos: fotos };
      });
    }
    return restaurado;
  } catch (e) {
    return db;
  }
}

function initDB(tenantId) {
  if (!tenantId) {
    console.error('initDB chamado sem tenantId');
    return;
  }
  // Evita registrar multiplos listeners para o mesmo tenant
  if (_currentTenantId === tenantId && dbRef) {
    console.log('initDB ignorado: tenant ja inicializado:', tenantId);
    return;
  }

  // SaaS: Carregamento Híbrido (LocalStorage como Cache)
  const localCache = localStorage.getItem('gestaoObraDB');
  if (localCache) {
    try {
      const cached = JSON.parse(localCache);
      // Só usa o cache se pertencer ao tenant atual (segurança cross-tenant)
      if (cached._tenantId === tenantId) {
        console.log('DB carregado via Cache Local para tenant:', tenantId);
        DB = restaurarFotosLocais(aplicarEscopoLocal(cached));
        aplicarNomesDemo(DB);
        processCloudUpdate();
      }
    } catch(e) { console.warn('Erro ao ler cache local:', e); }
  }

  // Remove listeners anteriores se existirem
  if (dbRef) {
    dbRef.off('value');
  }
  if (billingStateRef) {
    billingStateRef.off('value');
    billingStateRef = null;
  }
  lastTenantData = null;
  window.__billingState = null;
  _nullReadRetries = 0;
  _permissionRetryDone = false;

  _currentTenantId = tenantId;
  window.OBRA_CHECKOUT_TENANT_ID = tenantId; // checkout compartilhado (js/plans.js)
  dbRef = firebase.database().ref('tenants/' + tenantId);
  dbRef.on('value', _onFirebaseValue, (error) => {
    // Quando bloqueado, o PERMISSION_DENIED é esperado: a tela de bloqueio já explica.
    if (window.__billingState === 'bloqueado') return;
    console.error('Firebase Read Error:', error);
    if (error && error.code === 'PERMISSION_DENIED' && !_permissionRetryDone) {
      // Conta recém-criada: as Custom Claims podem ainda não ter propagado.
      // Renova o token e re-anexa o listener uma única vez.
      _permissionRetryDone = true;
      const refAtual = dbRef;
      const reanexar = () => {
        if (!refAtual || dbRef !== refAtual) return;
        refAtual.on('value', _onFirebaseValue, (erro2) => {
          console.error('Firebase Read Error (após retry):', erro2);
          if (typeof toast === 'function') toast('Erro ao ler a nuvem!', 'error');
        });
      };
      try {
        const user = firebase.auth().currentUser;
        if (user && typeof user.getIdToken === 'function') {
          user.getIdToken(true).then(reanexar, reanexar);
          return;
        }
      } catch (e) { /* segue para o re-anexo direto */ }
      reanexar();
      return;
    }
    if (typeof toast === 'function') toast('Erro ao ler a nuvem!', 'error');
  });

  // Status de cobrança é lido isoladamente: as rules permitem mesmo no bloqueio.
  billingStateRef = firebase.database().ref('tenants/' + tenantId + '/billingState');
  billingStateRef.on('value', _onBillingStateValue, (error) => {
    console.warn('[Billing] Não foi possível ler o estado de cobrança:', error && error.code);
  });
}

// Demo pública: nomes informados pelo visitante na landing (só exibição, na sessão).
// A mutação é só na cópia em memória do painel: a demo é somente-leitura
// (persistDB bloqueado + regras negam escrita com billingState 'somente_leitura'),
// então nada vaza para o tenant compartilhado no RTDB. Sem nome informado,
// os nomes de exemplo do tenant seguem valendo.
function aplicarNomesDemo(data) {
  if (!data || data.demo !== true) return;
  try {
    if (typeof sessionStorage === 'undefined') return;
    const empresa = (sessionStorage.getItem('demoEmpresaNome') || '').trim();
    if (empresa && data.config) data.config.nomeEmpresa = empresa;
    const obra = (sessionStorage.getItem('demoObraNome') || '').trim();
    if (obra && Array.isArray(data.obras) && data.obras.length > 0 && data.obras[0]) {
      data.obras[0].nome = obra;
    }
  } catch (e) { /* sessionStorage indisponível: usa os nomes de exemplo */ }
}

// Handler do estado de cobrança (funciona mesmo quando a leitura do tenant é negada)
function _onBillingStateValue(snapshot) {
  const state = snapshot.val();
  window.__billingState = state || null;
  const dados = {
    ...(lastTenantData || {}),
    plano: (lastTenantData && lastTenantData.plano) || DB.plano,
    status: (lastTenantData && lastTenantData.status) || DB.status,
    billingState: state || null
  };
  renderBillingEnforcement(dados);
}

// Handler centralizado do listener Firebase
function _onFirebaseValue(snapshot) {
  // Ignora o eco do nosso próprio salvamento (evita loop e conflito no mobile)
  if (_ignoreNextEcho) {
    _ignoreNextEcho = false;
    console.log('[Firebase] Eco próprio ignorado.');
    return;
  }
  const data = snapshot.val();
  if (data) {
    lastTenantData = data;

    // SaaS: Gestão de Ciclo de Vida e Estados de Cobrança (Ativo, Carência, Somente Leitura, Bloqueado)
    renderBillingEnforcement(data);

    if (data.billingState === 'bloqueado' || data.status === 'bloqueado_pagamento') {
      console.warn('[SaaS] Acesso bloqueado por cobrança/expiração.');
      _resolverDbReady(); // estado conhecido: a tela de bloqueio já foi renderizada
      return;
    }

    // Dados comerciais de compras não entram no DB do canteiro (nem no localStorage).
    // Acesso por obra: usuário designado a obras específicas só recebe os registros delas.
    // lastTenantData continua completo (usado para remontar os arrays na gravação).
    DB = aplicarEscopoLocal(data);

    // Calculado depois do ensureSchema: gravar em DB antes substituir o objeto perdia o valor.
    if (data.plano === 'free_trial' && data.trialExpiracao) {
      const msLeft = Number(data.trialExpiracao) - Date.now();
      DB.daysLeftTrial = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
    }

    // Restaura fotos do localStorage separado (não são salvas na nuvem por serem base64)
  DB = restaurarFotosLocais(DB);
  aplicarNomesDemo(DB);

    processCloudUpdate();
    return;
  }
  // Sem dados no Firebase para este tenant: pode ser propagação lenta da conta
  // recém-criada — não sela o vazio para sempre. Tenta de novo algumas vezes;
  // se continuar nulo, aceita o vazio (tenant novo de verdade). NÃO tenta
  // recuperar localmente (evita Ghost Data de outros tenants).
  _agendarReleituraOuVazio();
}

// Re-read do primeiro `value` nulo, com limite. O `once` não dispara o
// listener persistente: o snapshot é reprocessado por _onFirebaseValue.
function _agendarReleituraOuVazio() {
  if (_nullReadRetries >= NULL_READ_MAX_RETRIES) {
    _nullReadRetries = 0;
    DB = ensureSchema({});
    processCloudUpdate();
    return;
  }
  _nullReadRetries += 1;
  const refAtual = dbRef;
  setTimeout(() => {
    if (!refAtual || dbRef !== refAtual) return; // tenant trocou no meio do retry
    refAtual.once('value').then((snap) => {
      if (dbRef !== refAtual) return;
      if (snap && snap.val()) {
        _nullReadRetries = 0;
        _onFirebaseValue(snap);
      } else {
        _agendarReleituraOuVazio();
      }
    }).catch(() => {
      // Leitura negada/transitória: tenta de novo até esgotar, depois aceita o vazio.
      if (dbRef === refAtual) _agendarReleituraOuVazio();
    });
  }, NULL_READ_RETRY_MS);
}

function processCloudUpdate() {
  loadTheme();
  window.dispatchEvent(new CustomEvent('firebaseSync', { detail: DB }));

  if (isFirstLoad) {
    isFirstLoad = false;
    _resolverDbReady();
  }

  const activePage = document.querySelector('.page.active');
  if (activePage && typeof renderPage === 'function' && !document.querySelector('.modal-overlay.open')) {
    renderPage(activePage.id.replace('page-', ''));
  }
}

// ---- Tema interno definido pelo USUARIO do tenant (pacote 5 da auditoria
// de UX, 13/12/2026; decisao do Tony). Antes so a empresa definia
// (DB.config.tema, na Administracao) e ele so mudava casca/modais/toast:
// as paginas claras continuavam claras. Agora cada usuario escolhe o seu
// (claro/escuro/automatico), salvo no perfil (profiles/<uid>/temaPreferido,
// acompanha a pessoa) com copia local por uid para aplicar sem flash.
// Sem escolha: comportamento antigo (tema do tenant na casca, conteudo
// claro) — migracao suave; o admin nao forca mais quem ja escolheu.
const TEMAS_USUARIO = ['claro', 'escuro', 'automatico'];
let _temaSistemaMql = null;

function _sessaoTema() {
  try { return JSON.parse(sessionStorage.getItem('gestaoUser') || '{}') || {}; }
  catch (e) { return {}; }
}
function _chaveTemaLocal(uid) { return 'obrareal_tema_' + (uid || 'anon'); }

// Preferencia salva do usuario logado: perfil (sessao) primeiro, copia
// local depois. Retorna null quando a pessoa nunca escolheu.
function temaPreferidoUsuario() {
  const sessao = _sessaoTema();
  if (TEMAS_USUARIO.includes(sessao.temaPreferido)) return sessao.temaPreferido;
  try {
    const local = localStorage.getItem(_chaveTemaLocal(sessao.uid));
    if (TEMAS_USUARIO.includes(local)) return local;
  } catch (e) { /* storage opcional */ }
  return null;
}

// Resolve a preferencia para o visual efetivo. 'automatico' segue o
// sistema operacional; sem preferencia, null = padrao antigo do tenant.
function resolverTemaEfetivo(pref) {
  if (pref === 'claro' || pref === 'escuro') return pref;
  if (pref === 'automatico') {
    const escuroSistema = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    return escuroSistema ? 'escuro' : 'claro';
  }
  return null;
}

function _sincronizarSeletorTema(pref) {
  document.querySelectorAll('[data-tema-usuario]').forEach((btn) => {
    const ativo = btn.getAttribute('data-tema-usuario') === pref;
    btn.classList.toggle('is-active', ativo);
    btn.setAttribute('aria-pressed', ativo ? 'true' : 'false');
  });
}

// Aplica o visual efetivo no body. efetivo null restaura o comportamento
// antigo a partir do tema do tenant (cfgTema: 'light' | 'dark' | undefined).
function aplicarTemaEfetivo(efetivo, cfgTema) {
  const body = document.body;
  if (!body) return;
  body.classList.toggle('tema-claro', efetivo === 'claro');
  body.classList.toggle('tema-escuro', efetivo === 'escuro');
  if (efetivo === 'claro') body.classList.add('light-mode');
  else if (efetivo === 'escuro') body.classList.remove('light-mode');
  else body.classList.toggle('light-mode', cfgTema === 'light');
  _sincronizarSeletorTema(temaPreferidoUsuario());
}

function _ouvirTemaSistema() {
  if (_temaSistemaMql || typeof window.matchMedia !== 'function') return;
  _temaSistemaMql = window.matchMedia('(prefers-color-scheme: dark)');
  const aoMudar = () => {
    if (temaPreferidoUsuario() === 'automatico') {
      aplicarTemaEfetivo(resolverTemaEfetivo('automatico'));
    }
  };
  if (typeof _temaSistemaMql.addEventListener === 'function') {
    _temaSistemaMql.addEventListener('change', aoMudar);
  } else if (typeof _temaSistemaMql.addListener === 'function') {
    _temaSistemaMql.addListener(aoMudar);
  }
}

// Escolha do usuario (seletor na sidebar): aplica na hora, guarda copia
// local + sessao e persiste no perfil. Preferencia pessoal: nao exige
// cargo nem modulo; a rule do RTDB so deixa escrever no proprio perfil
// sem tocar role/tenantId/status.
async function definirTemaUsuario(pref) {
  if (!TEMAS_USUARIO.includes(pref)) return;
  const sessao = _sessaoTema();
  const uid = (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser)
    ? firebase.auth().currentUser.uid
    : sessao.uid;
  try { localStorage.setItem(_chaveTemaLocal(uid), pref); } catch (e) { /* storage opcional */ }
  if (sessao && Object.keys(sessao).length) {
    sessao.temaPreferido = pref;
    try { sessionStorage.setItem('gestaoUser', JSON.stringify(sessao)); } catch (e) { /* idem */ }
  }
  _ouvirTemaSistema();
  aplicarTemaEfetivo(resolverTemaEfetivo(pref));
  if (uid && typeof firebase !== 'undefined' && firebase.database) {
    try {
      await firebase.database().ref(`profiles/${uid}`).update({ temaPreferido: pref });
    } catch (err) {
      console.warn('Nao foi possivel salvar o tema no perfil (fica neste navegador):', err);
      if (typeof toast === 'function') toast('Tema aplicado, mas não foi possível salvar no seu perfil.', 'error');
    }
  }
}
window.definirTemaUsuario = definirTemaUsuario;
window.temaPreferidoUsuario = temaPreferidoUsuario;

function loadTheme(externalCfg) {
  const cfg = externalCfg || (DB && DB.config);
  if (cfg) {
    const root = document.documentElement;

    // Sem paleta por empresa: --accent e sempre a marca (--brand no CSS).
    // Remove atributo de paleta que uma versao antiga tenha deixado no DOM.
    root.removeAttribute('data-theme');

    // 1. Aplica Tema (Light/Dark): a escolha do usuario manda; sem
    // escolha, vale o padrao da empresa (cfg.tema) como antes.
    _ouvirTemaSistema();
    aplicarTemaEfetivo(resolverTemaEfetivo(temaPreferidoUsuario()), cfg.tema);

    // 2. Aplica Nome da Empresa
    document.querySelectorAll('.app-brand-name').forEach(el => {
      el.textContent = cfg.nomeEmpresa || 'ObraReal';
    });

    // 3. Aplica Logo ou Fallback
    const container = document.getElementById('brand-container');
    if (container) {
      if (cfg.logoUrl) {
        container.innerHTML = `
                <img src="${cfg.logoUrl}" class="header-logo" alt="${cfg.nomeEmpresa}" style="max-height: 40px; width: auto; object-fit: contain;">
                <span class="app-brand-name" style="margin-left: 8px;">${cfg.nomeEmpresa || 'ObraReal'}</span>
            `;
      } else {
        container.innerHTML = `<span class="material-symbols-outlined" id="brand-icon" style="color:var(--accent);font-size:24px;vertical-align:middle;">construction</span> <span class="app-brand-name">${cfg.nomeEmpresa || 'ObraReal'}</span>`;
      }
    }
  }
  aplicarMarcaDagua(cfg);
}

// Marca d'água: texto = nome da empresa. Duas opções independentes na
// Administração (fundo do app / relatórios impressos). Estilo leve e diagonal.
function _escaparTextoSvg(texto) {
  return String(texto).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  }[c]));
}

/** CSS reutilizado pelo app e pela janela de impressão do Relatório do Dia. */
function cssMarcaDaguaImpressao() {
  return 'body[data-watermark-print]::before{' +
    'content:attr(data-watermark-print);position:fixed;top:45%;left:50%;' +
    'transform:translate(-50%,-50%) rotate(-30deg);' +
    'font:800 72px/1 Arial,sans-serif;color:rgba(0,0,0,.06);' +
    'white-space:nowrap;pointer-events:none;z-index:0;' +
    '-webkit-print-color-adjust:exact;print-color-adjust:exact}';
}
window.cssMarcaDaguaImpressao = cssMarcaDaguaImpressao;

function aplicarMarcaDagua(cfgExterno) {
  if (typeof document === 'undefined' || !document.body) return;
  const cfg = cfgExterno || (DB && DB.config) || {};
  const nome = String(cfg.nomeEmpresa || '').trim();
  const liberado = typeof window.requireFeature !== 'function' ||
    window.requireFeature('relatorio.marca');

  if (liberado && cfg.marcaDaguaRelatorios === true && nome) {
    document.body.setAttribute('data-watermark-print', nome);
  } else {
    document.body.removeAttribute('data-watermark-print');
  }

  if (liberado && cfg.marcaDaguaApp === true && nome) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="220">' +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" ' +
      'fill="black" fill-opacity="0.055" font-family="Arial,sans-serif" ' +
      'font-size="30" font-weight="700" transform="rotate(-30 210 110)">' +
      _escaparTextoSvg(nome) + '</text></svg>';
    document.body.style.backgroundImage =
      'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    document.body.style.backgroundRepeat = 'repeat';
    document.body.style.backgroundSize = '420px 220px';
  } else {
    document.body.style.backgroundImage = '';
    document.body.style.backgroundRepeat = '';
    document.body.style.backgroundSize = '';
  }
}
window.aplicarMarcaDagua = aplicarMarcaDagua;

// SaaS: Inicialização de contexto por subdomínio (antes do login)
function comLimite(promise, ms, mensagem) {
  let timer;
  const limite = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(mensagem)), ms);
  });
  return Promise.race([promise, limite]).finally(() => clearTimeout(timer));
}

const subdomainContextPromise = (async function initSubdomainContext() {
  const slug = detectSubdomain();
  if (slug) {
    let tenant = null;
    try {
      // Limite amplo: REST costuma responder em <1s, mas a queda de conexão pode
      // exigir as fontes seguintes. Falha só depois de esgotar todas elas.
      tenant = await comLimite(loadTenantBySlug(slug), 26000, 'Tempo limite ao identificar a empresa deste endereço.');
    } catch (e) {
      console.error('Falha ao identificar o tenant do subdomínio:', e);
    }
    if (tenant && tenant.data && tenant.data.config) {
      console.log('Contexto de subdomínio detectado:', slug);
      CURRENT_TENANT_ID = tenant.id; // Vincula o ID do tenant detectado
      loadTheme(tenant.data.config);
      return tenant;
    } else {
      console.error(`ALERTA: O subdomínio "${slug}" não corresponde a nenhuma Empresa registrada! O acesso foi interrompido por segurança.`);
      if (document.body) {
        document.body.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;background:#0f172a;color:#fff;font-family:sans-serif;text-align:center;padding:20px">
          <h1 style="color:#ef4444;margin-bottom:10px"><span class="material-symbols-outlined md-24" style="vertical-align:middle;margin-right:6px;color:#ef4444;">error</span>Empresa Inexistente ou URL Incorreta</h1>
          <p style="color:#cbd5e1;max-width:500px">Não foi possível identificar a empresa <b>${slug}</b> deste endereço. Confira a URL ou tente novamente em instantes.</p>
          <button id="retry-tenant-context" style="margin-top:18px;padding:10px 20px;border:0;border-radius:6px;background:#10b981;color:#fff;cursor:pointer;font-size:14px">Tentar novamente</button>
          <p style="color:#94a3b8;font-size:12px;margin-top:20px">ObraReal SaaS Security</p>
        </div>`;
        const btnRetry = document.getElementById('retry-tenant-context');
        if (btnRetry) btnRetry.onclick = () => window.location.reload();
      }
      throw new Error('Tenant não encontrado para este subdomínio.');
    }
  }
  return null;
})();

// Exposto para que auth_core.js não dependa de um binding léxico entre scripts.
window.subdomainContextPromise = subdomainContextPromise;

let _persistenceTimer = null;
let _isSaving = false;
let _saveScheduled = false;
let _ignoreNextEcho = false; // Previne reprocessar o eco do nosso próprio salvamento

// Metadados de cobrança/plano que o cliente nunca deve reescrever.
// As Firebase Rules também bloqueiam alterações feitas fora do app (DevTools/SDK).
const PROTECTED_TENANT_FIELDS = new Set([
  'plano', 'planoVencimento', 'trialExpiracao', 'status', 'emailAdmin', 'webhookCriacao',
  // Intenção de plano do cadastro (trial): imutável nas rules, nunca reenviada.
  'planoPretendido',
  // Campos de cobrança pertencem ao servidor (webhook + job diário). Reenviá-los
  // no update do cliente faz o .validate falhar e derruba TODA a gravação.
  'billingState', 'billingStateMotivo', 'billingStateAtualizadoEm',
  'carenciaAte', 'avisoCarencia', 'motivoBloqueio', 'dataBloqueio',
  'cancelamentoAgendado', 'dataCancelamento', 'origemAtivacao', 'ultimoPagamento'
]);
const PROTECTED_CONFIG_FIELDS = new Set([
  'limiteObras', 'limiteUsuarios', 'limiteTrabalhadores',
  // Autorização do webhook de WhatsApp: só o super_admin pode alterar.
  'telefonesPermitidos',
  // Matriz de permissões: só o endpoint (Admin SDK) escreve; o cliente
  // nunca reenvia a config sincronizada no update em lote.
  'permissoesRoles', 'permissoesRolesMeta'
]);

// Nós gerenciados por escrita direta (Cloud Function) ou por trigger de servidor.
// Nunca entram no update em lote do persistDB(), mesmo para o admin.
const SERVER_OR_TARGETED_NODES = new Set([
  'aprovacoes', 'auditoria', 'notificacoes', 'comprasPrivadas', 'cancelamentoMotivo',
  // Foto de obra do WhatsApp: só o servidor grava; o cliente nunca
  // reenvia o nó no update em lote (não apaga nem sobrescreve foto).
  'fotos_obra'
]);

// Escrita em lote: allow-list explícita por papel (mais segura que block-list —
// nó novo não entra por acidente). O cliente é apenas UX: as Firebase Rules
// repetem estas regras no servidor. `mestre` é alias legado de `encarregado`.
const ROLE_WRITE_ALLOW = {
  encarregado: new Set(['presenca', 'tarefas', 'almocos']),
  engenheiro: new Set(['presenca', 'tarefas', 'almocos', 'obras', 'medicao']),
  // Estoque inclui movEstoque (correção: comprador gravava estoque mas
  // não a movimentação).
  comprador: new Set(['compras', 'estoque', 'movEstoque'])
};
ROLE_WRITE_ALLOW.mestre = ROLE_WRITE_ALLOW.encarregado;

// RH: a allow-list vem dos módulos que o admin marcou para aquele usuário.
// Padrão (perfil sem modulosPermitidos) = funcionários + presença + almoços.
const RH_MODULOS_PADRAO = { funcionarios: true, presenca: true, almocos: true };
const RH_MODULO_NOS = {
  funcionarios: ['trabalhadores'],
  presenca: ['presenca'],
  almocos: ['almocos'],
  tarefas: ['tarefas'],
  obras: ['obras'],
  medicao: ['medicao'],
  estoque: ['estoque', 'movEstoque'],
  compras: ['compras'],
  financeiro: ['financeiro'],
  orcamento: ['orcamento']
};

/** Override do RH na sessão; null = sem override (vale a matriz do role). */
function modulosRhSessao() {
  const user = _getBillingSessionUser();
  if (_sessionRole(user) !== 'rh') return null;
  return (user.modulosPermitidos && typeof user.modulosPermitidos === 'object')
    ? user.modulosPermitidos : null;
}

/** Conjunto de nós que o RH pode gravar, conforme os módulos habilitados. */
function rhNosPermitidos(user) {
  const modulos = (user && user.modulosPermitidos && typeof user.modulosPermitidos === 'object')
    ? user.modulosPermitidos : RH_MODULOS_PADRAO;
  const nos = new Set();
  Object.entries(RH_MODULO_NOS).forEach(([modulo, chaves]) => {
    if (modulos[modulo] === true) chaves.forEach(chave => nos.add(chave));
  });
  return nos;
}
window.rhNosPermitidos = rhNosPermitidos;

// Dados comerciais das compras: separados em comprasPrivadas no servidor.
// Enquanto a migração não acontece, pelo menos não ficam no DB/localStorage
// dos papéis que não podem vê-los.
const COMPRAS_SENSITIVE_FIELDS = ['forn', 'pixkey', 'vunit', 'vtotal', 'vorc', 'prazo'];
const COMPRAS_RESTRICTED_ROLES = new Set(['encarregado', 'mestre', 'engenheiro']);

function _sessionRole(user) {
  const role = (user && user.role) || 'admin';
  return role === 'mestre' ? 'encarregado' : role;
}

function _catalogoPermissoes() {
  return (typeof window !== 'undefined' && window.PERMISSOES_ROLES) || null;
}

function _nodeBloqueadoParaRole(role, key, configPermissoes) {
  if (SERVER_OR_TARGETED_NODES.has(key)) return true;
  if (role === 'admin' || role === 'super_admin') return false;
  const catalogo = _catalogoPermissoes();
  if (catalogo && catalogo.ROLES_EDITAVEIS.includes(role)) {
    // Escrita derivada da matriz sincronizada (config do tenant); RH com
    // override por usuário continua vencendo a matriz do role.
    const sessao = _getBillingSessionUser();
    const modulosRh = role === 'rh' && sessao.modulosPermitidos
      && typeof sessao.modulosPermitidos === 'object'
      ? sessao.modulosPermitidos : null;
    return !catalogo.nosPermitidos(role, { config: configPermissoes, modulosRh })[key];
  }
  if (role === 'rh') return !rhNosPermitidos(_getBillingSessionUser()).has(key);
  const permitidos = ROLE_WRITE_ALLOW[role];
  // Papel desconhecido/pendente não ganha escrita irrestrita.
  return !permitidos || !permitidos.has(key);
}

// Remove campos comerciais das compras para papéis sem acesso. Não altera o DB
// original: devolve uma cópia rasa dos objetos quando há algo a remover.
function sanitizeComprasForRole(db, role, modulos, configPermissoes) {
  const catalogo = _catalogoPermissoes();
  const papel = role === 'mestre' ? 'encarregado' : role;
  // Com catálogo, quem manda é o módulo compras efetivo (conceder na
  // matriz libera os dados comerciais; revogar tira até do comprador).
  // Sem catálogo, vale a lista fixa histórica.
  const deveSanitizar = catalogo && catalogo.ROLES_EDITAVEIS.includes(papel)
    ? !catalogo.moduloEfetivo(papel, 'compras', {
        config: configPermissoes,
        modulosRh: papel === 'rh' ? (modulos || null) : null
      })
    : COMPRAS_RESTRICTED_ROLES.has(role)
      || (role === 'rh' && !(modulos && modulos.compras === true));
  if (!deveSanitizar || !Array.isArray(db.compras)) return db;
  return {
    ...db,
    compras: db.compras.map(c => {
      if (!c || typeof c !== 'object') return c;
      const limpa = { ...c };
      COMPRAS_SENSITIVE_FIELDS.forEach(f => { delete limpa[f]; });
      return limpa;
    })
  };
}

function buildCloudUpdate(db, role) {
  // Usa caminhos explícitos para não sobrescrever/apagar campos protegidos.
  const papel = role || _sessionRole(_getBillingSessionUser());
  const update = {};
  const configPermissoes = db && db.config && db.config.permissoesRoles;
  Object.entries(db).forEach(([key, value]) => {
    if (PROTECTED_TENANT_FIELDS.has(key)) return;
    if (_nodeBloqueadoParaRole(papel, key, configPermissoes)) return;
    if (key === 'config' && value && typeof value === 'object') {
      Object.entries(value).forEach(([cfgKey, cfgValue]) => {
        if (PROTECTED_CONFIG_FIELDS.has(cfgKey)) return;
        update[`config/${cfgKey}`] = cfgValue;
      });
      return;
    }
    update[key] = value;
  });
  return update;
}

/**
 * Persiste o banco de dados de forma segura.
 * @param {boolean} force - Se true, ignora o debounce e tenta salvar imediatamente.
 */
function persistDB(force = false) {
  // Salvaguarda client-side de experiência de uso (as regras do servidor barram no backend)
  const sessionUser = _getBillingSessionUser();
  const isSuperAdmin = sessionUser.role === 'super_admin' || sessionUser.email === 'expresiveuk@gmail.com';
  const papel = _sessionRole(sessionUser);
  if ((window.IS_READONLY_MODE || window.__billingState === 'bloqueado') && !isSuperAdmin) {
    if (typeof toast === 'function') {
      const isDemo = typeof DB !== 'undefined' && DB && DB.demo === true;
      toast(isDemo
        ? 'Demonstração: edições desativadas. Os dados de exemplo não podem ser alterados.'
        : 'Modo Somente Leitura: Plano vencido. Não é permitido gravar alterações.', 'warning');
    }
    return Promise.resolve();
  }

  // 1. BACKUP LOCAL (Sanitizado — sem base64 para respeitar limite de 5MB do iOS Safari)
  try {
    // Papéis sem acesso comercial não guardam fornecedor/valores/PIX no dispositivo.
    const usuarioSessao = _getBillingSessionUser();
    const modulosSessao = _sessionRole(usuarioSessao) === 'rh'
      ? (usuarioSessao.modulosPermitidos || null) : null;
    const toCache = JSON.parse(JSON.stringify(sanitizeComprasForRole(
      DB, papel, modulosSessao, DB.config && DB.config.permissoesRoles)));
    toCache._tenantId = _currentTenantId;

    // Remove base64 do backup principal (economiza espaço no localStorage do mobile)
    // As fotos são salvas separadamente em 'gestaoObraFotos'
    const fotosMap = {};
    if (Array.isArray(toCache.trabalhadores)) {
      toCache.trabalhadores = toCache.trabalhadores.map(t => {
        if (t.foto && t.foto.startsWith('data:')) {
          fotosMap[t.cod] = t.foto; // Guarda separado
          const { foto, ...rest } = t;
          return rest;
        }
        return t;
      });
    }
    if (Array.isArray(toCache.medicao)) {
      toCache.medicao = toCache.medicao.map(m => {
        let rest = m;
        if (m.photoUrl && m.photoUrl.startsWith('data:')) {
          const { photoUrl, ...others } = rest;
          rest = others;
        }
        if (Array.isArray(rest.photos)) {
          rest = { ...rest, photos: rest.photos.filter(u => !String(u).startsWith('data:')) };
        }
        return rest;
      });
    }
    if (Array.isArray(toCache.tarefas)) {
      toCache.tarefas = toCache.tarefas.map(t => {
        // Fotos em base64 não vão para a nuvem; guardamos a lista completa no backup local.
        const b64 = [
          ...(t.photoUrl && String(t.photoUrl).startsWith('data:') ? [t.photoUrl] : []),
          ...((Array.isArray(t.photos) ? t.photos : []).filter(u => String(u).startsWith('data:')))
        ];
        if (b64.length) fotosMap['tf_' + t.cod] = [...new Set(b64)].slice(0, 6);
        else delete fotosMap['tf_' + t.cod];

        let rest = t;
        if (t.photoUrl && String(t.photoUrl).startsWith('data:')) {
          const { photoUrl, ...others } = rest;
          rest = others;
        }
        if (Array.isArray(rest.photos)) {
          rest = { ...rest, photos: rest.photos.filter(u => !String(u).startsWith('data:')) };
        }
        return rest;
      });
    }

    localStorage.setItem('gestaoObraDB', JSON.stringify(toCache));

    // Salva fotos separadamente (se houver espaço)
    if (Object.keys(fotosMap).length > 0) {
      try {
        localStorage.setItem('gestaoObraFotos', JSON.stringify(fotosMap));
      } catch(e2) {
        console.warn('[Persist] Sem espaço para fotos no localStorage (mobile):', e2);
      }
    }
  } catch(e) { console.warn('Falha no backup local:', e); }

  // 2. DEBOUNCE (Ignorado se force=true)
  if (_persistenceTimer) clearTimeout(_persistenceTimer);

  const performSave = async (resolve, reject) => {

    // 3. GERENCIAMENTO DE FILA
    if (_isSaving) {
      console.log('[Persist] Aguardando salvamento anterior concluir...');
      _saveScheduled = true;
      if (resolve) resolve();
      return;
    }

    const sessionUser = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
    const isSuperAdmin = sessionUser.role === 'super_admin';

    // Validação de Tenant
    if (isSuperAdmin && !superAdminActiveTenant) {
       console.warn('Super Admin sem tenant ativo selecionado.');
       if (resolve) resolve();
       return;
    }
    if (!isSuperAdmin && !dbRef) {
       console.warn('Persistencia ignorada: dbRef nao inicializado.');
       if (resolve) resolve();
       return;
    }

    try {
      _isSaving = true;
      window.dispatchEvent(new CustomEvent('syncStatus', { detail: { status: 'saving' } }));

      const targetRef = isSuperAdmin
        ? firebase.database().ref('tenants/' + superAdminActiveTenant.id)
        : dbRef;

      // Garante estrutura válida antes de salvar
      DB = ensureSchema(DB);

      // ⚠️ SANITIZAÇÃO: Remove fotos base64 antes de enviar ao Firebase.
      // Firebase RTDB tem limite de 10MB por escrita. Imagens base64 de trabalhadores
      // e medições podem ultrapassar esse limite. As fotos ficam apenas no localStorage.
      const dbForCloud = JSON.parse(JSON.stringify(DB));
      if (Array.isArray(dbForCloud.trabalhadores)) {
        dbForCloud.trabalhadores = dbForCloud.trabalhadores.map(t => {
          if (t.foto && t.foto.startsWith('data:')) {
            const { foto, ...rest } = t;
            return rest;
          }
          return t;
        });
      }
      if (Array.isArray(dbForCloud.medicao)) {
        dbForCloud.medicao = dbForCloud.medicao.map(m => {
          let rest = m;
          if (m.photoUrl && m.photoUrl.startsWith('data:')) {
            const { photoUrl, ...others } = rest;
            rest = others;
          }
          if (Array.isArray(rest.photos)) {
            rest = { ...rest, photos: rest.photos.filter(u => !String(u).startsWith('data:')) };
          }
          return rest;
        });
      }
      if (Array.isArray(dbForCloud.tarefas)) {
        dbForCloud.tarefas = dbForCloud.tarefas.map(t => {
          let rest = t;
          if (t.photoUrl && t.photoUrl.startsWith('data:')) {
            const { photoUrl, ...others } = rest;
            rest = others;
          }
          if (Array.isArray(rest.photos)) {
            rest = { ...rest, photos: rest.photos.filter(u => !String(u).startsWith('data:')) };
          }
          return rest;
        });
      }

      // ⚠️ MOBILE FIX: Força reconexão do WebSocket antes de escrever.
      // Em smartphones, o OS mata conexões em background (iOS/Android).
      firebase.database().goOnline();

      // Sinaliza para ignorar o eco do Firebase (sem precisar de .off())
      // Chamar .off() destruía a conexão WebSocket no mobile — nunca mais!
      _ignoreNextEcho = true;

      // Timeout de 20s (mobile pode ser mais lento que desktop)
      // .update() com caminhos explícitos: não apaga nem reescreve metadados
      // de plano/limites (que só o super_admin pode alterar) e não envia nós
      // que o papel não tem permissão de gravar (registro de obra é direto;
      // estoque/trabalhadores/financeiro/compras passam por aprovacoes).
      // Acesso por obra: devolve ao payload os itens de obras fora do escopo do usuário,
      // senão gravar o DB filtrado apagaria esses dados na nuvem.
      const _obrasPermSave = typeof window.getObrasPermitidas === 'function'
        ? window.getObrasPermitidas(dbForCloud.usuarios, sessionUser.email, papel) : null;
      let dbParaNuvem = dbForCloud;
      if (Array.isArray(_obrasPermSave)) {
        dbParaNuvem = window.mergeScopedDb(lastTenantData, dbForCloud, _obrasPermSave);
        if (!dbParaNuvem) {
          _ignoreNextEcho = false;
          if (typeof toast === 'function') toast('Aguarde a sincronização dos dados antes de salvar.', 'warning');
          if (resolve) resolve();
          return;
        }
      }
      const cloudUpdate = buildCloudUpdate(dbParaNuvem, papel);
      await Promise.race([
        targetRef.update(cloudUpdate),
        new Promise((_, rej) => setTimeout(() => rej({ code: 'TIMEOUT', message: 'Conexão lenta ou sem internet.' }), 20000))
      ]);

      console.log('[Persist] Sincronizado com a nuvem com sucesso.');
      if (Array.isArray(_obrasPermSave) && lastTenantData) {
        window.OBRA_SCOPED_KEYS.concat(['obras']).forEach(k => {
          if (dbParaNuvem[k] !== undefined) lastTenantData[k] = dbParaNuvem[k];
        });
      }
      window.dispatchEvent(new CustomEvent('syncStatus', { detail: { status: 'synced' } }));
      if (resolve) resolve();
    } catch (err) {
      _ignoreNextEcho = false; // Reseta a flag em caso de falha
      const errCode = err.code || 'UNKNOWN';
      console.error(`[Persist Error] Code: ${errCode}`, err.message || err);

      window.dispatchEvent(new CustomEvent('syncStatus', {
        detail: { status: 'error', code: errCode }
      }));

      if (errCode === 'PERMISSION_DENIED' && typeof toast === 'function') {
        toast('Alteração bloqueada pelo servidor: limite do plano ou permissão de segurança.', 'error');
      }
      if (reject) reject(err);
    } finally {
      _isSaving = false;
      if (_saveScheduled) {
        _saveScheduled = false;
        persistDB();
      }
    }
  };

  if (force) {
    return new Promise((resolve, reject) => performSave(resolve, reject));
  } else {
    return new Promise((resolve, reject) => {
      _persistenceTimer = setTimeout(() => performSave(resolve, reject), 800);
    });
  }
}

function _religarListener(tenantId) {
  if (!tenantId || !dbRef) return;
  dbRef.on('value', _onFirebaseValue, (error) => {
    console.error('Firebase Read Error (religar):', error);
    if (typeof toast === 'function') toast('Erro ao ler a nuvem!', 'error');
  });
}

// Carrega o DB de um tenant específico no contexto do Super Admin
async function loadTenantAsSuperAdmin(tenantId, tenantNome) {
  const snap = await firebase.database().ref('tenants/' + tenantId).once('value');
  const data = snap.val();
  DB = ensureSchema(data || {});
  superAdminActiveTenant = { id: tenantId, nome: tenantNome };
  window.dispatchEvent(new CustomEvent('firebaseSync', { detail: DB }));
  if (typeof renderPage === 'function') {
    const activePage = document.querySelector('.page.active');
    if (activePage) renderPage(activePage.id.replace('page-', ''));
  }
}

function exportarBackup() {
  if (typeof window.requireFeature === 'function' && !window.requireFeature('exportacao')) return;
  const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(DB, null, 2));
  const a = document.createElement('a');
  a.href = dataStr;
  const isoDate = new Date().toISOString().split('T')[0];
  a.download = `gestao_obra_backup_${isoDate}.json`;
  a.click();
  if (typeof toast === 'function') toast('Backup exportado com sucesso!');
}

function importarBackup(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const data = ensureSchema(JSON.parse(e.target.result));
      DB = data;
      persistDB().then(() => {
        if (typeof renderPage === 'function') {
          const activePage = document.querySelector('.page.active');
          if (activePage) renderPage(activePage.id.replace('page-', ''));
        }
        if (typeof toast === 'function') toast('Backup em nuvem importado com sucesso!');
      });
    } catch (err) {
      if (typeof toast === 'function') toast('Erro ao ler arquivo!', 'error');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

window.toggleMenu = function() {
  const sidebar = document.querySelector('.sidebar');
  if (!sidebar) return;
  
  if (window.innerWidth <= 768) {
    sidebar.classList.toggle('open');
  } else {
    sidebar.classList.toggle('collapsed');
  }
}

// Retirado initDB() automático para SaaS. Será chamado em auth.js após login.
// initDB();

// ==================== BILLING / PLANOS ====================
// Catálogo e checkout centralizados em js/plans.js (usado também pela landing).


// ==================== CANCELAMENTO / RETENÇÃO DA ASSINATURA ====================
// A Kiwify não oferece URL pública estável para o comprador gerenciar a
// assinatura: o caminho oficial é o botão "Gerenciar assinatura" do e-mail
// "Pagamento de assinatura aprovado" (ajuda.kiwify.com.br, artigo
// "Como cancelar a assinatura do produto que comprei", atualizado 30/10/2026).
// Por isso o app orienta esse caminho e mantém o suporte como alternativa;
// quem efetiva o cancelamento é a Kiwify, e o webhook agenda o fim do acesso.
const KIWIFY_AJUDA_CANCELAR_URL = 'https://ajuda.kiwify.com.br/pt-br/article/como-cancelar-a-assinatura-do-produto-que-comprei-19d0my1/';
const KIWIFY_REEMBOLSO_URL = 'https://reembolso.kiwify.com.br/';
// Botão final do cancelamento abre o e-mail do próprio cliente já buscando
// a mensagem da Kiwify: o "Gerenciar assinatura" dentro dela já vem
// autenticado para aquela assinatura (caminho oficial da ajuda da Kiwify).
const KIWIFY_EMAIL_BUSCA_GMAIL_URL = 'https://mail.google.com/mail/u/0/#search/' +
  encodeURIComponent('from:kiwify "Pagamento de assinatura aprovado"');

const PLANO_ORDEM_ASSINATURA = ['start', 'pro', 'ilimitado'];
const PLANO_ALIASES_ASSINATURA = {
  start_anual: 'start', pro_anual: 'pro', premium: 'pro',
  ilimitado_anual: 'ilimitado', full_anual: 'ilimitado', full: 'ilimitado',
  master: 'ilimitado', MASTER_SYSTEM: 'ilimitado'
};

const MOTIVOS_CANCELAMENTO = [
  { id: 'preco', rotulo: 'Está caro para o meu momento' },
  { id: 'nao_uso', rotulo: 'Não estou usando' },
  { id: 'falta_recurso', rotulo: 'Falta um recurso que eu preciso' },
  { id: 'outro', rotulo: 'Outro motivo' }
];

function planoBaseAssinatura(plano) {
  const bruto = String(plano || '').trim();
  const base = PLANO_ALIASES_ASSINATURA[bruto] || bruto;
  return PLANO_ORDEM_ASSINATURA.includes(base) ? base : null;
}

function planoInferiorAssinatura(plano) {
  const base = planoBaseAssinatura(plano);
  if (!base) return null;
  const idx = PLANO_ORDEM_ASSINATURA.indexOf(base);
  return idx > 0 ? PLANO_ORDEM_ASSINATURA[idx - 1] : null;
}

function _fmtDataAssinatura(ts) {
  const n = Number(ts) || 0;
  return n ? new Date(n).toLocaleDateString('pt-BR') : '';
}

/**
 * Estado da assinatura para a caixa da página admin. Puro (recebe os dados),
 * para ser testável sem Firebase/DOM. Preços vêm do catálogo único
 * (window.OBRA_PLANOS, js/plans.js); sem catálogo, não inventa valor.
 */
function montarEstadoAssinatura(db, papel, agora) {
  const t = db || {};
  const agoraMs = Number(agora) || Date.now();
  const planoBase = planoBaseAssinatura(t.plano);
  const catalogo = (typeof window !== 'undefined' && window.OBRA_PLANOS) || {};
  const dadosPlano = planoBase ? catalogo[planoBase] : null;
  const vencimento = Number(t.planoVencimento) || 0;
  const carenciaAte = Number(t.carenciaAte) || 0;
  // Só o admin/dono do tenant gerencia a assinatura (a página já é
  // admin-only; isto é a segunda trava, também para o master operando).
  const podeGerenciar = papel === 'admin';
  const base = {
    planoBase,
    planoNome: dadosPlano ? dadosPlano.nome : (planoBase || ''),
    preco: dadosPlano ? dadosPlano.preco : '',
    periodo: dadosPlano ? dadosPlano.periodo : '',
    vencimento,
    carenciaAte,
    podeGerenciar,
    podeCancelar: false,
    podeReativar: false,
    downgradePara: null,
    titulo: '',
    detalhe: ''
  };
  const precoTxt = base.preco ? `Plano ${base.planoNome} — ${base.preco}${base.periodo}` : '';

  if (t.demo === true) {
    return { ...base, tipo: 'demo', titulo: 'Demonstração',
      detalhe: 'Conta de demonstração somente leitura: não há assinatura para gerenciar ou cancelar.' };
  }

  if (!planoBase) { // free_trial ou plano desconhecido: sem assinatura paga
    const expiracao = Number(t.trialExpiracao) || 0;
    const dias = expiracao ? Math.max(0, Math.ceil((expiracao - agoraMs) / 86400000)) : null;
    // Intenção registrada no cadastro: é o plano oferecido no fim do trial.
    const pretendidoBase = planoBaseAssinatura(t.planoPretendido);
    const pretendido = pretendidoBase ? catalogo[pretendidoBase] : null;
    const oferta = pretendido
      ? `Plano escolhido no cadastro: ${pretendido.nome} — ${pretendido.preco}${pretendido.periodo} após o teste. No fim do teste, assine na Kiwify (renovação automática mensal, cancele sem multa) para continuar.`
      : 'No fim do teste, assine um plano na Kiwify (renovação automática mensal, cancele sem multa) para continuar.';
    return { ...base, tipo: 'trial', titulo: 'Teste grátis em andamento',
      planoPretendido: pretendidoBase,
      detalhe: expiracao
        ? `Seu teste grátis ${dias > 0 ? `termina em ${dias} dia(s), em ${_fmtDataAssinatura(expiracao)}` : `terminou em ${_fmtDataAssinatura(expiracao)}`}. Não há assinatura paga para cancelar. ${oferta}`
        : `Não há assinatura paga para cancelar. ${oferta}` };
  }

  const downgradePara = planoInferiorAssinatura(planoBase);
  const estadoBruto = t.billingState ||
    (t.status === 'bloqueado_pagamento' ? 'bloqueado' : t.status === 'carencia' ? 'carencia' : 'ativo');

  if (t.cancelamentoAgendado === true && vencimento > agoraMs) {
    return { ...base, tipo: 'cancelamento_agendado', podeReativar: podeGerenciar,
      titulo: `Cancelamento agendado — acesso até ${_fmtDataAssinatura(vencimento)}`,
      detalhe: `${precoTxt}. Você mantém o acesso completo até o fim do período já pago e nenhuma nova cobrança será feita. Seus dados ficam guardados; para voltar, reative a assinatura.` };
  }

  if (estadoBruto === 'carencia' || (carenciaAte > agoraMs && vencimento && agoraMs >= vencimento)) {
    const ate = carenciaAte > agoraMs ? carenciaAte : vencimento;
    return { ...base, tipo: 'carencia', podeReativar: podeGerenciar,
      titulo: `Em carência${ate ? ` até ${_fmtDataAssinatura(ate)}` : ''}`,
      detalhe: `${precoTxt}. Regularize ou reative a assinatura para não perder o acesso; seus dados ficam guardados mesmo se o acesso pausar.` };
  }

  if (estadoBruto === 'somente_leitura' || estadoBruto === 'bloqueado' || estadoBruto === 'pendente') {
    const titulos = { somente_leitura: 'Somente leitura', bloqueado: 'Assinatura bloqueada', pendente: 'Aguardando pagamento' };
    return { ...base, tipo: estadoBruto, podeReativar: podeGerenciar,
      titulo: titulos[estadoBruto],
      detalhe: `${precoTxt}. Reative a assinatura para voltar a lançar; seus dados continuam guardados.` };
  }

  return { ...base, tipo: 'ativo', podeCancelar: podeGerenciar, downgradePara,
    titulo: 'Assinatura ativa',
    detalhe: `${precoTxt}${vencimento ? ` · próxima cobrança / vencimento em ${_fmtDataAssinatura(vencimento)}` : ''}.` };
}

/** Registro do motivo, saneado. Gravado em tenants/<id>/cancelamentoMotivo. */
function montarRegistroMotivoCancelamento({ motivo, texto, plano, agora, email } = {}) {
  const valido = MOTIVOS_CANCELAMENTO.some(m => m.id === motivo) ? motivo : 'nao_informado';
  return {
    motivo: valido,
    texto: String(texto || '').trim().slice(0, 500),
    plano: planoBaseAssinatura(plano) || String(plano || ''),
    registradoEm: Number(agora) || Date.now(),
    email: String(email || '').trim().toLowerCase()
  };
}

/**
 * Grava o motivo direto no tenant (escrita alvo, fora do persistDB em lote).
 * As rules permitem ao admin do tenant (nó novo sem .validate; os campos de
 * billing protegidos não são tocados) e negam a qualquer outro papel.
 * Falha de rede não pode travar o cancelamento: registra e segue.
 */
async function salvarMotivoCancelamento(registro) {
  const tenantId = _currentTenantId || CURRENT_TENANT_ID;
  if (!tenantId || typeof firebase === 'undefined') return false;
  try {
    await firebase.database().ref(`tenants/${tenantId}/cancelamentoMotivo`).set(registro);
    if (typeof DB !== 'undefined' && DB) DB.cancelamentoMotivo = registro;
    return true;
  } catch (e) {
    console.warn('[Assinatura] Não foi possível gravar o motivo do cancelamento:', e);
    return false;
  }
}

function _escAssinatura(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function _estadoAssinaturaAtual() {
  const papel = _sessionRole(_getBillingSessionUser());
  return montarEstadoAssinatura(DB, papel);
}

/** Botões da caixa de assinatura conforme o estado (sem dark pattern). */
function htmlAcoesAssinatura(estado) {
  if (!estado.podeGerenciar || estado.tipo === 'demo' || estado.tipo === 'trial') return '';
  const catalogo = (typeof window !== 'undefined' && window.OBRA_PLANOS) || {};
  const botoes = [];
  if (estado.podeReativar && estado.planoBase) {
    botoes.push(`<button type="button" class="btn btn-primary btn-sm" onclick="startKiwifyCheckout('${estado.planoBase}')">Reativar assinatura</button>`);
  }
  if (estado.tipo === 'ativo' && estado.downgradePara && catalogo[estado.downgradePara]) {
    const menor = catalogo[estado.downgradePara];
    botoes.push(`<button type="button" class="btn btn-secondary btn-sm" onclick="abrirDowngradeAssinatura()">Descer para ${menor.nome} (${menor.preco}${menor.periodo})</button>`);
  }
  if (estado.podeCancelar) {
    botoes.push(`<button type="button" class="btn btn-secondary btn-sm" onclick="abrirModalCancelamento()">Cancelar assinatura</button>`);
  }
  botoes.push(`<button type="button" class="btn btn-secondary btn-sm" onclick="openEmailSuporte('Gerenciar ou cancelar minha assinatura', 'Olá, preciso de ajuda para gerenciar ou cancelar minha assinatura do ObraReal.')"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">support_agent</span>Gerenciar / cancelar pelo suporte</button>`);
  return botoes.join('');
}

function renderAcoesAssinatura() {
  const estado = _estadoAssinaturaAtual();
  const statusEl = document.getElementById('billing-status-text');
  const detalheEl = document.getElementById('billing-status-detail');
  const acoesEl = document.getElementById('billing-actions');
  if (statusEl) statusEl.textContent = estado.titulo;
  if (detalheEl) detalheEl.textContent = estado.detalhe;
  if (acoesEl) acoesEl.innerHTML = htmlAcoesAssinatura(estado);
  return estado;
}

/**
 * Downgrade honesto: a Kiwify não troca o plano da assinatura vigente.
 * Descer = cancelar a atual (acesso até o vencimento) e assinar o plano
 * menor; assinar o menor com a atual ativa duplicaria a cobrança. Por isso
 * o caminho principal é o suporte fazer a troca com o cliente, e o checkout
 * do plano menor vem com o aviso explícito.
 */
async function abrirDowngradeAssinatura() {
  const estado = _estadoAssinaturaAtual();
  const catalogo = (typeof window !== 'undefined' && window.OBRA_PLANOS) || {};
  const menor = estado.downgradePara ? catalogo[estado.downgradePara] : null;
  if (!menor) return;
  const venc = estado.vencimento ? ` Seu acesso atual vai até ${_fmtDataAssinatura(estado.vencimento)}.` : '';
  const msg = `Olá, quero descer do plano ${estado.planoNome} para o ${menor.nome} (${menor.preco}${menor.periodo}) do ObraReal, sem duplicar cobrança. Pode me ajudar com a troca?`;
  if (typeof confirmarAcao === 'function' && !await confirmarAcao({
    titulo: `Descer para o plano ${menor.nome}?`,
    mensagem: `Descer para o plano ${menor.nome} (${menor.preco}${menor.periodo})?\n\n` +
      `A Kiwify não troca o plano da assinatura vigente: é preciso cancelar a atual e assinar o plano menor.${venc} ` +
      `Para não duplicar a cobrança, o suporte faz a troca com você por e-mail (contato@obrareal.com).`,
    rotuloConfirmar: 'Escrever para o suporte',
    rotuloCancelar: 'Ficar no plano atual'
  })) return;
  if (typeof window.openEmailSuporte === 'function') window.openEmailSuporte('Downgrade de plano', msg);
}

async function abrirModalCancelamento() {
  const estado = _estadoAssinaturaAtual();
  if (!estado.podeCancelar) return;
  if (typeof openModal !== 'function') return;
  await openModal('modal-cancelar-assinatura');
  const resumo = document.getElementById('cancel-resumo');
  if (resumo) {
    resumo.textContent = `${estado.detalhe} Cancelar não tem multa e você mantém o acesso até o fim do período já pago.`;
  }
  document.querySelectorAll('input[name="cancel-motivo"]').forEach(radio => {
    radio.addEventListener('change', () => mostrarOfertaRetencao(radio.value));
  });
}

/** Oferta conforme o motivo — só alternativas que realmente funcionam. */
function mostrarOfertaRetencao(motivo) {
  const oferta = document.getElementById('cancel-oferta');
  if (!oferta) return;
  const estado = _estadoAssinaturaAtual();
  const catalogo = (typeof window !== 'undefined' && window.OBRA_PLANOS) || {};
  const menor = estado.downgradePara ? catalogo[estado.downgradePara] : null;
  let html = '';
  if (motivo === 'preco' && menor) {
    html = `<p style="margin:0 0 8px;">Antes de cancelar: o plano <b>${menor.nome}</b> custa <b>${menor.preco}${menor.periodo}</b> (${menor.obras}, ${menor.usuarios}). A troca é feita com o suporte para não duplicar a cobrança.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="abrirDowngradeAssinatura()">Descer para ${menor.nome}</button>`;
  } else if (motivo === 'preco') {
    html = `<p style="margin:0 0 8px;">Você já está no plano mais barato. Se o momento apertou, fale com o suporte antes de cancelar — a gente vê o que dá para fazer.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="openEmailSuporte('Cancelamento — preço', 'Olá, estou pensando em cancelar minha assinatura do ObraReal por causa do preço. Podemos conversar?')">Falar com o suporte</button>`;
  } else if (motivo === 'nao_uso') {
    html = `<p style="margin:0 0 8px;">Se é uma pausa nas obras, fale com o suporte: não há pausa automática da cobrança, mas a gente combina o melhor caminho. Seus dados ficam guardados mesmo cancelando.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="openEmailSuporte('Cancelamento — pausa', 'Olá, estou pensando em cancelar minha assinatura do ObraReal porque não estou usando agora. Podemos conversar sobre uma pausa?')">Falar com o suporte</button>`;
  } else if (motivo === 'falta_recurso') {
    html = `<p style="margin:0 0 8px;">Conta para a gente o que faltou no campo acima — e, se quiser, fale com o suporte: às vezes o recurso já existe de outro jeito.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="openEmailSuporte('Cancelamento — recurso que falta', 'Olá, estou pensando em cancelar minha assinatura do ObraReal porque falta um recurso que eu preciso. Podemos conversar?')">Falar com o suporte</button>`;
  } else {
    html = `<p style="margin:0 0 8px;">Se preferir, o suporte pode ajudar antes de você cancelar.</p>
      <button type="button" class="btn btn-primary btn-sm" onclick="openEmailSuporte('Cancelamento de assinatura', 'Olá, estou pensando em cancelar minha assinatura do ObraReal. Podemos conversar?')">Falar com o suporte</button>`;
  }
  oferta.innerHTML = html;
  oferta.style.display = 'block';
}

/**
 * Passo final: grava o motivo e mostra como concluir o cancelamento.
 * Não finge cancelamento instantâneo no app: quem cancela é a Kiwify,
 * pelo botão "Gerenciar assinatura" no e-mail da compra — o botão
 * principal abre o e-mail do cliente já buscando essa mensagem.
 * Alternativa: pedir ao suporte por e-mail.
 */
async function continuarCancelamentoAssinatura() {
  const estado = _estadoAssinaturaAtual();
  const escolhido = document.querySelector('input[name="cancel-motivo"]:checked');
  const textoEl = document.getElementById('cancel-texto');
  const registro = montarRegistroMotivoCancelamento({
    motivo: escolhido ? escolhido.value : '',
    texto: textoEl ? textoEl.value : '',
    plano: estado.planoBase || DB.plano,
    email: _getBillingSessionUser().email
  });
  await salvarMotivoCancelamento(registro);

  const corpo = document.getElementById('cancel-corpo');
  if (!corpo) return;
  const venc = estado.vencimento ? _fmtDataAssinatura(estado.vencimento) : '';
  corpo.innerHTML = `
    <p style="font-size:13px; line-height:1.6; margin:0 0 10px;">Para concluir, abra o e-mail <b>"Pagamento de assinatura aprovado"</b> da Kiwify (o mesmo da compra/renovação) e toque em <b>Gerenciar assinatura → Cancelar</b> — esse botão já vem autenticado para a sua assinatura. O cancelamento vale a partir da confirmação da Kiwify, sem multa${venc ? `, e seu acesso continua até <b>${venc}</b>` : ''}. Seus dados ficam guardados.</p>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin:0 0 12px;">
      <a class="btn btn-primary btn-sm" href="${KIWIFY_EMAIL_BUSCA_GMAIL_URL}" target="_blank" rel="noopener" style="text-decoration:none; display:inline-flex; align-items:center;">Abrir meu e-mail para cancelar</a>
      <button type="button" class="btn btn-secondary btn-sm" onclick="openEmailSuporte('Cancelar minha assinatura', 'Olá, quero cancelar minha assinatura do ObraReal. Pode cancelar para mim?')">Pedir cancelamento ao suporte</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick="fecharModalSalvo('modal-cancelar-assinatura')">Fechar</button>
    </div>
    <p style="font-size:12px; line-height:1.6; margin:0 0 12px;">Não usa Gmail? Procure na sua caixa de entrada (e no spam/promoções) o e-mail <b>"Pagamento de assinatura aprovado"</b> da Kiwify e clique em <b>Gerenciar assinatura</b>. <a href="${KIWIFY_AJUDA_CANCELAR_URL}" target="_blank" rel="noopener">Passo a passo da Kiwify</a></p>
    <p style="font-size:12px; line-height:1.6; margin:0 0 12px;">Comprou há até 7 dias? Você tem direito a reembolso integral pelo <a href="${KIWIFY_REEMBOLSO_URL}" target="_blank" rel="noopener">link de reembolso da Kiwify</a> (cancelar sozinho não reembolsa).</p>`;
}

/**
 * Popula a seção de billing na aba Admin usando DB (já carregado).
 * Chamada dentro de renderAdmin() — síncrona, sem leitura extra do Firebase.
 */
function renderBillingSection() {
  const el = (id) => document.getElementById(id);

  const plano       = DB.plano || 'free_trial';
  const limites     = getPlanLimits();
  const limiteObras = limites.obras;
  const limiteUsers = limites.usuarios;
  const slugSubdom  = DB.subdominioSlug || DB.config?.slug || '';
  const vencimento  = DB.planoVencimento;
  const isDemo      = DB.demo === true;

  console.log('[Billing] Plano detectado:', plano);

  const planIcon = (name) => `<span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">${name}</span>`;
  const PLANO_LABELS = {
    free_trial: `${planIcon('event_available')}Período de Teste (30 dias)`,
    start:      `${planIcon('rocket_launch')}Start`,
    pro:        `${planIcon('star')}Pro`,
    premium:    `${planIcon('star')}Pro`,
    master:     `${planIcon('language')}Ilimitado / Master`,
    ilimitado:  `${planIcon('language')}Ilimitado`,
    full_anual: `${planIcon('workspace_premium')}Full Anual`
  };

  if (el('plan-name'))   el('plan-name').innerHTML   = isDemo ? `${planIcon('visibility')}Demonstração` : (PLANO_LABELS[plano] || plano);
  if (el('limit-obras')) el('limit-obras').textContent = limiteObras >= 99  ? 'Ilimitado' : limiteObras;
  if (el('limit-usr'))   el('limit-usr').textContent   = limiteUsers >= 99  ? 'Ilimitado' : limiteUsers;

  if (el('subscription-info')) el('subscription-info').innerHTML = '';

  // Situação da assinatura: estado detalhado + ações (reativar, downgrade,
  // cancelar com retenção, suporte). Trial e demo mostram o estado, sem
  // UI de cancelamento.
  if (el('billing-manage')) el('billing-manage').style.display = 'block';
  renderAcoesAssinatura();

  const isFree   = plano === 'free_trial';
  const isStart  = (plano === 'start' || plano === 'start_anual');
  const isPro    = (plano === 'pro' || plano === 'premium' || plano === 'pro_anual');
  // Subdomínio é Pro+ (Start não tem). O teste grátis também pode configurar.
  const podeSubdominio = typeof window.hasFeature === 'function'
    ? window.hasFeature('subdominio')
    : (plano === 'master' || plano === 'ilimitado' || plano === 'full_anual');

  // Exibe apenas o painel correspondente ao plano de expansão
  if (el('billing-free'))        el('billing-free').style.display        = isFree   ? 'block' : 'none';
  if (el('billing-start'))       el('billing-start').style.display       = isStart  ? 'block' : 'none';
  if (el('billing-pro'))         el('billing-pro').style.display         = isPro    ? 'block' : 'none';
  // O cartão permanece visível para todos: applyFeatureGates() desenha o cadeado
  // e o modal de upgrade quando o plano não tem a feature.
  if (el('billing-subdomain')) el('billing-subdomain').style.display = 'block';

  // Aviso de que o slug próprio é prévia do teste grátis e exige Pro para continuar.
  const avisoSlug = el('slug-trial-notice');
  if (avisoSlug) {
    const slugOriginal = DB.tenantId || DB.slug || _currentTenantId || '';
    let texto = '';
    if (isFree) {
      const diasRestantes = Number(DB.trialExpiracao)
        ? Math.max(0, Math.ceil((Number(DB.trialExpiracao) - Date.now()) / 86400000))
        : 30;
      texto = slugSubdom && slugSubdom !== slugOriginal
        ? `Endereço personalizado em teste: volta para ${slugOriginal}.obrareal.com ao fim do teste grátis (${diasRestantes} dias). Assine o Pro para mantê-lo.`
        : 'Durante os 30 dias de teste grátis você pode escolher um endereço personalizado. Para mantê-lo depois, assine o plano Pro.';
    } else if (isStart) {
      texto = 'Endereço personalizado disponível apenas a partir do plano Pro.';
    }
    avisoSlug.textContent = texto;
    avisoSlug.style.display = texto ? 'block' : 'none';
  }

  // Preenche subdomínio com o valor atual (para Pro+ é editável)
  if (el('master-subdomain-url')) {
    const slugExibicao = slugSubdom || '...';
    el('master-subdomain-url').textContent = `${slugExibicao}.obrareal.com`;
    if (el('subdomain-slug-input')) {
      el('subdomain-slug-input').value = slugSubdom;
      el('preview-slug').textContent = slugExibicao;
    }
  }

  // Lógica do antigo Kiwify Snippet foi removida pois dependemos de Checkout de Prateleira (transparência/venda humana)
}


/**
 * Atualiza o subdomínio (slug) do tenant. Requer Pro ou superior.
 * Verifica duplicidade e atualiza nós privado e público.
 */
async function updateSubdomainSlug() {
  if (typeof window.hasFeature === 'function' && !window.hasFeature('subdominio')) {
    if (typeof window.showUpgradeModal === 'function') window.showUpgradeModal('subdominio');
    else alert('Subdomínio personalizado disponível a partir do plano Pro.');
    return;
  }

  const input = document.getElementById('subdomain-slug-input');
  if (!input) return;

  const newSlug = input.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!newSlug || newSlug.length < 3) {
    return alert('O subdomínio deve ter pelo menos 3 caracteres (letras e números).');
  }

  const tenantId = _currentTenantId;

  try {
    if (typeof toast === 'function') toast('Verificando disponibilidade...', 'info');

    // Slug atual do tenant (o nó público é chaveado pelo slug)
    const oldSlug = DB.subdominioSlug || DB.config?.slug || tenantId;

    // 1. Verifica se o slug já está em uso por OUTRO tenant (leitura direta pela chave)
    const checkSnap = await firebase.database().ref(`tenants_public/${newSlug}`).once('value');
    const existing = checkSnap.val();
    const belongsToOther = existing && (existing.tenantId ? existing.tenantId !== tenantId : existing.slug !== oldSlug);
    if (belongsToOther) {
      return alert('Este subdomínio já está em uso por outra empresa. Escolha outro nome.');
    }

    const updates = {};
    updates[`tenants/${tenantId}/subdominioSlug`] = newSlug;
    updates[`tenants/${tenantId}/config/slug`] = newSlug;

    // Move o nó público para a nova chave (sem listar o nó pai)
    if (oldSlug && oldSlug !== newSlug) {
      const oldSnap = await firebase.database().ref(`tenants_public/${oldSlug}`).once('value');
      const oldVal = oldSnap.val();
      // Só remove se o nó realmente pertence a este tenant (evita apagar nó de outro)
      const ownsOld = oldVal && (oldVal.tenantId ? oldVal.tenantId === tenantId : oldSlug === tenantId);
      if (ownsOld) updates[`tenants_public/${oldSlug}`] = null;
    }

    // Limpa a chave legada (ID do tenant) quando ela ainda existe sem tenantId
    if (tenantId && tenantId !== newSlug && tenantId !== oldSlug) {
      const legacySnap = await firebase.database().ref(`tenants_public/${tenantId}`).once('value');
      const legacyVal = legacySnap.val();
      if (legacyVal && !legacyVal.tenantId && legacyVal.slug === oldSlug) updates[`tenants_public/${tenantId}`] = null;
    }

    updates[`tenants_public/${newSlug}`] = {
      slug: newSlug,
      tenantId: tenantId,
      nomeEmpresa: DB.config?.nomeEmpresa || 'ObraReal',
      logoUrl: DB.config?.logoUrl || ''
    };

    await firebase.database().ref().update(updates);

    if (typeof toast === 'function') toast('Subdomínio atualizado com sucesso!', 'success');
    
    // Atualiza a UI
    if (document.getElementById('master-subdomain-url')) {
      document.getElementById('master-subdomain-url').textContent = `${newSlug}.obrareal.com`;
    }

  } catch (e) {
    console.error('Erro ao atualizar subdomínio:', e);
    alert('Erro ao salvar subdomínio. Verifique sua conexão.');
  }
}

// Expõe para chamada global no renderAdmin
// startKiwifyCheckout é fornecido por js/plans.js (mesmo catálogo da landing).
window.renderBillingSection = renderBillingSection;
window.montarEstadoAssinatura = montarEstadoAssinatura;
window.abrirModalCancelamento = abrirModalCancelamento;
window.mostrarOfertaRetencao = mostrarOfertaRetencao;
window.continuarCancelamentoAssinatura = continuarCancelamentoAssinatura;
window.abrirDowngradeAssinatura = abrirDowngradeAssinatura;
window.updateSubdomainSlug = updateSubdomainSlug;

