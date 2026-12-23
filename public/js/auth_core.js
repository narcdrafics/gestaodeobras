function showLoginError(message) {
  const errorEl = document.getElementById('login-error');
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.style.display = 'block';
}

function hideLoginError() {
  const errorEl = document.getElementById('login-error');
  if (!errorEl) return;
  errorEl.textContent = '';
  errorEl.style.display = 'none';
}

// O tenant da URL é carregado de forma assíncrona em data_core.js. Sem esperar,
// a validação cross-tenant rodava com CURRENT_TENANT_ID ainda nulo e deixava
// entrar o perfil de outra empresa. Em caso de falha, encerra a sessão.
async function aguardarContextoTenant() {
  const promessa = window.subdomainContextPromise || (typeof subdomainContextPromise !== 'undefined' ? subdomainContextPromise : null);
  if (!promessa) return;
  try {
    await promessa;
  } catch (err) {
    await firebase.auth().signOut().catch(() => { });
    sessionStorage.removeItem('gestaoUser');
    throw err;
  }
}

// Encerra a sessão quando o Super Admin bloqueou a conta (perfil 'bloqueado'
// ou passaporte global marcado). Usado no login e em sessões já abertas.
async function encerrarSessaoBloqueada(mensagem) {
  await firebase.auth().signOut().catch(() => { });
  sessionStorage.removeItem('gestaoUser');
  if (typeof showLoginError === 'function') showLoginError(mensagem);
  else console.warn('[Auth] Sessão bloqueada:', mensagem);
}
window.encerrarSessaoBloqueada = encerrarSessaoBloqueada;

