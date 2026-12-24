// ==================== APROVAÇÕES — UI (cliente) ====================
// O cliente solicita e envia a decisão para /api/admin/aprovacao. O servidor
// valida token/papel/billing e grava o resultado com Admin SDK; a operação real
// é aplicada pelo trigger `aplicarAprovacao`. Nunca por persistDB().
(function () {
  'use strict';

  const PRAZO_MS = 15 * 24 * 60 * 60 * 1000;
  const DIAS_ALERTA = [7, 12, 15];
  const APROVACAO_API_URL = '/api/admin/aprovacao';

  const TIPOS = {
    movimentacao_estoque: 'Material / ferramenta',
    trabalhador_add: 'Incluir trabalhador',
    trabalhador_remove: 'Remover trabalhador',
    financeiro_lancamento: 'Lançamento financeiro',
    financeiro_status: 'Status de pagamento',
    orcamento_fechamento: 'Fechamento de orçamento',
    compra_criacao: 'Compra',
    medicao_fechamento: 'Fechamento de medição',
    medicao_correcao: 'Correção de medição'
  };
  // Módulo que habilita cada tipo de solicitação para o cargo RH.
  const MODULO_POR_TIPO = {
    movimentacao_estoque: 'estoque',
    trabalhador_add: 'funcionarios',
    trabalhador_remove: 'funcionarios',
    financeiro_lancamento: 'financeiro',
    financeiro_status: 'financeiro',
    orcamento_fechamento: 'orcamento',
    compra_criacao: 'compras',
    medicao_fechamento: 'medicao',
    medicao_correcao: 'medicao'
  };

  let aprovacoesRef = null;
  let notificacoesRef = null;
  let cache = {};
  let notificacoesCache = {};
  let notificacoesUid = null;
  let tenantAtual = null;
  let filtroStatus = 'pendente';
  let primeiraLeituraAprovacoes = true;
  let filtroTipo = '';
  // Papel efetivo = união de claim do token + perfil no RTDB (a mesma regra do
  // servidor). Uma claim desatualizada não pode rebaixar um admin cujo perfil
  // continua admin — era isso que fazia o cargo sumir após a primeira decisão.
  let papelClaim = null;
  let papelPerfil = null;
  let modulosRh = null;
  const HIERARQUIA_PAPEL = ['super_admin', 'admin', 'rh', 'engenheiro', 'comprador', 'encarregado', 'pendente', 'bloqueado', 'desativado'];

  function sessao() {
    try {
      return JSON.parse(sessionStorage.getItem('gestaoUser') || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function normalizarPapel(role) {
    if (!role) return '';
    return window.normalizeRole ? window.normalizeRole(role) : (role === 'mestre' ? 'encarregado' : role);
  }

  /** Maior papel entre claim, perfil e sessão — espelha a regra do servidor. */
  function papel() {
    const papeis = [papelClaim, papelPerfil, sessao().role]
      .map(normalizarPapel)
      .filter(Boolean);
    return HIERARQUIA_PAPEL.find(role => papeis.includes(role)) || papeis[0] || '';
  }

  async function atualizarPapelClaim() {
    try {
      const user = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
      if (!user) return;
      if (typeof user.getIdTokenResult === 'function') {
        // Refresca a claim: o getIdToken() enviado na decisão pode trazer um
        // papel antigo; reler com force alinha o token ao perfil atual.
        const resultado = await user.getIdTokenResult(true);
        const claimRole = resultado && resultado.claims && resultado.claims.role;
        if (claimRole) papelClaim = normalizarPapel(claimRole);
      }
      if (typeof firebase.database !== 'undefined' && user.uid) {
        const snap = await firebase.database().ref(`profiles/${user.uid}`).once('value');
        const perfil = snap.val() || {};
        if (perfil.role) papelPerfil = normalizarPapel(perfil.role);
        modulosRh = (perfil.role === 'rh' && perfil.modulosPermitidos)
          ? perfil.modulosPermitidos
          : ((sessao().modulosPermitidos && sessao().role === 'rh') ? sessao().modulosPermitidos : null);
      }
    } catch (e) {
      console.warn('[aprovacoes] não foi possível atualizar o papel:', e && e.message);
    }
  }

  function ehAdmin() {
    const role = papel();
    return role === 'admin' || role === 'super_admin';
  }

  // Usuário restrito a obras específicas não pode ver nem decidir aprovações
  // envolvendo outras obras — nem abrindo a tela, nem adivinhando o ID no modal.
  function obrasPermitidasAprovacoes() {
    try {
      const u = sessao();
      const permitidas = window.getObrasPermitidas
        ? window.getObrasPermitidas((typeof DB !== 'undefined' && DB) ? DB.usuarios : [], u.email, papel())
        : null;
      return Array.isArray(permitidas) ? permitidas.map(String) : null;
    } catch (e) {
      return null;
    }
  }

  function aprovacaoNoEscopo(ap) {
    const permitidas = obrasPermitidasAprovacoes();
    if (!permitidas) return true; // admin / super_admin
    const payload = (ap && ap.payload) || {};
    const codigos = [payload.obra, payload.obraDestino, ap && ap.obra]
      .filter(Boolean)
      .flatMap(v => (window.codigosObra ? window.codigosObra(v) : String(v).split(/[,;|]/).map(s => s.trim())))
      .map(String);
    // Sem obra identificável, fail-closed para quem não é admin.
    return codigos.length > 0 && codigos.some(c => permitidas.includes(c));
  }

  function tenantId() {
    try {
      if (typeof superAdminActiveTenant !== 'undefined' && superAdminActiveTenant && superAdminActiveTenant.id) {
        return superAdminActiveTenant.id;
      }
    } catch (e) { /* variável pode não existir em páginas de login */ }
    return sessao().tenantId || window.OBRA_CHECKOUT_TENANT_ID || '';
  }

  function uid() {
    try {
      return (firebase.auth().currentUser || {}).uid || sessao().uid || '';
    } catch (e) {
      return sessao().uid || '';
    }
  }

  async function tokenDaSessao() {
    const user = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
    if (!user || typeof user.getIdToken !== 'function') {
      throw new Error('Sua sessão expirou. Entre novamente para continuar.');
    }
    return user.getIdToken();
  }

  function podeDecidir(ap) {
    if (!ap) return false;
    // F2 — auto-aprovação: o botão de decidir some na própria solicitação.
    if (ap.solicitadoPor === uid()) return false;
    if (ehAdmin()) return ap.status === 'pendente';
    if (ap.status !== 'pendente') return false;
    // Matriz editável: aprovacoes + módulo do tipo; correção de medição
    // admin-only; override do RH vence a matriz (catálogo compartilhado).
    const catalogo = window.PERMISSOES_ROLES;
    if (catalogo) {
      const config = (typeof DB !== 'undefined' && DB && DB.config
        && DB.config.permissoesRoles) || null;
      const apDecisao = papel() === 'engenheiro'
        ? { ...ap, notificarAdmin: true } : ap;
      return catalogo.podeDecidirAprovacao(papel(), apDecisao, { config, modulosRh });
    }
    if (ap.tipo === 'medicao_correcao' || ap.tipo === 'medicao_fechamento') return false;
    if (papel() === 'rh' && modulosRh && modulosRh.aprovacoes === true) {
      const modulo = MODULO_POR_TIPO[ap.tipo];
      return !!modulo && modulosRh[modulo] === true;
    }
    return papel() === 'engenheiro' && ap.tipo === 'movimentacao_estoque';
  }

  /**
   * Papéis de canteiro não gravam diretamente em estoque/cadastros/financeiro:
   * preparam a operação e enviam para decisão. Admin e comprador escrevem direto.
   * Ponto/fotos/tarefas/almocos continuam diretos — não passam por aqui.
   */
  function requerAprovacao(moduloId) {
    const role = papel();
    // Medição nunca entra direta por não-admin: módulo medicoes ligado
    // na matriz dá acesso à página/escrita, não validação. O desvio
    // para o admin decidir não cai com concessão explícita.
    if (moduloId === 'medicoes') {
      return !(role === 'admin' || role === 'super_admin');
    }
    if (!(role === 'encarregado' || role === 'engenheiro' || role === 'rh')) return false;
    // Concessão explícita na matriz (boolean gravado true) libera a
    // escrita direta do módulo: o desvio para aprovação cai. Padrão do
    // role e override do RH mantêm a segregação atual.
    if (moduloId) {
      const config = (typeof DB !== 'undefined' && DB && DB.config
        && DB.config.permissoesRoles) || null;
      const gravado = config && config[role] && config[role][moduloId];
      if (gravado === true) return false;
    }
    return true;
  }
  window.requerAprovacao = requerAprovacao;

  function labelTipo(tipo) {
    return TIPOS[tipo] || tipo || 'Solicitação';
  }

  function descricao(ap) {
    if (ap.descricao) return String(ap.descricao);
    const p = ap.payload || {};
    if (p.movimentacao) return `${p.movimentacao.tipo || 'Movimentação'} — ${p.movimentacao.mat || p.movimentacao.codMat || ''}`;
    if (p.trabalhador) return `Trabalhador ${p.trabalhador.nome || p.cod || ''}`;
    if (p.lancamento) return `${p.lancamento.desc || 'Lançamento'} — ${p.lancamento.obra || ''}`;
    if (p.compra) return `${p.compra.mat || 'Compra'} (${p.compra.qtd || 0})`;
    if (p.item) return p.item.desc || p.item.servico || labelTipo(ap.tipo);
    return labelTipo(ap.tipo);
  }

  function diasRestantes(ap) {
    const expiraEm = Number(ap.expiraEm);
    if (!Number.isFinite(expiraEm)) return null;
    return Math.ceil((expiraEm - Date.now()) / (24 * 60 * 60 * 1000));
  }

  function statusBadgeAprovacao(status) {
    const mapa = {
      pendente: ['badge-orange', 'Pendente'],
      aprovado: ['badge-green', 'Aprovado'],
      rejeitado: ['badge-red', 'Rejeitado'],
      expirado: ['badge-red', 'Expirado'],
      erro: ['badge-red', 'Erro']
    };
    const [classe, texto] = mapa[status] || ['badge-blue', status || '—'];
    return `<span class="badge ${classe}">${texto}</span>`;
  }

  function esc(txt) {
    return window.escHtml ? window.escHtml(txt == null ? '' : String(txt)) : String(txt == null ? '' : txt);
  }

  // ==================== CARREGAMENTO ====================
  async function iniciarAprovacoes() {
    await atualizarPapelClaim();
    const tid = tenantId();
    const userId = uid();
    if (!tid || typeof firebase === 'undefined' || !firebase.database) return;
    if (tenantAtual === tid && aprovacoesRef && notificacoesUid === userId) return;

    if (tenantAtual !== tid || !aprovacoesRef) {
      if (aprovacoesRef) aprovacoesRef.off();
      tenantAtual = tid;
      aprovacoesRef = firebase.database().ref(`tenants/${tid}/aprovacoes`);
      aprovacoesRef.on('value', (snap) => {
        const anterior = cache;
        cache = snap.val() || {};
        try { if (typeof DB !== 'undefined' && DB) DB.aprovacoes = cache; } catch (e) { }
        if (!primeiraLeituraAprovacoes) avisarResultadoSolicitacoes(anterior, cache);
        primeiraLeituraAprovacoes = false;
        renderAprovacoes();
        atualizarBadgeAprovacoes();
        // Selo "Aguardando aprovação" da medição acompanha o cache ao vivo:
        // decidiu, o selo some sem precisar recarregar a página.
        if (typeof renderMedicao === 'function'
          && document.getElementById('page-medicao')?.classList.contains('active')) {
          renderMedicao();
        }
      }, (erro) => console.warn('[aprovacoes] erro ao ouvir solicitações:', erro && erro.code));
    }

    if (userId && notificacoesUid !== userId) {
      if (notificacoesRef) notificacoesRef.off();
      notificacoesUid = userId;
      notificacoesCache = {};
      notificacoesRef = firebase.database().ref(`notificacoes/${tid}/${userId}`);
      notificacoesRef.on('value', (snap) => {
        notificacoesCache = snap.val() || {};
        atualizarBadgeNotificacoes();
      }, (erro) => console.warn('[aprovacoes] erro ao ouvir notificações:', erro && erro.code));
    }
  }
  window.iniciarAprovacoes = iniciarAprovacoes;

  // O tenant/uid podem ficar prontos depois do DOMContentLoaded (auth assíncrona).
  window.addEventListener('firebaseSync', () => iniciarAprovacoes());

  // ==================== AÇÕES DO SOLICITANTE ====================
  // Feedback de quem submete (pedido do Tony, 24/12/2026): confirmação
  // imediata e específica, estado pendente visível e resultado na tela.
  // Antes só o sino/painel do admin mostravam; quem enviava não sabia se foi.
  function avisarSolicitante(mensagem, tipo) {
    if (typeof toast === 'function') toast(mensagem, tipo || 'success', 6000);
    else if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(mensagem);
  }

  function atualizarCacheLocal(registro) {
    if (!registro || !registro.id) return;
    cache = { ...cache, [registro.id]: registro };
    try { if (typeof DB !== 'undefined' && DB) DB.aprovacoes = cache; } catch (e) { }
    try { renderAprovacoes(); } catch (e) { }
    try { atualizarBadgeAprovacoes(); } catch (e) { }
    try { if (typeof renderMedicao === 'function') renderMedicao(); } catch (e) { }
  }

  /**
   * Identidade do alvo para travar duplicidade enquanto houver pendente:
   * a mesma alteração não entra duas vezes, mesmo depois dos 60s do
   * duplo clique e mesmo vindo de outro solicitante (conflito de decisão).
   */
  function chaveAlvoSolicitacao(tipo, payload) {
    const p = payload || {};
    if ((tipo === 'medicao_correcao' || tipo === 'medicao_fechamento') && p.indice != null) {
      return `medicao:${p.obra || (p.item && p.item.obra) || ''}:${p.indice}`;
    }
    if (tipo === 'medicao_fechamento' && p.criar && p.item) {
      const servico = p.item.serviceId || p.item.orcKey || p.item.servico || '';
      return `medicao-nova:${p.item.obra || ''}:${servico}:${p.item.semana || ''}`;
    }
    if ((tipo === 'financeiro_lancamento' || tipo === 'financeiro_status') && p.indice != null) {
      return `financeiro:${p.indice}`;
    }
    if (tipo === 'orcamento_fechamento' && p.indice != null) return `orcamento:${p.indice}`;
    if (tipo === 'orcamento_fechamento' && p.criar && p.item && p.item.id) {
      return `orcamento-novo:${p.item.id}`;
    }
    if (tipo === 'trabalhador_remove' && p.cod) return `trabalhador-remove:${p.cod}`;
    if (tipo === 'trabalhador_add' && p.trabalhador) {
      const chave = p.trabalhador.cod || p.trabalhador.cpf || '';
      if (chave) return `trabalhador-add:${chave}`;
    }
    if (tipo === 'compra_criacao' && p.compra && (p.compra.id || p.compra.num)) {
      return `compra:${p.compra.id || p.compra.num}`;
    }
    return '';
  }

  function solicitacaoPendenteDuplicada(tipo, payload, descricaoFinal, userId) {
    const chave = chaveAlvoSolicitacao(tipo, payload);
    return Object.values(cache).find(ap => {
      if (!ap || ap.status !== 'pendente') return false;
      if (chave && chaveAlvoSolicitacao(ap.tipo, ap.payload || {}) === chave) return true;
      // Sem alvo identificável (estoque, lançamento novo): mesma operação
      // idêntica do mesmo solicitante ainda pendente é duplicidade.
      return ap.solicitadoPor === userId && ap.tipo === tipo
        && ap.descricao === descricaoFinal
        && JSON.stringify(ap.payload || {}) === JSON.stringify(payload || {});
    }) || null;
  }

  async function solicitarAprovacao(tipo, payload, descricao, alvo) {
    const tid = tenantId();
    const userId = uid();
    if (!tid || !userId) {
      avisarSolicitante('Não foi possível enviar: sessão inválida. Entre novamente e tente outra vez.', 'error');
      return null;
    }
    if (!TIPOS[tipo]) {
      avisarSolicitante('Não foi possível enviar: tipo de solicitação inválido.', 'error');
      return null;
    }
    // Não deixa o cliente solicitar uma mudança em obra fora do seu escopo.
    if (!aprovacaoNoEscopo({ payload: payload || {}, obra: (payload && payload.obra) || '' })) {
      avisarSolicitante('Não foi possível enviar: esta operação não pertence às suas obras.', 'error');
      return null;
    }
    const agora = Date.now();
    const descricaoFinal = descricao || labelTipo(tipo);
    const payloadFinal = payload || {};

    const duplicada = solicitacaoPendenteDuplicada(tipo, payloadFinal, descricaoFinal, userId);
    if (duplicada) {
      atualizarCacheLocal(duplicada);
      avisarSolicitante(
        `Já existe uma solicitação aguardando aprovação: ${duplicada.descricao || labelTipo(duplicada.tipo)}. Não foi enviada de novo.`,
        'warning'
      );
      return duplicada.id || null;
    }

    const ref = firebase.database().ref(`tenants/${tid}/aprovacoes`).push();
    const registro = {
      id: ref.key,
      tipo,
      status: 'pendente',
      solicitadoPor: userId,
      // Carimbo legível: o admin decide vendo nome/papel, nunca o UID cru.
      // O uid continua sendo a identidade autoritativa (auto-aprovação).
      solicitadoPorNome: sessao().name || sessao().nome || '',
      solicitadoPorEmail: sessao().email || '',
      solicitadoPorPapel: papel(),
      solicitadoEm: agora,
      expiraEm: agora + PRAZO_MS,
      descricao: descricaoFinal,
      payload: payloadFinal,
      alvo: alvo || ''
    };
    try {
      await ref.set(registro);
      // Estado pendente visível na hora, sem esperar o listener voltar.
      atualizarCacheLocal(registro);
      avisarSolicitante(
        `Solicitação enviada para aprovação do administrador: ${descricaoFinal}. Aguardando aprovação.`,
        'success'
      );
      return ref.key;
    } catch (e) {
      console.error('[aprovacoes] erro ao solicitar:', e);
      avisarSolicitante(
        'Não foi possível enviar a solicitação. Nada foi gravado — confira a conexão e tente novamente.',
        'error'
      );
      return null;
    }
  }
  window.solicitarAprovacao = solicitarAprovacao;

  /**
   * Atalho usado pelos save* do app. Retorna:
   * - false: não requer aprovação, o chamador grava direto;
   * - true: solicitação enviada (ou já pendente), chamador fecha o modal;
   * - 'erro': requeria aprovação e o envio falhou — chamador NÃO grava
   *   direto nem fecha o modal (antes o false da falha caía na gravação
   *   direta, furando a segregação em silêncio).
   */
  async function desviarParaAprovacao(tipo, payload, descricao, alvo) {
    const catalogo = window.PERMISSOES_ROLES;
    const modulo = catalogo && catalogo.MODULO_POR_TIPO_APROVACAO[tipo];
    if (!requerAprovacao(modulo)) return false;
    const id = await solicitarAprovacao(tipo, payload, descricao, alvo);
    return id ? true : 'erro';
  }
  window.desviarParaAprovacao = desviarParaAprovacao;

  /** Resultado visível para quem enviou quando o admin decide. */
  function avisarResultadoSolicitacoes(anterior, atual) {
    const userId = uid();
    if (!userId) return;
    Object.entries(atual || {}).forEach(([id, ap]) => {
      const antes = (anterior || {})[id];
      if (!ap || !antes || antes.status !== 'pendente') return;
      if (ap.solicitadoPor !== userId || ap.status === 'pendente') return;
      const desc = descricao(ap);
      if (ap.status === 'aprovado') {
        avisarSolicitante(`Solicitação aprovada: ${desc}.`, 'success');
      } else if (ap.status === 'rejeitado') {
        avisarSolicitante(
          `Solicitação recusada: ${desc}.${ap.motivo ? ' Motivo: ' + ap.motivo : ''}`,
          'error'
        );
      } else if (ap.status === 'expirado') {
        avisarSolicitante(`Solicitação expirada sem decisão: ${desc}.`, 'warning');
      } else if (ap.status === 'erro') {
        avisarSolicitante(`Solicitação aprovada, mas falhou ao aplicar: ${desc}. Avise o administrador.`, 'error');
      }
    });
  }
  window.avisarResultadoSolicitacoes = avisarResultadoSolicitacoes;

  // ==================== DECISÃO ====================
  async function decidirAprovacao(id, decisao) {
    const ap = cache[id];
    const tid = tenantId();
    if (!ap || !tid) return;
    // Revalida a claim antes de enviar: uma sessão antiga pode ter papel
    // diferente do perfil real no servidor.
    await atualizarPapelClaim();
    if (!aprovacaoNoEscopo(ap)) {
      if (typeof toast === 'function') toast('Esta solicitação não pertence às suas obras.', 'error');
      return;
    }
    if (!podeDecidir(ap)) {
      if (typeof toast === 'function') {
        toast(`Seu cargo (${papel() || 'desconhecido'}) não permite decidir esta solicitação.`, 'error');
      }
      return;
    }
    if (decisao !== 'aprovado' && decisao !== 'rejeitado') return;

    const motivoEl = document.getElementById('ap-motivo');
    const motivo = motivoEl ? motivoEl.value.trim() : '';
    if (decisao === 'rejeitado' && !motivo) {
      if (typeof toast === 'function') toast('Informe o motivo da rejeição.', 'error');
      return;
    }

    try {
      const token = await tokenDaSessao();
      const resposta = await fetch(APROVACAO_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ tenantId: tid, aprovacaoId: id, decisao, motivo })
      });
      let dados = null;
      try { dados = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
      if (!resposta.ok || !dados || dados.ok === false) {
        let msg = (dados && (dados.mensagem || dados.erro)) || ('Falha HTTP ' + resposta.status);
        if (dados && dados.papel) {
          msg += ` (papel no servidor: ${dados.papel}; claim: ${dados.claim || '—'}; perfil: ${dados.perfil || '—'})`;
        }
        throw new Error(msg);
      }
      // Decisão já aplicada no servidor: fecha sem perguntar "Descartar?".
      if (typeof fecharModalSalvo === 'function') fecharModalSalvo('modal-aprovacao');
      else if (typeof closeModal === 'function') closeModal('modal-aprovacao');
      if (typeof toast === 'function') {
        toast(decisao === 'aprovado' ? 'Solicitação aprovada e aplicada.' : 'Solicitação rejeitada.', 'success');
      }
    } catch (e) {
      console.error('[aprovacoes] erro ao decidir:', e);
      const mensagem = /sessão expirou/i.test(e.message || '')
        ? e.message
        : 'Não foi possível registrar a decisão. ' + (e.message || '');
      if (typeof toast === 'function') toast(mensagem, 'error');
    }
  }
  window.decidirAprovacao = decidirAprovacao;

  const PAPEL_LABEL = {
    super_admin: 'Administrador geral', admin: 'Administrador', rh: 'RH',
    engenheiro: 'Engenheiro', encarregado: 'Encarregado', mestre: 'Encarregado',
    comprador: 'Comprador', pendente: 'Pendente'
  };

  function papelLabel(role) {
    return PAPEL_LABEL[normalizarPapel(role)] || '';
  }

  /**
   * Nome + papel do solicitante para exibição. Nunca devolve o UID cru:
   * carimbo da criação, carimbo de autoria do item, cadastro do tenant,
   * a própria sessão — nessa ordem; sem resolução, "Usuário".
   */
  function nomeSolicitante(ap) {
    const p = (ap && ap.payload) || {};
    const item = p.item || p.lancamento || p.trabalhador || p.movimentacao || p.compra || {};
    let nome = ap.solicitadoPorNome || '';
    let email = ap.solicitadoPorEmail || '';
    let papelSolicitante = ap.solicitadoPorPapel || '';
    if (!nome && item.alteradoPor) {
      nome = item.alteradoPor;
      papelSolicitante = papelSolicitante || item.alteradoPorRole || '';
    }
    const usuarios = (typeof DB !== 'undefined' && DB && Array.isArray(DB.usuarios)) ? DB.usuarios : [];
    const cadastro = usuarios.find(u => u && (
      (u.uid && String(u.uid) === String(ap.solicitadoPor || ''))
      || (email && String(u.email || u.username || '').trim().toLowerCase() === String(email).trim().toLowerCase())
    ));
    if (cadastro) {
      nome = nome || cadastro.name || cadastro.nome || '';
      email = email || cadastro.email || cadastro.username || '';
      papelSolicitante = papelSolicitante || cadastro.role || '';
    }
    if (!nome && !email && ap.solicitadoPor && ap.solicitadoPor === uid()) {
      nome = sessao().name || sessao().nome || '';
      email = sessao().email || '';
      papelSolicitante = papelSolicitante || papel();
    }
    const quem = nome || email || 'Usuário';
    const rotulo = papelLabel(papelSolicitante);
    return rotulo ? `${quem} (${rotulo})` : quem;
  }

  function nomeObraExibicao(cod) {
    if (!cod) return '';
    const obras = (typeof DB !== 'undefined' && DB && Array.isArray(DB.obras)) ? DB.obras : [];
    const obra = obras.find(o => o && String(o.cod) === String(cod));
    if (obra) return obra.nome || '';
    // Código cru sem cadastro não ajuda a decidir; nome gravado, sim.
    return /^OB\d+$/i.test(String(cod).trim()) ? '' : String(cod);
  }

  function fmtMoeda(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n === 0) return '';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtQtd(v, unid) {
    if (v == null || v === '' || !Number.isFinite(Number(v))) return '';
    const n = Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
    return unid ? `${n} ${unid}` : n;
  }

  function fmtData(v) {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  /**
   * Resumo legível da solicitação: linhas [rótulo, valor] por tipo, sem
   * JSON, UID ou campo interno. Campos comerciais (fornecedor, Pix,
   * valores) somem para encarregado/engenheiro, como antes.
   */
  function payloadParaExibicao(ap) {
    const p = (ap && ap.payload) || {};
    const restrito = !ehAdmin() && (papel() === 'encarregado' || papel() === 'engenheiro');
    const linhas = [];
    const add = (rotulo, valor) => {
      if (valor != null && String(valor).trim() !== '') linhas.push([rotulo, String(valor)]);
    };
    const addValor = (rotulo, valor) => { if (!restrito) add(rotulo, fmtMoeda(valor)); };
    const foto = (urls) => {
      const lista = (Array.isArray(urls) ? urls : [urls]).filter(u => /^https:\/\//.test(String(u || '')));
      if (lista.length) linhas.push(['Foto', lista[0], 'foto']);
    };

    if (ap.tipo === 'medicao_fechamento') {
      const i = p.item || {};
      add('Serviço', i.servico);
      add('Obra', nomeObraExibicao(i.obra));
      add('Etapa', [i.etapa, i.subEtapa].filter(Boolean).join(' · '));
      add('Frente', i.frente);
      add('Equipe / empreiteiro', i.equipe);
      add('Data da medição', fmtData(i.semana || i.data));
      add('Quantidade prevista', fmtQtd(i.qprev, i.unid));
      add('Quantidade anterior', fmtQtd(i.qant, i.unid));
      add('Quantidade realizada', fmtQtd(i.qreal, i.unid));
      add('Quantidade acumulada', fmtQtd(i.qacum, i.unid));
      if (Number(i.retrQtd) > 0) add('Retrabalho', fmtQtd(i.retrQtd, i.unid));
      addValor('Valor unitário', i.vunit);
      addValor('Valor da medição', i.vtotal);
      if (i.pgtoStatus && i.pgtoStatus !== 'Pendente') add('Pagamento', i.pgtoStatus);
      add('Observação', i.obs);
      foto(i.photos && i.photos.length ? i.photos : i.photoUrl);
    } else if (ap.tipo === 'medicao_correcao') {
      const a = p.antes || {};
      const d = p.depois || {};
      add('Serviço', d.servico || a.servico);
      add('Obra', nomeObraExibicao(p.obra || a.obra));
      const cmp = (rotulo, va, vd) => {
        if (String(va ?? '') !== String(vd ?? '')) {
          add(rotulo, `${va ?? '—'} → ${vd ?? '—'}`);
        }
      };
      cmp('Quantidade', fmtQtd(a.qreal, a.unid), fmtQtd(d.qreal, d.unid));
      cmp('Data', fmtData(a.semana || a.data), fmtData(d.semana || d.data));
      cmp('Etapa', a.etapa, d.etapa);
      cmp('Serviço (troca)', a.servico, d.servico);
      if (a.pgtoStatus) add('Pagamento atual', `${a.pgtoStatus} (não muda com a correção)`);
      add('Motivo da correção', p.motivo);
      foto(d.photos && d.photos.length ? d.photos : d.photoUrl);
      if (linhas.length <= 2) add('Diferenças', 'Sem diferença nos campos corrigíveis.');
    } else if (ap.tipo === 'movimentacao_estoque') {
      const m = p.movimentacao || {};
      add('Movimentação', m.tipo);
      add('Material', m.mat);
      add('Quantidade', fmtQtd(m.qtd, m.unid));
      add('Obra', nomeObraExibicao(m.obra));
      add('Obra de destino', nomeObraExibicao(m.obraDestino));
      add('Frente', m.frente);
      add('Retirado por', m.retirado);
      add('Data', fmtData(m.data));
      add('Observação', m.obs);
    } else if (ap.tipo === 'trabalhador_add') {
      const t = p.trabalhador || {};
      add('Nome', t.nome);
      add('Função', t.funcao || t.cargo);
      add('Obra', String(t.obras || t.obra || p.obra || '')
        .split(/[,;|]/).map(c => nomeObraExibicao(c.trim())).filter(Boolean).join(', '));
      add('Equipe', t.equipe);
      add('Vínculo', t.vinculo || t.tipo);
      addValor('Diária', t.diaria);
      addValor('Salário base', t.salarioBase);
      add('Admissão', fmtData(t.admissao));
      add('Contato', t.contato);
      if (!restrito && t.pixkey) add('Pix', t.pixkey);
    } else if (ap.tipo === 'trabalhador_remove') {
      const lista = (typeof DB !== 'undefined' && DB && Array.isArray(DB.trabalhadores)) ? DB.trabalhadores : [];
      const t = lista.find(x => x && String(x.cod) === String(p.cod || ap.alvo || '')) || {};
      add('Nome', t.nome);
      add('Função', t.funcao || t.cargo);
      add('Obra', nomeObraExibicao(t.obra));
      if (!linhas.length) add('Trabalhador', 'Cadastro não localizado na lista atual.');
    } else if (ap.tipo === 'financeiro_lancamento') {
      const l = p.lancamento || {};
      add('Descrição', l.desc);
      add('Obra', nomeObraExibicao(l.obra || p.obra));
      add('Etapa', l.etapa);
      add('Categoria', l.tipo);
      const destino = String(l.destino || '');
      if (destino.startsWith('emp:')) add('Beneficiário', destino.slice(4));
      else if (destino.startsWith('trab:')) {
        const lista = (typeof DB !== 'undefined' && DB && Array.isArray(DB.trabalhadores)) ? DB.trabalhadores : [];
        const t = lista.find(x => x && String(x.cod) === destino.slice(5));
        add('Beneficiário', t ? t.nome : '');
      }
      if (!restrito) add('Beneficiário', l.forn);
      addValor('Valor previsto', l.prev);
      addValor('Valor real', l.real);
      addValor('Valor pago', l.valpago);
      add('Status', l.status);
      add('Forma de pagamento', l.pgto);
      add('Data', fmtData(l.data));
      add('Nota fiscal', l.nf);
      add('Observação', l.obs);
    } else if (ap.tipo === 'financeiro_status') {
      const lista = (typeof DB !== 'undefined' && DB && Array.isArray(DB.financeiro)) ? DB.financeiro : [];
      const l = lista[Number(p.indice)] || {};
      add('Lançamento', l.desc);
      add('Obra', nomeObraExibicao(l.obra));
      addValor('Valor', Number(l.real) > 0 ? l.real : l.prev);
      add('Status atual', l.status);
      add('Novo status', p.status);
      addValor('Valor pago', p.valpago);
    } else if (ap.tipo === 'orcamento_fechamento') {
      const i = p.item || {};
      add('Serviço', i.desc || i.servico);
      add('Obra', nomeObraExibicao(i.obra));
      add('Etapa', [i.etapa, i.subEtapa || i.subetapa].filter(Boolean).join(' · '));
      add('Frente', i.frente);
      add('Empreiteiro', i.empreiteiro);
      add('Equipe', i.equipe);
      add('Tipo', i.tipo);
      add('Quantidade', fmtQtd(i.qtd, i.unid));
      addValor('Valor unitário', i.vunit);
      addValor('Valor total', i.vtotal);
      add('Operação', p.criar ? 'Novo serviço no orçamento' : 'Alteração de serviço existente');
      add('Observação', i.obs);
    } else if (ap.tipo === 'compra_criacao') {
      const c = p.compra || {};
      add('Material', c.mat);
      add('Obra', nomeObraExibicao(c.obra));
      add('Etapa', c.etapa);
      add('Quantidade', fmtQtd(c.qtd, c.unid));
      add('Status', c.status);
      add('Recebimento', c.receb);
      add('Conferência', c.conf);
      if (!restrito) {
        add('Fornecedor', c.forn);
        addValor('Valor unitário', c.vunit);
        addValor('Valor total', c.vtotal);
        if (c.pixkey) add('Pix', c.pixkey);
      }
      add('Observação', c.obs);
    }
    if (!linhas.length) linhas.push(['Detalhes', 'Sem detalhes adicionais para esta solicitação.']);
    return linhas;
  }

  function renderResumoAprovacao(ap) {
    const el = document.getElementById('ap-resumo');
    if (!el) return;
    el.innerHTML = payloadParaExibicao(ap).map(([rotulo, valor, tipo]) => tipo === 'foto'
      ? `<div class="aprovacao-linha ap-foto"><span class="ap-label">${esc(rotulo)}</span><a href="${esc(valor)}" target="_blank" rel="noopener"><img src="${esc(valor)}" alt="Foto da solicitação"></a></div>`
      : `<div class="aprovacao-linha"><span class="ap-label">${esc(rotulo)}</span><span class="ap-valor">${esc(valor)}</span></div>`
    ).join('');
  }

  async function abrirAprovacao(id) {
    // Cada abertura precisa do papel vigente e do status mais recente: depois
    // de decidir uma solicitação, o cache/local pode estar defasado.
    await atualizarPapelClaim();
    let ap = cache[id];
    try {
      if (id && typeof firebase !== 'undefined' && firebase.database) {
        const tid = tenantId();
        const snap = await firebase.database().ref(`tenants/${tid}/aprovacoes/${id}`).once('value');
        if (snap.exists()) {
          ap = snap.val();
          cache[id] = ap;
        }
      }
    } catch (e) {
      console.warn('[aprovacoes] não foi possível reler a solicitação:', e && e.message);
    }
    if (!ap) return;
    if (!aprovacaoNoEscopo(ap)) {
      if (typeof toast === 'function') toast('Esta solicitação não pertence às suas obras.', 'error');
      return;
    }
    if (typeof openModal === 'function') await openModal('modal-aprovacao');
    const set = (campo, valor) => {
      const el = document.getElementById(campo);
      if (el) el.textContent = valor;
    };
    set('ap-id', id);
    set('ap-tipo', labelTipo(ap.tipo));
    set('ap-desc', descricao(ap));
    set('ap-solicitante', nomeSolicitante(ap));
    set('ap-criado', ap.solicitadoEm ? new Date(ap.solicitadoEm).toLocaleString('pt-BR') : '—');
    const restante = diasRestantes(ap);
    set('ap-prazo', ap.expiraEm
      ? `${new Date(ap.expiraEm).toLocaleDateString('pt-BR')} (${restante == null ? '—' : restante + ' dia(s)'})`
      : '—');
    const STATUS_LABEL = { pendente: 'Pendente', aprovado: 'Aprovado', rejeitado: 'Rejeitado', expirado: 'Expirado', erro: 'Erro' };
    set('ap-status', STATUS_LABEL[ap.status] || '—');
    set('ap-motivo-decisao', ap.motivo || '—');
    renderResumoAprovacao(ap);

    const pode = podeDecidir(ap);
    if (!pode && ap.status === 'pendente' && typeof toast === 'function') {
      toast(`Seu cargo (${papel() || 'desconhecido'}) não decide solicitações de ${labelTipo(ap.tipo)}.`, 'warning');
    }
    const botoes = document.getElementById('ap-acoes');
    if (botoes) botoes.style.display = pode ? 'flex' : 'none';
    const soLeitura = document.getElementById('ap-acoes-leitura');
    if (soLeitura) soLeitura.style.display = pode ? 'none' : 'flex';
    const motivoGrp = document.getElementById('ap-motivo-grp');
    if (motivoGrp) motivoGrp.style.display = pode ? 'flex' : 'none';
    const motivoLinha = document.getElementById('ap-motivo-linha');
    if (motivoLinha) motivoLinha.style.display = ap.motivo ? 'flex' : 'none';
    const aviso = document.getElementById('ap-aviso-engenheiro');
    if (aviso) aviso.style.display = (pode && papel() === 'engenheiro') ? 'block' : 'none';
    const checkbox = document.getElementById('ap-notificar');
    if (checkbox) checkbox.checked = true;
    const motivoInput = document.getElementById('ap-motivo');
    if (motivoInput) motivoInput.value = '';
  }
  window.abrirAprovacao = abrirAprovacao;

  // ==================== LISTAGEM ====================
  function renderAprovacoes() {
    const tbody = document.getElementById('aprov-tbody');
    if (!tbody) return;
    const lista = Object.entries(cache)
      .map(([id, ap]) => ({ ...ap, _id: id }))
      .filter(ap => aprovacaoNoEscopo(ap))
      .filter(ap => !filtroStatus || ap.status === filtroStatus)
      .filter(ap => !filtroTipo || ap.tipo === filtroTipo)
      .sort((a, b) => (a.solicitadoEm || 0) - (b.solicitadoEm || 0));

    tbody.innerHTML = lista.length
      ? lista.map(ap => {
        const dias = diasRestantes(ap);
        const prazo = ap.status === 'pendente' && dias != null
          ? `<span class="${dias <= 3 ? 'ap-prazo-urgente' : ''}">${dias}d</span>`
          : '—';
        const acoes = ap.status === 'pendente'
          ? `<button class="btn btn-secondary btn-sm" onclick="abrirAprovacao('${esc(ap._id)}')">${podeDecidir(ap) ? 'Decidir' : 'Ver'}</button>`
          : `<button class="btn btn-secondary btn-sm" onclick="abrirAprovacao('${esc(ap._id)}')">Ver</button>`;
        return `<tr>
          <td data-label="Tipo">${esc(labelTipo(ap.tipo))}</td>
          <td data-label="Descrição">${esc(descricao(ap))}${ap.solicitadoPor === uid()
            ? `<br><span class="badge ${ap.status === 'pendente' ? 'badge-orange' : 'badge-blue'}">${ap.status === 'pendente' ? 'Sua solicitação · Aguardando aprovação' : 'Sua solicitação'}</span>`
            : ''}</td>
          <td data-label="Solicitante">${esc(nomeSolicitante(ap))}</td>
          <td data-label="Solicitado em">${ap.solicitadoEm ? esc(new Date(ap.solicitadoEm).toLocaleDateString('pt-BR')) : '—'}</td>
          <td data-label="Prazo">${prazo}</td>
          <td data-label="Status">${statusBadgeAprovacao(ap.status)}</td>
          <td data-label="Ações">${acoes}</td>
        </tr>`;
      }).join('')
      : `<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text3)">Nenhuma solicitação encontrada.</td></tr>`;

    const total = document.getElementById('aprov-total');
    if (total) total.textContent = String(lista.length);
  }
  window.renderAprovacoes = renderAprovacoes;

  function filtrarAprovacoes() {
    const status = document.getElementById('aprov-status-filter');
    const tipo = document.getElementById('aprov-tipo-filter');
    filtroStatus = status ? status.value : 'pendente';
    filtroTipo = tipo ? tipo.value : '';
    renderAprovacoes();
  }
  window.filtrarAprovacoes = filtrarAprovacoes;

  // ==================== BADGES / NOTIFICAÇÕES ====================
  function garantirBadge(id, icone, titulo, onclick) {
    let el = document.getElementById(id);
    if (el) return el;
    const header = document.querySelector('.header-right');
    if (!header) return null;
    el = document.createElement('button');
    el.id = id;
    el.className = 'btn btn-secondary btn-sm header-badge-btn';
    el.title = titulo;
    el.style.display = 'none';
    el.innerHTML = `<span class="material-symbols-outlined md-18" style="vertical-align:middle">${icone}</span> <span class="badge-count">0</span>`;
    if (onclick) el.onclick = onclick;
    const userBadge = document.getElementById('active-user-badge');
    if (userBadge) header.insertBefore(el, userBadge);
    else header.prepend(el);
    return el;
  }

  function atualizarBadgeAprovacoes() {
    const el = garantirBadge('aprovacoes-badge', 'approval', 'Solicitações pendentes', () => {
      if (typeof showPage === 'function') showPage('aprovacoes');
    });
    if (!el) return;
    // Quem decide vê a fila; quem enviou vê as próprias aguardando decisão.
    const pendentes = Object.values(cache).filter(ap => ap && aprovacaoNoEscopo(ap)
      && ap.status === 'pendente' && (podeDecidir(ap) || ap.solicitadoPor === uid()));
    const contador = el.querySelector('.badge-count');
    if (contador) contador.textContent = String(pendentes.length);
    el.style.display = pendentes.length ? 'inline-flex' : 'none';
    const navCount = document.getElementById('nav-aprovacoes-count');
    if (navCount) {
      navCount.textContent = String(pendentes.length);
      navCount.style.display = pendentes.length ? 'inline-flex' : 'none';
    }
  }
  window.atualizarBadgeAprovacoes = atualizarBadgeAprovacoes;

  function atualizarBadgeNotificacoes() {
    const el = garantirBadge('notificacoes-badge', 'notifications', 'Notificações', () => {
      if (typeof showPage === 'function') showPage('aprovacoes');
      try { sessionStorage.setItem('gestaoNotificacoesVistas', String(Date.now())); } catch (e) { }
      atualizarBadgeNotificacoes();
    });
    if (!el) return;
    let vistas = 0;
    try { vistas = Number(sessionStorage.getItem('gestaoNotificacoesVistas') || 0); } catch (e) { }
    const naoLidas = Object.values(notificacoesCache).filter(n => n && !n.lido && Number(n.criadoEm || 0) > vistas);
    const contador = el.querySelector('.badge-count');
    if (contador) contador.textContent = String(naoLidas.length);
    el.style.display = naoLidas.length ? 'inline-flex' : 'none';
  }
  window.atualizarBadgeNotificacoes = atualizarBadgeNotificacoes;

  // ==================== AUDITORIA DE REGISTRO DE OBRA (UX) ====================
  // As rules mantêm auditoria como append-only do servidor; aqui só registramos
  // o histórico local de quem fez a escrita para o admin conferir depois.
  function registrarAuditoriaOperacional(acao, detalhes) {
    try {
      const chave = 'gestaoAuditoriaLocal';
      const historico = JSON.parse(localStorage.getItem(chave) || '[]');
      historico.unshift({
        acao,
        detalhes: String(detalhes || '').slice(0, 300),
        ator: sessao().email || uid(),
        papel: papel(),
        tenantId: tenantId(),
        criadoEm: Date.now()
      });
      localStorage.setItem(chave, JSON.stringify(historico.slice(0, 200)));
    } catch (e) {
      console.warn('[aprovacoes] não foi possível guardar auditoria local:', e);
    }
  }
  window.registrarAuditoriaOperacional = registrarAuditoriaOperacional;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      iniciarAprovacoes();
      garantirBadge('aprovacoes-badge', 'approval', 'Solicitações pendentes', () => {
        if (typeof showPage === 'function') showPage('aprovacoes');
      });
      garantirBadge('notificacoes-badge', 'notifications', 'Notificações', () => {
        if (typeof showPage === 'function') showPage('aprovacoes');
        try { sessionStorage.setItem('gestaoNotificacoesVistas', String(Date.now())); } catch (e) { }
        atualizarBadgeNotificacoes();
      });
      window.dispatchEvent(new CustomEvent('aprovacoesReady'));
    });
  } else {
    iniciarAprovacoes();
  }
})();
