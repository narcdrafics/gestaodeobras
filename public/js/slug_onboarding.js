/**
 * ObraReal - Onboarding do slug
 *
 * Chamado pelo auth_core.js quando um usuário novo (sem perfil) acabou de autenticar.
 * Mostra uma tela para escolher o endereço da empresa (<slug>.obrareal.com), confere em
 * tempo real se está livre e, ao confirmar, cria a conta (tenant) via ObraSlug.createTenantAccount.
 * É essa escrita que faz a empresa aparecer no painel do Master.
 *
 *   window.promptSlugOnboarding({ uid, email, name, planoPretendido }) -> Promise<{slug, nomeEmpresa} | null>
 *   planoPretendido (opcional) é só a intenção vinda da landing: a conta
 *   nasce em trial de 30 dias, sem cobrança no cadastro.
 *   (null = usuário cancelou)
 */
(function () {
  'use strict';

  const STYLE_ID = 'slug-onboarding-style';
  const CSS = `
    #slug-onboarding{position:fixed;inset:0;z-index:1000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:24px;font-family:var(--lp-font,'Inter',sans-serif)}
    #slug-onboarding .so-card{width:100%;max-width:440px;background:var(--lp-card,#141414);border:1px solid var(--lp-line,#222);border-radius:14px;padding:28px;color:var(--lp-ink,#E5E5E5);box-shadow:0 24px 60px rgba(15,23,42,.18)}
    #slug-onboarding h2{font-family:var(--lp-display,'Manrope','Inter',sans-serif);font-weight:800;font-size:24px;color:var(--lp-ink,#fff);margin-bottom:6px;letter-spacing:-.5px}
    #slug-onboarding .so-sub{color:var(--lp-muted,#6B6B6B);font-size:14px;margin-bottom:22px;line-height:1.5}
    #slug-onboarding label{display:block;font-size:13px;font-weight:700;color:var(--lp-ink,#fff);margin:0 0 8px}
    #slug-onboarding input{width:100%;padding:13px 14px;border:1px solid var(--lp-line,#222);border-radius:8px;background:var(--lp-paper,#0D0D0D);color:var(--lp-ink,#fff);font-size:15px;outline:none}
    #slug-onboarding input:focus{border-color:var(--lp-safety,#F26B1D)}
    #slug-onboarding .so-field{margin-bottom:16px}
    #slug-onboarding .so-row{display:flex;align-items:center;gap:8px}
    #slug-onboarding .so-suffix{color:var(--lp-muted,#6B6B6B);font-size:14px;white-space:nowrap}
    #slug-onboarding .so-preview{margin-top:10px;font-size:13px;color:var(--lp-muted,#6B6B6B);word-break:break-all}
    #slug-onboarding .so-preview b{color:var(--lp-safety-dark,#F26B1D)}
    #slug-onboarding .so-status{min-height:20px;margin-top:6px;font-size:13px}
    #slug-onboarding .so-status.ok{color:#15803D}
    #slug-onboarding .so-status.bad{color:#B91C1C}
    #slug-onboarding .so-status.wait{color:var(--lp-muted,#6B6B6B)}
    #slug-onboarding .so-actions{display:flex;flex-direction:column;gap:10px;margin-top:18px}
    #slug-onboarding button{width:100%;padding:14px;border-radius:8px;font-size:15px;font-weight:700;cursor:pointer;border:1px solid var(--lp-line,#222);background:transparent;color:var(--lp-ink,#fff)}
    #slug-onboarding button.so-primary{background:var(--lp-safety,#F26B1D);border-color:var(--lp-safety,#F26B1D);color:#fff}
    #slug-onboarding button.so-primary:hover{background:var(--lp-safety-dark,#D9560C)}
    #slug-onboarding button:disabled{opacity:.45;cursor:not-allowed}
    .so-welcome{background:var(--ux-tint-green,#ECFDF5);color:var(--ux-green,#047857);border:1px solid var(--ux-tint-green-line,#A7F3D0);padding:14px;border-radius:8px;font-size:13px;margin-bottom:20px;line-height:1.5}
  `;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function buildOverlay() {
    const el = document.createElement('div');
    el.id = 'slug-onboarding';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'so-title');
    // Somente texto estático aqui: nada vindo do usuário entra por innerHTML.
    el.innerHTML = `
      <div class="so-card">
        <h2 id="so-title">Escolha o endereço da sua empresa</h2>
        <p class="so-sub">Esse será o link de acesso da sua equipe. No teste grátis de 30 dias você pode mudar o endereço; para mantê-lo depois, assine o plano Pro.</p>
        <div class="so-field">
          <label for="so-nome">Nome da empresa</label>
          <input id="so-nome" type="text" maxlength="80" autocomplete="organization">
        </div>
        <div class="so-field">
          <label for="so-slug">Endereço</label>
          <div class="so-row">
            <input id="so-slug" type="text" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false">
            <span class="so-suffix">.obrareal.com</span>
          </div>
          <div class="so-preview">Seu link: https://<b id="so-preview-slug"></b>.obrareal.com</div>
          <div class="so-status" id="so-status" aria-live="polite"></div>
        </div>
        <div class="so-actions">
          <button type="button" class="so-primary" id="so-create" disabled>Criar minha empresa</button>
          <button type="button" id="so-cancel">Cancelar</button>
        </div>
      </div>`;
    return el;
  }

  window.promptSlugOnboarding = function (ctx) {
    const S = window.ObraSlug;
    const db = firebase.database();

    return new Promise((resolve) => {
      injectStyle();
      const overlay = buildOverlay();
      document.body.appendChild(overlay);

      const $ = (id) => overlay.querySelector('#' + id);
      const nomeEl = $('so-nome');
      const slugEl = $('so-slug');
      const previewEl = $('so-preview-slug');
      const statusEl = $('so-status');
      const createBtn = $('so-create');
      const cancelBtn = $('so-cancel');

      let state = 'idle';        // idle | checking | ok | bad
      let slugTouched = false;   // se o usuário mexeu no slug, paramos de sugerir a partir do nome
      let checkSeq = 0;          // descarta respostas de checagens antigas
      let timer = null;
      let busy = false;

      const firstName = (ctx.name && ctx.name !== 'Sem Nome') ? ctx.name : '';
      nomeEl.value = S.cleanCompanyName(firstName ? `${firstName} Engenharia` : 'Minha Empresa');
      const rawSlugParam = ctx.slug || (typeof window !== 'undefined' && window.location
        ? new URLSearchParams(window.location.search || '').get('slug')
        : '');
      const prefillSlug = rawSlugParam ? S.normalizeSlug(rawSlugParam) : '';
      if (prefillSlug) {
        slugEl.value = prefillSlug;
        slugTouched = true;
      } else {
        slugEl.value = S.suggestSlug(nomeEl.value, ctx.email);
      }

      function setStatus(kind, text) {
        statusEl.className = 'so-status ' + kind;
        statusEl.textContent = text;
      }

      function render() {
        previewEl.textContent = slugEl.value || 'suaempresa';
        createBtn.disabled = busy || state !== 'ok';
      }

      async function check() {
        const seq = ++checkSeq;
        const v = S.validateSlug(slugEl.value);
        if (!v.ok) {
          state = 'bad';
          setStatus(slugEl.value ? 'bad' : 'wait', v.error);
          render();
          return;
        }
        state = 'checking';
        setStatus('wait', 'Verificando disponibilidade...');
        render();
        try {
          const taken = await S.isSlugTaken(db, v.slug);
          if (seq !== checkSeq) return;
          state = taken ? 'bad' : 'ok';
          setStatus(taken ? 'bad' : 'ok', taken ? 'Esse endereço já está em uso. Tente outro.' : 'Endereço disponível!');
        } catch (e) {
          if (seq !== checkSeq) return;
          state = 'bad';
          setStatus('bad', 'Não foi possível verificar agora. Tente de novo.');
        }
        render();
      }

      function scheduleCheck() {
        clearTimeout(timer);
        state = 'checking';
        render();
        timer = setTimeout(check, 350);
      }

      function close(result) {
        clearTimeout(timer);
        checkSeq++;
        overlay.remove();
        resolve(result);
      }

      nomeEl.addEventListener('input', () => {
        if (!slugTouched) slugEl.value = S.suggestSlug(nomeEl.value, ctx.email);
        render();
        if (!slugTouched) scheduleCheck();
      });

      slugEl.addEventListener('input', () => {
        slugTouched = true;
        const norm = S.normalizeSlug(slugEl.value);
        if (norm !== slugEl.value) slugEl.value = norm;
        scheduleCheck();
      });

      async function submit() {
        if (busy || state !== 'ok') return;
        busy = true;
        createBtn.textContent = 'Criando...';
        render();
        try {
          const created = await S.createTenantAccount(db, {
            slug: slugEl.value,
            nomeEmpresa: nomeEl.value,
            email: ctx.email,
            uid: ctx.uid,
            nome: ctx.name,
            planoPretendido: ctx.planoPretendido
          });
          close(created);
          return;
        } catch (err) {
          if (err && err.code === 'slug/taken') {
            state = 'bad';
            setStatus('bad', 'Esse endereço acabou de ser usado por outra empresa. Escolha outro.');
          } else if (err && err.code === 'slug/invalid') {
            state = 'bad';
            setStatus('bad', err.message);
          } else {
            console.error('[Slug] Erro ao criar empresa:', err);
            state = 'ok';
            setStatus('bad', 'Não foi possível criar a empresa agora. Tente novamente em instantes.');
          }
        }
        busy = false;
        createBtn.textContent = 'Criar minha empresa';
        render();
      }

      createBtn.addEventListener('click', submit);
      cancelBtn.addEventListener('click', () => { if (!busy) close(null); });
      overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        if (e.key === 'Escape' && !busy) close(null);
      });

      render();
      check();
      slugEl.focus();
    });
  };

  // Demo pública: guarda os nomes informados na landing (só exibição, na sessão).
  // Só vale para o login da demo; sem os parâmetros, limpa nomes de uma visita
  // anterior na mesma aba. `search` é só para testes — no navegador usa a URL.
  function captureDemoParams(search) {
    try {
      if (typeof sessionStorage === 'undefined') return;
      const params = new URLSearchParams(search || window.location.search);
      const email = (params.get('email') || '').trim().toLowerCase();
      if (email !== 'demo@obrareal.com') return;
      const empresa = (params.get('empresa') || '').trim();
      const obra = (params.get('obra') || '').trim();
      if (empresa) sessionStorage.setItem('demoEmpresaNome', empresa.slice(0, 80));
      else sessionStorage.removeItem('demoEmpresaNome');
      if (obra) sessionStorage.setItem('demoObraNome', obra.slice(0, 80));
      else sessionStorage.removeItem('demoObraNome');
    } catch (e) { /* sem sessionStorage: a demo usa os nomes de exemplo */ }
  }
  window.captureDemoParams = captureDemoParams;

  // Chegada no subdomínio recém-criado (produção): avisa e já deixa o e-mail preenchido.
  function showWelcomeIfAny() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('bemvindo') !== '1') return;
    const form = document.getElementById('login-form');
    if (!form) return;

    const email = params.get('email') || '';
    const banner = document.createElement('div');
    banner.className = 'so-welcome';
    banner.textContent = email.trim().toLowerCase() === 'demo@obrareal.com'
      ? 'Demonstração — entre com a senha DemoReal para explorar o painel com dados de exemplo.'
      : 'Empresa criada! Entre com ' + (email || 'o mesmo e-mail do cadastro') + ' para abrir o seu painel.';
    injectStyle();
    form.parentNode.insertBefore(banner, form);

    const emailInput = document.getElementById('auth-email');
    if (emailInput && email) emailInput.value = email;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { captureDemoParams(); showWelcomeIfAny(); });
    } else {
      captureDemoParams();
      showWelcomeIfAny();
    }
  }
})();