// ================== LOGIN AUTOMÁTICO (CÓDIGO DE USO ÚNICO) ==================
// O cadastro acontece em obrareal.com e a empresa mora em <slug>.obrareal.com
// (outra origem; a sessão do Firebase não atravessa). Antes de redirecionar
// para o subdomínio, o cliente pede ao backend um código de uso único para
// a própria conta; o subdomínio troca o código por um custom token e entra
// direto no painel, sem pedir a senha de novo. Falha aqui não pode travar o
// cadastro: retorna null e o fluxo segue exatamente como antes.
async function mintAutoLoginCode() {
  try {
    const user = firebase.auth().currentUser;
    if (!user) return null;
    const token = await user.getIdToken();
    const resp = await fetch('/api/auth/auto-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({})
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const code = data && data.code ? String(data.code).trim() : '';
    return /^[0-9a-f]{64}$/.test(code) ? code : null;
  } catch (e) {
    console.warn('[Auth] Não foi possível emitir o código de login automático:', e);
    return null;
  }
}

// ================== RECUPERAÇÃO DE SENHA (LOGIN) ==================
function abrirRecuperacaoSenha() {
  hideLoginError();
  const form = document.getElementById('login-form');
  const panel = document.getElementById('recovery-panel');
  if (!form || !panel) return;

  const emailAtual = document.getElementById('auth-email');
  const input = document.getElementById('recovery-email');
  if (input && emailAtual) input.value = emailAtual.value.trim();

  const msg = document.getElementById('recovery-msg');
  if (msg) {
    msg.textContent = '';
    msg.className = 'auth-msg';
    msg.style.display = 'none';
  }

  form.style.display = 'none';
  panel.style.display = 'block';

  const extras = document.getElementById('login-extras');
  if (extras) extras.style.display = 'none';
  const subtitle = document.getElementById('form-subtitle');
  if (subtitle) subtitle.textContent = 'Redefina o acesso à sua conta.';
  if (input) input.focus();
}

function fecharRecuperacaoSenha() {
  const form = document.getElementById('login-form');
  const panel = document.getElementById('recovery-panel');
  if (panel) panel.style.display = 'none';
  if (form) form.style.display = '';
  const extras = document.getElementById('login-extras');
  if (extras) extras.style.display = '';
  const subtitle = document.getElementById('form-subtitle');
  if (subtitle && typeof currentMode !== 'undefined') {
    subtitle.textContent = currentMode === 'signup'
      ? 'Crie sua conta e use grátis por 30 dias, sem cartão. No fim do teste, assine na Kiwify (renovação automática mensal, cancele sem multa) para continuar.'
      : 'Bem-vindo de volta! Faça login para continuar.';
  }
}

function mostrarMensagemRecuperacao(texto, tipo) {
  const msg = document.getElementById('recovery-msg');
  if (!msg) return;
  msg.textContent = texto;
  msg.className = 'auth-msg' + (tipo ? ' ' + tipo : '');
  msg.style.display = 'block';
}

async function enviarLinkRecuperacao() {
  const input = document.getElementById('recovery-email');
  const email = ((input && input.value) || '').trim();
  if (!email) {
    mostrarMensagemRecuperacao('Informe seu e-mail para continuar.', 'error');
    return;
  }

  const btn = document.getElementById('btn-recovery');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }

  try {
    await firebase.auth().sendPasswordResetEmail(email);
    // Mensagem genérica de propósito: não revela se o e-mail está cadastrado.
    mostrarMensagemRecuperacao(
      'Se o e-mail estiver cadastrado, você receberá em instantes um link para definir uma nova senha.',
      'success'
    );
  } catch (error) {
    console.error('[Auth] Falha ao enviar link de recuperação:', error);
    if (error && error.code === 'auth/invalid-email') {
      mostrarMensagemRecuperacao('E-mail inválido. Confira o endereço digitado.', 'error');
    } else {
      mostrarMensagemRecuperacao('Não foi possível enviar o link agora. Tente novamente em alguns instantes.', 'error');
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Enviar link de recuperação'; }
  }
}

// Papel canônico do canteiro. `mestre` fica apenas como alias legado por um
// release, para não quebrar sessões/claims antigos; registros novos usam
// sempre `encarregado`.
const ROLE_ENCARREGADO = 'encarregado';
const ROLE_MESTRE_LEGADO = 'mestre';

function normalizeRole(role) {
  return role === ROLE_MESTRE_LEGADO ? ROLE_ENCARREGADO : (role || 'admin');
}
window.normalizeRole = normalizeRole;

/** Campos de permissão que acompanham a sessão: módulos do RH e escopo
 * de obras de todo role editável (engenheiro/encarregado/comprador/RH). */
function camposRhSessao(dados, role) {
  if (!['engenheiro', 'encarregado', 'comprador', 'rh'].includes(role)) return {};
  return {
    ...(role === 'rh'
      ? { modulosPermitidos: (dados && dados.modulosPermitidos) || null }
      : {}),
    acessoObras: (dados && dados.acessoObras) || 'todas',
    obrasPermitidas: (dados && dados.obrasPermitidas) || []
  };
}
window.camposRhSessao = camposRhSessao;

function normalizeUserRecord(user) {
  const registro = {
    uid: user.uid,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name || user.email,
    role: normalizeRole(user.role)
  };
  // RH carrega as permissões definidas pelo admin na própria sessão.
  return { ...registro, ...camposRhSessao(user, registro.role) };
}

// ================== ACEITE DE TERMOS E PRIVACIDADE (LGPD) ==================
// Versão dos Termos/Privacidade aceita no cadastro. Ao atualizar o texto do
// /legal de forma relevante, suba esta data: o aceite gravado no perfil passa
// a provar qual versão cada usuário aceitou, e quando.
const TERMOS_VERSAO = '2026-12-12';
window.TERMOS_VERSAO = TERMOS_VERSAO;

function aceiteTermosMarcado() {
  const caixa = document.getElementById('auth-aceite-termos');
  return !!(caixa && caixa.checked);
}

// Bloqueia o cadastro sem o aceite explícito (checkbox nunca pré-marcado).
function exigirAceiteTermos() {
  if (aceiteTermosMarcado()) return true;
  showLoginError('Para criar a conta, marque a caixa aceitando os Termos de Uso e a Política de Privacidade.');
  const caixa = document.getElementById('auth-aceite-termos');
  if (caixa && typeof caixa.focus === 'function') caixa.focus();
  return false;
}

// O aceite dado na tela viaja até a criação do perfil (handleAuthSuccess),
// onde é gravado com timestamp do servidor. Sem aceite pendente, nada muda:
// usuários existentes e convidados não são bloqueados retroativamente.
function marcarAceiteTermosPendente() {
  window._aceiteTermosPendente = { versao: TERMOS_VERSAO };
}

function montarRegistroAceite(email, uid) {
  const pendente = window._aceiteTermosPendente;
  if (!pendente) return null;
  const servidor = (typeof firebase !== 'undefined' && firebase.database && firebase.database.ServerValue)
    ? firebase.database.ServerValue.TIMESTAMP
    : Date.now();
  return { versao: pendente.versao, email, uid, aceitoEm: servidor };
}
window.montarRegistroAceite = montarRegistroAceite;

// ================== CONVERSÃO sign_up ==================
// O evento só conta quando a empresa/tenant foi criada. Criar apenas o
// usuário no Auth e cancelar o onboarding não é cadastro concluído.
// Convite e perfil restaurado do passaporte global não passam pelo ramo de
// auto-onboarding e, portanto, não disparam sign_up aqui.
function marcarSignUpPendente(method, uid, email) {
  if (method !== 'email' && method !== 'google') return;
  window._signUpPendente = {
    method,
    uid: uid || null,
    email: email ? String(email).trim().toLowerCase() : null
  };
}

function metodoCadastro(firebaseUser) {
  const pendente = window._signUpPendente;
  const email = firebaseUser && firebaseUser.email
    ? String(firebaseUser.email).trim().toLowerCase()
    : null;
  if (pendente && (!pendente.uid || pendente.uid === firebaseUser.uid) &&
      (!pendente.email || pendente.email === email)) {
    return pendente.method;
  }
  const provedores = (firebaseUser && firebaseUser.providerData) || [];
  if (provedores.some((p) => p && p.providerId === 'google.com')) return 'google';
  if (provedores.some((p) => p && p.providerId === 'password')) return 'email';
  return null;
}

function registrarSignUpAposEmpresa(firebaseUser) {
  if (!firebaseUser || !firebaseUser.uid) return false;
  if (window._signUpEmpresaRegistradaUid === firebaseUser.uid) return false;
  const method = metodoCadastro(firebaseUser);
  if (!method) return false;
  window._signUpEmpresaRegistradaUid = firebaseUser.uid;
  window._signUpPendente = null;
  if (typeof obrTrack === 'function') obrTrack('sign_up', { method });
  return true;
}
window.registrarSignUpAposEmpresa = registrarSignUpAposEmpresa;

// ================== GOOGLE LOGIN ==================
function doGoogleLogin() {
  hideLoginError();
  // Cadastro novo pelo Google também exige o aceite explícito na tela.
  if (window.isSignupProcess) {
    if (!exigirAceiteTermos()) return;
    marcarAceiteTermosPendente();
  }
  // No painel Master o Google também precisa da verificação final de super_admin.
  if (typeof isAdminLoginPage !== 'undefined' && isAdminLoginPage) window._adminLoginGuard = true;
  const provider = new firebase.auth.GoogleAuthProvider();
  firebase.auth().languageCode = 'pt';

  firebase.auth().signInWithPopup(provider).then((result) => {
    if (result.additionalUserInfo && result.additionalUserInfo.isNewUser) {
      marcarSignUpPendente('google', result.user && result.user.uid, result.user && result.user.email);
    }
    handleAuthSuccess(result.user);
  }).catch((err) => {
    window._adminLoginGuard = false;
    handleAuthError(err);
  });
}

// ================== EMAIL LOGIN ==================
function doEmailLogin() {
  hideLoginError();
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  if (!email || !pass) { showLoginError('Preencha E-mail e Senha.'); return; }

  firebase.auth().signInWithEmailAndPassword(email, pass).then((userCredential) => {
    handleAuthSuccess(userCredential.user);
  }).catch((err) => {
    window._adminLoginGuard = false;
    handleAuthError(err);
  });
}

// ================== EMAIL SIGNUP ==================
function doEmailSignup() {
  hideLoginError();
  const name = document.getElementById('auth-name').value.trim();
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  if (!name || !email || !pass) { showLoginError('Preencha Nome, E-mail e Senha.'); return; }
  if (pass.length < 6) { showLoginError('A senha deve ter pelo menos 6 caracteres.'); return; }
  if (!exigirAceiteTermos()) return;
  marcarAceiteTermosPendente();
  marcarSignUpPendente('email', null, email);

  firebase.auth().createUserWithEmailAndPassword(email, pass).then((userCredential) => {
    // Optionally set display name if needed using Profile Update
    userCredential.user.updateProfile({ displayName: name }).finally(() => {
      handleAuthSuccess(userCredential.user, name);
    });
  }).catch((err) => {
    window._signUpPendente = null;
    handleAuthError(err);
  });
}

// ================== CENTRAL AUTH HANDLER ==================
// O SDK 8 antigo devolve `auth/internal-error` com o JSON cru do Identity Toolkit
// quando o backend responde INVALID_LOGIN_CREDENTIALS. Não mostrar esse payload
// ao usuário (vaza detalhe do backend e parece "servidor quebrado").
function isInvalidCredentialsError(error) {
  const code = String((error && error.code) || '');
  if (['auth/wrong-password', 'auth/user-not-found', 'auth/invalid-credential',
    'auth/invalid-login-credentials'].includes(code)) return true;
  if (code !== 'auth/internal-error') return false;
  const detalhes = [
    error && error.message,
    error && error.customData && error.customData.message,
    error && error._baseMessage
  ].filter(Boolean).join(' ');
  return /INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/i.test(detalhes);
}

function handleAuthError(error) {
  console.error(error);
  if (error.code === 'auth/popup-closed-by-user') return;
  if (isInvalidCredentialsError(error)) {
    showLoginError('Credenciais inválidas. Tente novamente.');
  } else if (error.code === 'auth/email-already-in-use') {
    showLoginError('Este e-mail já está cadastrado. Alterne para a aba "Entrar" e faça login.');
  } else {
    showLoginError(error.message || 'Falha de comunicação com o servidor de autenticação.');
  }
}

// Primeira leitura do perfil pode chegar ao RTDB antes de o token de ID
// recém-criado estar anexado à conexão (permission_denied transitório).
// Aguarda 1,5 s e tenta uma única vez; se falhar de novo, o erro é lançado
// como antes (o "Erro Crítico" fica só para falha persistente).
async function lerPerfilComRetry(profileRef) {
  try {
    return await profileRef.once('value');
  } catch (err) {
    const negado = err && (err.code === 'PERMISSION_DENIED' || /permission_denied/i.test(err.message || ''));
    if (!negado) throw err;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return profileRef.once('value');
  }
}

async function handleAuthSuccess(firebaseUser, fallbackName) {
  const extractedEmail = firebaseUser.email || (firebaseUser.providerData && firebaseUser.providerData[0] && firebaseUser.providerData[0].email);
  const email = (extractedEmail || '').trim().toLowerCase();
  const uid = firebaseUser.uid;
  if (!email) { showLoginError('Google falhou em fornecer seu E-mail. Tente fazer login usando "E-mail e Senha" normais ou troque de conta Google.'); return; }

  try {
    // Aguarda a identificação do tenant antes de validar o acesso.
    try {
      await aguardarContextoTenant();
    } catch (err) {
      console.warn('[Auth] Contexto do tenant indisponível no login:', err);
      showLoginError('Não foi possível identificar a empresa deste endereço. Confira a URL e tente novamente.');
      return;
    }

    console.log('[AuthTrace] 1. Buscando perfil:', uid);
    const profileRef = firebase.database().ref(`profiles/${uid}`);
    const snapshot = await lerPerfilComRetry(profileRef);
    console.log('[AuthTrace] Perfil retornado:', snapshot.val());
    let userProfile = snapshot.val();
    let newTenantSlug = null; // preenchido quando este login acabou de criar uma empresa

    const sanitizedEmail = email.replace(/\./g, ',');
    
    // BUSCA USUÁRIO GLOBAL MASTER (Compradores provindos do Webhook Onboarding)
    console.log('[AuthTrace] 2. Buscando Master User para:', sanitizedEmail);
    let globalData = null;
    try {
      const globalSnap = await firebase.database().ref(`users/${sanitizedEmail}`).once('value');
      globalData = globalSnap.val();
    } catch (eGlobal) {
      console.warn('[AuthTrace] Aviso ao buscar nó users (prosseguindo com perfil local):', eGlobal);
    }

    console.log('[AuthTrace] 3. Buscando convite para:', sanitizedEmail);
    // BUSCA CONVITE PENDENTE (SaaS Operários/Engenheiros)
    let inviteData = null;
    try {
      const inviteSnap = await firebase.database().ref(`invites/${sanitizedEmail}`).once('value');
      inviteData = inviteSnap.val();
      console.log('[AuthTrace] Convite retornado:', inviteData);
    } catch (eInvite) {
      console.warn('[AuthTrace] Aviso ao buscar nó invites:', eInvite);
    }

    const Name = firebaseUser.displayName || fallbackName || 'Sem Nome';

    if (globalData) {
      // PERFIL RESTAURADO: Se o usuário existe no Master DB, garantimos que o perfil exista (Self-Healing)
      const isSuper = globalData.role === 'super_admin';
      userProfile = {
        uid,
        email,
        name: userProfile?.name || globalData.nome || Name,
        // Para novos perfis criados pelo cliente, usamos 'admin' para respeitar a regra do banco (que proíbe cliente de auto-conceder super_admin).
        // A Cloud Function syncCustomClaims promove imediatamente para 'super_admin' e concede as Custom Claims.
        role: (snapshot.exists() && isSuper) ? 'super_admin' : (isSuper ? 'admin' : (globalData.role || 'admin')),
        tenantId: isSuper ? 'MASTER_SYSTEM' : (globalData.tenantId || userProfile?.tenantId),
        ...camposRhSessao({ ...globalData, ...(snapshot.val() || {}) },
          normalizeRole(globalData.role || userProfile?.role))
      };
      const aceiteRestaurado = montarRegistroAceite(email, uid);
      if (!snapshot.exists()) {
        await profileRef.set({ ...userProfile, status: 'ativo', ...(aceiteRestaurado ? { aceiteTermos: aceiteRestaurado } : {}) });
      } else if (aceiteRestaurado && !(snapshot.val() || {}).aceiteTermos) {
        await profileRef.update({ aceiteTermos: aceiteRestaurado })
          .catch((err) => console.warn('Aviso ao registrar aceite de termos:', err));
      } else {
        // Apenas campos pessoais: cargo/tenant/status são gravados pelo servidor.
        // O syncCustomClaims promove perfis autorizados via super_admins/<uid>.
        await profileRef.update({ name: userProfile.name })
          .catch((err) => console.warn('Aviso ao atualizar perfil:', err));
      }
      console.log('[AuthTrace] Perfil restaurado via Master DB. Tenant:', userProfile.tenantId);
      
    } else if (inviteData) {
      // Aceita Convite Simples: Vincula à empresa que o convidou
      userProfile = {
        uid,
        email,
        // O nome vem do convite quando a conta já existia no Auth (mantemos a
        // senha atual, então o displayName antigo não pode sobrescrevê-lo).
        name: userProfile?.name || inviteData.name || Name,
        role: inviteData.role || userProfile?.role || 'engenheiro',
        tenantId: inviteData.tenantId,
        ...camposRhSessao(inviteData, normalizeRole(inviteData.role || userProfile?.role))
      };
      // Update não-destrutivo: role/status só vêm do servidor. Na criação do
      // perfil o cargo do convite é aceito; depois, alterações passam pela API.
      const aceiteConvite = montarRegistroAceite(email, uid);
      await profileRef.update(snapshot.exists()
        ? { name: userProfile.name, ...(aceiteConvite && !(snapshot.val() || {}).aceiteTermos ? { aceiteTermos: aceiteConvite } : {}) }
        : { ...userProfile, status: 'ativo', ...(aceiteConvite ? { aceiteTermos: aceiteConvite } : {}) });
      // Remove convite após uso
      await firebase.database().ref(`invites/${sanitizedEmail}`).remove();
      console.log('[AuthTrace] Perfil processado via Convite. Tenant:', userProfile.tenantId);
    } else if (!userProfile && !window._adminLoginGuard && (typeof window.isSignupProcess !== 'undefined' || isLoginPage)) {
      // AUTO-ONBOARDING / FREE TRIAL (Self Serve): o próprio usuário escolhe o slug da empresa.
      // A criação (tenant + nó público + passaporte global) é uma única escrita atômica feita por
      // ObraSlug.createTenantAccount; é ela que faz a empresa aparecer no painel do Master.
      if (CURRENT_TENANT_ID) {
        // Já estamos no endereço de uma empresa: não cria outra empresa a partir daqui.
        await firebase.auth().signOut();
        sessionStorage.removeItem('gestaoUser');
        showLoginError('Esta conta não pertence a esta empresa. Para criar a sua própria empresa, acesse obrareal.com.');
        return;
      }
      if (typeof window.promptSlugOnboarding !== 'function' || !window.ObraSlug) {
        await firebase.auth().signOut();
        sessionStorage.removeItem('gestaoUser');
        showLoginError('Não foi possível iniciar o cadastro da empresa. Recarregue a página e tente de novo.');
        return;
      }

      console.log('[AuthTrace] Novo usuário detectado no fluxo de cadastro. Solicitando o slug da empresa.');
      const paramsCadastro = new URLSearchParams(window.location.search || '');
      const slugLanding = paramsCadastro.get('slug') || '';
      // Plano escolhido na landing ("Assinar Pro"): vira só intenção
      // registrada no tenant. O cadastro (e-mail ou Google) nasce em trial
      // de 30 dias, sem cartão e sem checkout; cobrar só depois do teste,
      // quando a pessoa assinar na Kiwify dentro do app.
      const planoLanding = (paramsCadastro.get('plano') || '').trim();
      const infoPlano = planoLanding && typeof window.resolveCheckoutPlan === 'function'
        ? window.resolveCheckoutPlan(planoLanding)
        : null;
      const planoPretendido = infoPlano ? infoPlano.planoBase : (planoLanding || null);
      const onboarding = await window.promptSlugOnboarding({ uid, email, name: Name, slug: slugLanding, planoPretendido });
      if (!onboarding) {
        // Usuário cancelou a escolha do slug: encerra a sessão, nada foi criado.
        await firebase.auth().signOut();
        sessionStorage.removeItem('gestaoUser');
        return;
      }

      // A empresa já foi criada pelo onboarding: este é o ponto de conversão.
      // Se a gravação do perfil falhar depois, o próximo login restaura o
      // acesso sem duplicar o evento nesta sessão.
      newTenantSlug = onboarding.slug;
      registrarSignUpAposEmpresa(firebaseUser);

      // Conecta o usuário à empresa recém-criada
      userProfile = {
        uid,
        email,
        name: Name,
        role: 'admin',
        tenantId: onboarding.slug
      };
      const aceiteCadastro = montarRegistroAceite(email, uid);
      try {
        await profileRef.set({ ...userProfile, status: 'ativo', ...(aceiteCadastro ? { aceiteTermos: aceiteCadastro } : {}) });
      } catch (err) {
        // A empresa já existe e o passaporte global (users/<email>) também: no próximo login
        // o ramo "perfil restaurado" refaz o perfil sozinho.
        console.error('[AuthTrace] Empresa criada, mas o perfil não foi gravado:', err);
        await firebase.auth().signOut();
        sessionStorage.removeItem('gestaoUser');
        showLoginError('Sua empresa foi criada, mas não foi possível concluir o acesso. Entre novamente para finalizar.');
        return;
      }
      console.log('[AuthTrace] Empresa criada. Slug:', newTenantSlug);
    }

    // Aceite já gravado (ou inexistente): limpa o pendente desta tela.
    window._aceiteTermosPendente = null;

    // Força uma atualização no perfil para disparar a Cloud Function 'syncCustomClaims'
    // Isso garante que usuários antigos recebam suas Custom Claims corretamente.
    // Importante: apenas `lastLogin` é escrito. Reescrever role/tenantId aqui desfaria
    // a trava de assentos aplicada pelo servidor (perfil 'pendente').
    if (userProfile && uid) {
      userProfile.lastLogin = Date.now();
      await profileRef.update({ lastLogin: userProfile.lastLogin }).catch(e => console.warn('Falha no touch do perfil:', e));
    }

    // 2.5 Bloqueio de assento: perfil criado além do limite do plano
    const perfilAtual = (await profileRef.once('value')).val() || {};
    if (perfilAtual.status === 'pendente') {
      await firebase.auth().signOut();
      sessionStorage.removeItem('gestaoUser');
      showLoginError('Limite de usuários do plano atingido. Peça ao administrador da empresa para liberar uma vaga ou fazer upgrade.');
      return;
    }

    // 2.6 Bloqueio determinado pelo Super Admin (também vale para o passaporte
    // global quando a conta ainda não tem UID no Auth).
    if (globalData && globalData.bloqueado) {
      await encerrarSessaoBloqueada('Esta conta foi bloqueada pelo administrador da plataforma.');
      return;
    }
    if (perfilAtual.status === 'bloqueado') {
      await encerrarSessaoBloqueada('Esta conta foi bloqueada pelo administrador da plataforma.');
      return;
    }

    // Conta autenticada sem perfil/convite/passaporte não tem acesso cadastrado.
    // Sem este guard o código abaixo lançava TypeError e deixava a sessão aberta.
    if (!userProfile) {
      window._adminLoginGuard = false;
      await firebase.auth().signOut();
      sessionStorage.removeItem('gestaoUser');
      showLoginError(window.location.pathname.includes('admin-login')
        ? 'Este e-mail não possui autorização de Super Admin. Solicite acesso ao proprietário do sistema.'
        : 'Esta conta não possui acesso cadastrado. Solicite um convite ao administrador da empresa.');
      return;
    }

    // 3. Validação Cross-Tenant (Segurança SaaS)
    if (CURRENT_TENANT_ID && userProfile.tenantId !== CURRENT_TENANT_ID && userProfile.role !== 'super_admin') {
      await firebase.auth().signOut();
      sessionStorage.removeItem('gestaoUser');
      showLoginError('Esta conta não tem acesso a esta empresa/subdomínio.');
      return;
    }

    // 4. Login com Sucesso
    if (userProfile.role === 'pendente') {
      await firebase.auth().signOut();
      showLoginError(`Sua conta (${email}) aguarda aprovação do administrador.`);
      return;
    }

    // 4.0 Trial real de 30 dias antes de cobrar (decisão de 14/12/2026):
    // quem clicou em "Assinar <plano>" ou "Testar grátis" acabou de criar a
    // conta em free_trial (trialExpiracao = hoje + 30 dias, em slug.js) e
    // entra direto no painel — sem cartão, sem checkout e sem cobrança hoje.
    // O plano escolhido ficou gravado como planoPretendido no tenant para a
    // tela de assinatura oferecer esse plano no fim do teste; a cobrança só
    // começa quando a pessoa assinar na Kiwify dentro do app
    // (Administração/billing). Fim do trial sem assinar mantém o
    // comportamento de functions/billing.js (somente leitura, depois bloqueio).

    // 4.1 Empresa recém-criada em produção: o slug passa a ser o endereço (slug.obrareal.com).
    // Subdomínio é outra origem e a sessão do Firebase não acompanha, então o acesso continua
    // lá, no login do novo endereço, com o e-mail já preenchido.
    if (newTenantSlug && window.ObraSlug.isCrossOrigin(newTenantSlug, window.location)) {
      // Emite o código ANTES de encerrar a sessão (ele precisa do ID token).
      const codigoAutoLogin = await mintAutoLoginCode();
      await firebase.auth().signOut();
      sessionStorage.removeItem('gestaoUser');
      window.location.href = window.ObraSlug.buildWelcomeUrl(newTenantSlug, email, window.location, codigoAutoLogin);
      return;
    }

    // 5. Inicializa o Banco de Dados do Tenant Específico
    sessionStorage.setItem('gestaoUser', JSON.stringify(userProfile));
    if (typeof initDB === 'function') initDB(userProfile.tenantId);

    // 6. Garante que as Custom Claims foram propagadas pelo backend antes de liberar o app (Evita Permission Denied no Storage)
    console.log('[AuthTrace] Aguardando propagação das Custom Claims...');
    let claimsProntas = false;
    for (let i = 0; i < 6; i++) {
      const tokenResult = await firebase.auth().currentUser.getIdTokenResult(true);
      if (tokenResult.claims && (tokenResult.claims.tenantId === userProfile.tenantId || tokenResult.claims.role === 'super_admin')) {
        claimsProntas = true;
        if (tokenResult.claims.role === 'super_admin') {
          userProfile.role = 'super_admin';
          userProfile.tenantId = 'MASTER_SYSTEM';
          sessionStorage.setItem('gestaoUser', JSON.stringify(userProfile));
        }
        console.log('[AuthTrace] Custom Claims confirmadas!');
        break;
      }
      console.log(`[AuthTrace] Aguardando claims... tentativa ${i + 1}/6`);
      await new Promise(resolve => setTimeout(resolve, 1500));
    }

    if (!claimsProntas) {
      console.warn('[AuthTrace] Timeout aguardando claims. A primeira escrita no Storage pode falhar.');
    }

    // O "Primeiro Acesso" do painel Master não pode consultar users/<email>
    // sem autenticação. A decisão final é pelas claims já sincronizadas.
    if (window._adminLoginGuard) {
      window._adminLoginGuard = false;
      if (userProfile.role !== 'super_admin') {
        await firebase.auth().signOut();
        sessionStorage.removeItem('gestaoUser');
        const msg = 'Este e-mail não possui autorização de Super Admin. Solicite acesso ao proprietário do sistema.';
        if (typeof showLoginError === 'function') showLoginError(msg);
        else console.warn(msg);
        return;
      }
    }

    window.location.href = newTenantSlug
      ? window.ObraSlug.buildTenantUrl(newTenantSlug, window.location, 'app')
      : 'app';

  } catch (error) {
    window._adminLoginGuard = false;
    window.__trocaCodigoAutoLogin = false;
    console.error('Erro SaaS Auth:', error);
    showLoginError('Erro Crítico: ' + (error.message || error) + ' | Tente novamente.');
  }
}

function doLogout() {
  console.log('[Auth] doLogout disparado. Verificando estado da sessão...');
  const userStr = sessionStorage.getItem('gestaoUser');
  let redirectUrl = 'login';

  if (userStr) {
    const user = JSON.parse(userStr);
    if (user.role === 'super_admin') {
      redirectUrl = 'admin-login';
    }
  }

  firebase.auth().signOut().finally(() => {
    sessionStorage.removeItem('gestaoUser');
    window.location.href = redirectUrl;
  });
}

let _isAuthListenerActive = false;
let _profileStatusWatchUid = null;
let _profileStatusRef = null;

// Observa o status do perfil enquanto a sessão está aberta: um bloqueio feito
// pelo Super Admin derruba a sessão imediatamente, sem depender de recarregar.
function observarStatusPerfil(user) {
  if (_profileStatusRef && (!user || _profileStatusWatchUid !== user.uid)) {
    _profileStatusRef.off('value');
    _profileStatusRef = null;
    _profileStatusWatchUid = null;
  }
  if (!user || _profileStatusWatchUid === user.uid) return;

  _profileStatusWatchUid = user.uid;
  _profileStatusRef = firebase.database().ref(`profiles/${user.uid}/status`);
  _profileStatusRef.on('value', (snap) => {
    if (snap.val() !== 'bloqueado') return;
    firebase.auth().signOut().catch(() => { });
    sessionStorage.removeItem('gestaoUser');
    if (!isLoginPage && !isAdminLoginPage) {
      alert('Sua conta foi bloqueada pelo administrador da plataforma.');
      window.location.href = 'login';
    }
  }, (err) => console.warn('[Auth] Não foi possível observar status do perfil:', err));
}

// Volta automática do /login para o /app quando o usuário já está autenticado
// (é o que acontece ao apertar Voltar dentro do painel). Não redireciona
// durante o cadastro (?mode=signup / isSignupProcess) nem durante a troca do
// código de auto-login (?code=): nos dois casos um fluxo de autenticação está
// em andamento e o redirecionamento o interromperia no meio.
function podeVoltarParaApp() {
  if (window.isSignupProcess === true) return false;
  if (window.__trocaCodigoAutoLogin === true) return false;
  try {
    const params = new URLSearchParams(window.location.search || '');
    if (params.get('mode') === 'signup') return false;
    if (params.get('code')) return false;
  } catch (e) { /* sem acesso à query; segue sem o guard de query */ }
  return true;
}

function checkAuth() {
  if (_isAuthListenerActive) return;
  _isAuthListenerActive = true;
  console.log('[Auth] Inicializando listener único.');

  firebase.auth().onAuthStateChanged(async (user) => {
    // SaaS: Aguarda o contexto de subdomínio ser carregado (se houver) para evitar race conditions
    try {
      await aguardarContextoTenant();
    } catch (err) {
      console.warn('[Auth] Sessão encerrada: contexto do tenant indisponível.', err);
      return;
    }

    observarStatusPerfil(user);

    if (user) {
      const userStr = sessionStorage.getItem('gestaoUser');
      if (userStr && userStr !== 'undefined') {
        let sessionUser = JSON.parse(userStr);

        if (sessionUser.status === 'bloqueado') {
          await encerrarSessaoBloqueada('Esta conta foi bloqueada pelo administrador da plataforma.');
          return;
        }

        if (CURRENT_TENANT_ID && sessionUser.tenantId !== CURRENT_TENANT_ID && sessionUser.role !== 'super_admin') {
          const msg = `[Auth] Sessão inválida. Empresa da Sessão (${sessionUser.tenantId}) diferente da Empresa da URL (${CURRENT_TENANT_ID}).`;
          alert(msg);
          doLogout();
          return;
        }

        if (typeof initDB === 'function' && sessionUser.tenantId) {
          initDB(sessionUser.tenantId);
        }
        if (isLoginPage || isAdminLoginPage) {
          // Usuário já autenticado caiu no /login (ex.: botão Voltar): volta
          // para o /app. replace() não empilha outra entrada no histórico.
          if (podeVoltarParaApp()) window.location.replace('app');
        } else {
          applyAccessControl(sessionUser);
        }
        return;
      }

      // NO sessionStorage BUT VALID FIREBASE AUTO-SSO TOKEN EXISTS
      // We must reconstruct the session from RTDB:
      try {
        const profileSnap = await firebase.database().ref(`profiles/${user.uid}`).once('value');
        const userProfile = profileSnap.val();
        if (userProfile) {
          if (userProfile.status === 'bloqueado') {
            await encerrarSessaoBloqueada('Esta conta foi bloqueada pelo administrador da plataforma.');
            return;
          }
          if (CURRENT_TENANT_ID && userProfile.tenantId !== CURRENT_TENANT_ID && userProfile.role !== 'super_admin') {
            alert(`[Auth] Reidratação falhou: Empresa incompatível.\nPerfil: ${userProfile.tenantId}\nDetectado URL: ${CURRENT_TENANT_ID}`);
            await firebase.auth().signOut();
            doLogout();
            return;
          }
          sessionStorage.setItem('gestaoUser', JSON.stringify(userProfile));
          if (isLoginPage || isAdminLoginPage) {
            // Não devolve para o /app aqui: a sessão foi restaurada do perfil
            // e um fluxo de login (handleAuthSuccess) pode estar em andamento
            // — ele conclui o fluxo, inclusive a espera das Custom Claims.
            // O retorno automático acontece pelo ramo da sessão local acima.
          } else {
            if (typeof initDB === 'function' && userProfile.tenantId) { initDB(userProfile.tenantId); }
            applyAccessControl(userProfile);
          }
          return;
        }
      } catch (e) {
        console.error('Falha ao reidratar a sessão:', e);
      }

      // Se falhar tudo:
      if (!isLoginPage && !isAdminLoginPage) {
        alert('[Auth] Falha crítica na reidratação da sessão. O sistema não encontrou seu perfil ou tenant vinculado.');
        window.location.href = 'login';
      }
      return;
    }

    const prevUser = sessionStorage.getItem('gestaoUser');
    sessionStorage.removeItem('gestaoUser');

    if (!isLoginPage && !isAdminLoginPage) {
      let redirectUrl = 'login';
      if (prevUser) {
        try {
          const u = JSON.parse(prevUser);
          if (u.role === 'super_admin') redirectUrl = 'admin-login';
        } catch (e) { }
      }
      window.location.href = redirectUrl;
    }
  });
}

// SaaS: Variável para impedir múltiplas inicializações
let checkAuthInitialized = false;

function safeCheckAuth() {
  if (checkAuthInitialized) return;
  checkAuthInitialized = true;
  checkAuth();
}

// SaaS: Dispara verificação automática no /app (proteção de rota) e nas telas
// de login: sem o listener no /login, um usuário autenticado que cai nele
// (ex.: botão Voltar dentro do painel) fica parado no formulário em vez de
// voltar para o /app. O redirecionamento em si é guardado por
// podeVoltarParaApp() — não interrompe cadastro nem auto-login.
const currPath = window.location.pathname;
const isApp = /\/app(?:\.html)?$/i.test(currPath);
const isIndex = /\/index(?:\.html)?$/i.test(currPath) || /\/$/i.test(currPath);
const isLoginPage = /\/login(?:\.html)?$/i.test(currPath);
const isAdminLoginPage = /\/admin-login(?:\.html)?$/i.test(currPath);

if (isApp || isLoginPage || isAdminLoginPage) {
  if (typeof firebase !== 'undefined' && firebase.apps.length > 0) {
    safeCheckAuth();
  } else {
    window.addEventListener('load', () => safeCheckAuth());
  }
}

function applyAccessControl(user) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setRestrictions(user), { once: true });
  } else {
    setRestrictions(user);
  }
}

/**
 * Menu derivado da matriz de permissões sincronizada (DB.config).
 * Sem config, vale o menu de hoje (menuPadrao do catálogo) — com as
 * correções: engenheiro vê Presença e comprador não vê todas as páginas.
 * RH com override por usuário segue o override. Reaplicado a cada
 * firebaseSync: revogar/conceder reflete sem novo login.
 */
function aplicarMenuPermissoes(user) {
  const catalogo = window.PERMISSOES_ROLES;
  if (!catalogo || !user) return;
  const role = normalizeRole(user.role);
  if (role === 'admin' || role === 'super_admin' || role === 'pendente') return;
  if (!catalogo.ROLES_EDITAVEIS.includes(role)) return;
  const config = (typeof DB !== 'undefined' && DB && DB.config
    && DB.config.permissoesRoles) || null;
  const modulosRh = role === 'rh' && user.modulosPermitidos
    && typeof user.modulosPermitidos === 'object'
    ? user.modulosPermitidos : null;
  catalogo.MODULOS.forEach(modulo => {
    const visivel = catalogo.menuVisivel(role, modulo.id, { config, modulosRh });
    modulo.paginas.forEach(pagina => {
      const nav = document.querySelector(`.nav-item[onclick="showPage('${pagina}')"]`);
      if (!nav) return;
      if (visivel) {
        delete nav.dataset.hiddenByRole;
        // Grupos do menu começam recolhidos (display:none no HTML); quem
        // abre é o toggleGroup. Só o item de Aprovações, fora de grupo,
        // precisa voltar a aparecer aqui.
        if (pagina === 'aprovacoes' || pagina === 'presenca') nav.style.display = '';
      } else {
        nav.dataset.hiddenByRole = '1';
        nav.style.display = 'none';
      }
    });
  });
}
window.aplicarMenuPermissoes = aplicarMenuPermissoes;

window.addEventListener('firebaseSync', () => {
  try {
    const sessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
    if (sessao && sessao.role) aplicarMenuPermissoes(sessao);
  } catch (e) { /* sessão ilegível: menu fica como está */ }
});

function setRestrictions(user) {
  const headerRight = document.querySelector('.header-right');
  const headerDate = document.querySelector('.header-date');

  if (headerRight && !document.getElementById('btn-logout')) {
    const logoutBtn = document.createElement('button');
    logoutBtn.id = 'btn-logout';
    logoutBtn.className = 'btn btn-secondary btn-sm header-logout-btn';
    logoutBtn.innerHTML = '<span class="material-symbols-outlined logout-icon md-18">logout</span><span class="logout-text" style="margin-left:4px;">Sair</span>';
    logoutBtn.title = 'Sair do Sistema';
    logoutBtn.onclick = doLogout;

    const userNameSpan = document.createElement('span');
    userNameSpan.id = 'active-user-badge';
    userNameSpan.className = 'active-user-badge';
    // Nome de quem esta logado, visivel tambem no smartphone (o CSS mobile
    // mostra so icone + nome, com reticencias; o papel fica no desktop e no
    // title). Sem nome cadastrado cai para e-mail/username e, em ultimo caso,
    // "Usuario" — nunca "undefined". Nome via textContent: sem HTML injetado.
    const nomeUsuario = String(user.name || user.email || user.username || '').trim() || 'Usuário';
    const papelUsuario = String(user.role || 'admin').toUpperCase();
    userNameSpan.title = `${nomeUsuario} (${papelUsuario})`;
    const iconeUsuario = document.createElement('span');
    iconeUsuario.className = 'material-symbols-outlined md-16 active-user-icon';
    iconeUsuario.textContent = 'account_circle';
    const nomeSpan = document.createElement('span');
    nomeSpan.className = 'active-user-name';
    nomeSpan.textContent = nomeUsuario;
    const papelSpan = document.createElement('span');
    papelSpan.className = 'active-user-role';
    papelSpan.textContent = `(${papelUsuario})`;
    userNameSpan.append(iconeUsuario, nomeSpan, papelSpan);

    // Adiciona o nome antes da data, e o botão sair por último
    if (headerDate) {
      headerRight.insertBefore(userNameSpan, headerDate);
    } else {
      headerRight.prepend(userNameSpan);
    }
    headerRight.appendChild(logoutBtn);
  }

  const role = normalizeRole(user.role);
  aplicarMenuPermissoes(user);

  if (role === 'admin' || role === 'super_admin') {
    document.querySelectorAll('.admin-only').forEach(el => el.style.display = '');
  }
  if (role === 'super_admin') {
    document.querySelectorAll('.super-admin-only').forEach(el => el.style.display = '');
    
    // ISOLAR SUPER ADMIN (Oculta abas de empresas: Obras, Dashboard, Financeiro, etc.)
    document.querySelectorAll('.nav-item').forEach(el => {
      if (!el.classList.contains('super-admin-only') && !el.getAttribute('onclick')?.includes('doLogout')) {
        el.dataset.hiddenByRole = '1';
        el.style.display = 'none';
      }
    });
    document.querySelectorAll('.nav-section').forEach(el => {
      if (!el.classList.contains('super-admin-only') && el.innerText !== 'Acesso') {
        el.style.display = 'none';
      }
    });
  }

  if (role === ROLE_ENCARREGADO) {
    const impBtn = document.getElementById('import-file');
    if (impBtn?.parentElement) impBtn.parentElement.style.display = 'none';
  }

  // SaaS: Carrega página inicial automaticamente após aplicar restrições
  // (aguarda o primeiro sync de dados para não pintar o painel zerado).
  carregarPaginaInicial();
}

// Timeout do gate de primeiro sync: nunca trava a tela se a nuvem não responder.
const DB_READY_TIMEOUT_MS = 5000;

// Aguarda o primeiro sync de dados (data_core.js) — ou o timeout. Falha aqui
// não pode travar o login: renderiza com o que houver.
async function aguardarPrimeiroSync() {
  const pronto = (typeof window !== 'undefined' && window.dbReadyPromise) || Promise.resolve();
  const timeout = new Promise((resolve) => setTimeout(resolve, DB_READY_TIMEOUT_MS));
  try {
    await Promise.race([pronto, timeout]);
  } catch (e) {
    console.warn('[Auth] Primeiro sync indisponível, seguindo sem aguardar:', e);
  }
}

// Carrega a página inicial após aplicar restrições. Primeiro load pós-login:
// o DB ainda pode estar vazio (o primeiro evento do RTDB chega depois do
// login), então aguarda o primeiro sync para o painel não pintar zerado. O
// re-render do listener firebaseSync continua como backstop.
async function carregarPaginaInicial() {
  const mainEl = document.getElementById("conteudo-principal");
  // Verifica se não há uma página ativa injetada
  if (!mainEl || mainEl.querySelector('.page') || typeof showPage !== 'function') return;

  const userStr = sessionStorage.getItem('gestaoUser');
  const activeUser = userStr ? JSON.parse(userStr) : {};
  let destino = activeUser.role === 'super_admin'
    ? 'super_admin'
    : (normalizeRole(activeUser.role) === ROLE_ENCARREGADO ? 'hoje' : 'dashboard');
  // Deep link / Voltar: se a URL já traz uma tela válida (#/obras), abre ela
  // em vez da tela padrão do cargo.
  try {
    const hash = (window.location.hash || '').match(/^#\/([\w-]+)/);
    if (hash && typeof window.paginaAppValida === 'function' && window.paginaAppValida(hash[1])) destino = hash[1];
  } catch (e) { /* mantém o destino padrão */ }

  // Preserva o banner de cobrança (mesma regra de showPage) enquanto mostra o loading.
  const bannerNode = mainEl.querySelector('#billing-banner-container');
  const bannerHtml = bannerNode ? bannerNode.outerHTML : '';
  mainEl.innerHTML = `${bannerHtml}<div style="padding:30px;text-align:center;color:var(--text3)">Carregando seus dados...</div>`;

  try {
    await aguardarPrimeiroSync();
  } catch (e) {
    console.warn('[Auth] Falha ao aguardar primeiro sync, abrindo painel:', e);
  }
  showPage(destino, { substituir: true });
}

window.addEventListener('firebaseSync', (e) => {
  const db = e.detail;
  const cp = window.location.pathname;
  if (/\/login(?:\.html)?$/i.test(cp) || /\/admin-login(?:\.html)?$/i.test(cp)) return;

  const userStr = sessionStorage.getItem('gestaoUser');
  if (!userStr || !db || !Array.isArray(db.usuarios)) return;

  const activeUser = JSON.parse(userStr);
  
  // EXCEÇÃO: Super Admins e Admins do Tenant podem não estar na lista local (ex: adicionados via painel master)
  if (activeUser.role === 'super_admin' || activeUser.role === 'admin') return;

  const stillExists = db.usuarios.find(u => (u.email || '').trim().toLowerCase() === (activeUser.email || '').trim().toLowerCase());

  if (!stillExists) {
    const dbHasGoogleUsers = db.usuarios.some(u => u && u.email);
    if (!dbHasGoogleUsers) {
      db.usuarios = [activeUser];
      if (typeof DB !== 'undefined') DB.usuarios = db.usuarios;
    } else {
      // Período de carência: espera 3 segundos para garantir que o checkAuth terminou de atualizar o cargo
      setTimeout(() => {
        const freshUserStr = sessionStorage.getItem('gestaoUser');
        if (freshUserStr) {
          const freshUser = JSON.parse(freshUserStr);
          if (freshUser.role === 'admin' || freshUser.role === 'super_admin') {
            console.log('[Sentinel] Acesso mantido via cargo Administrativo detectado após carência.');
            return;
          }
        }
        alert(`[Sentinel] O usuário ${activeUser.email} (Cargo: ${activeUser.role}) não foi encontrado na lista de usuários autorizados desta empresa. Se você é o dono da conta, adicione este e-mail na aba Administração.`);
        doLogout();
      }, 3000);
    }
    return;
  }

  if (normalizeRole(stillExists.role) !== normalizeRole(activeUser.role)) {
    alert(`[Sentinel] Alteração de cargo detectada no banco de dados.\nLocal: ${activeUser.role} -> DB: ${stillExists.role}.\nEfetuando logout para atualizar permissões.`);
    doLogout();
    return;
  }

  if (stillExists.name !== activeUser.name) {
    sessionStorage.setItem('gestaoUser', JSON.stringify(normalizeUserRecord(stillExists)));
  }
});

// SaaS: Define uma forma segura de inicializar, impedindo duplicidade de listeners
window.safeCheckAuth = checkAuth;

// ================== LOGIN AUTOMÁTICO NO SUBDOMÍNIO (?code=) ==================
// Chegada no login do subdomínio com o código de uso único emitido no cadastro:
// troca o código por um custom token e entra direto no painel, sem pedir senha.
// O código é removido da URL imediatamente (não fica no histórico nem é
// reutilizado). Qualquer falha cai no login normal, com o e-mail já preenchido.
async function trocarCodigoAutoLogin() {
  if (!isLoginPage) return;
  let params;
  try {
    params = new URLSearchParams(window.location.search || '');
  } catch (e) { return; }
  const code = (params.get('code') || '').trim();
  if (!code) return;
  try {
    params.delete('code');
    const qs = params.toString();
    history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + (window.location.hash || ''));
  } catch (e) { /* a URL fica como está; o código é de uso único */ }
  try {
    if (firebase.auth().currentUser) return;
    // Sinaliza a troca em andamento: o retorno automático do /login para o
    // /app (checkAuth) não pode disparar agora, senão interrompe o fluxo.
    window.__trocaCodigoAutoLogin = true;
    const resp = await fetch('/api/auth/auto-login-exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    if (!resp.ok) {
      window.__trocaCodigoAutoLogin = false;
      showLoginError('Não foi possível entrar automaticamente. Faça login com sua senha.');
      return;
    }
    const data = await resp.json();
    if (!data || !data.customToken) {
      window.__trocaCodigoAutoLogin = false;
      showLoginError('Não foi possível entrar automaticamente. Faça login com sua senha.');
      return;
    }
    const cred = await firebase.auth().signInWithCustomToken(data.customToken);
    if (cred && cred.user) await handleAuthSuccess(cred.user);
  } catch (e) {
    window.__trocaCodigoAutoLogin = false;
    console.warn('[Auth] Login automático indisponível; siga com o login normal:', e);
    showLoginError('Não foi possível entrar automaticamente. Faça login com sua senha.');
  }
}

if (isLoginPage && typeof firebase !== 'undefined' && firebase.apps.length > 0) {
  trocarCodigoAutoLogin();
} else if (isLoginPage) {
  window.addEventListener('load', () => trocarCodigoAutoLogin());
}

// checkAuth();

// Bootstrap pelo navegador foi REMOVIDO: gravar users/<email> era uma
// escalada de privilégio. O primeiro Super Admin é provisionado com
// functions/set_super_admin.js (Admin SDK); os demais, pela API
// POST /api/admin/cargo executada por um Super Admin autenticado.
