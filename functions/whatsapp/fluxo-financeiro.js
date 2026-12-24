/**
 * functions/whatsapp/fluxo-financeiro.js
 *
 * Executa o lançamento financeiro pedido pelo WhatsApp depois do
 * CONFIRMAR, espelhando o painel:
 * - admin/super_admin grava direto em `tenants/<id>/financeiro`;
 * - engenheiro e RH (com o módulo Financeiro) geram uma solicitação
 *   `financeiro_lancamento` em `tenants/<id>/aprovacoes` — o mesmo tipo
 *   que o painel cria; quem aplica é o trigger de aprovações, e o
 *   lançamento aprovado nasce Pendente (regra existente do servidor:
 *   solicitação nunca nasce paga);
 * - encarregado não tem acesso ao financeiro no app nem pode solicitar
 *   `financeiro_lancamento` pelas rules: recusa clara, sem gravar nada.
 *   Comprador/pendente/desconhecido idem.
 *
 * Também guarda a pergunta de destino ambíguo (nome que casa com
 * trabalhador e empreiteiro, ou com dois parecidos) no mesmo nó
 * transitório da pergunta a obra (`whatsapp_pendente/<tenant>/<telefone>`,
 * deny-all nas rules; só o servidor lê/grava).
 *
 * Fica separado do `index.js` para poder ser testado com um banco falso,
 * sem inicializar o firebase-admin. O Admin SDK ignora as rules do
 * cliente, então as mesmas travas das rules são refeitas aqui (módulo do
 * RH, escopo de obras, uid do solicitante para a trava de
 * auto-aprovação), no padrão do `fluxo-trabalhador.js`.
 */

const { papelDoUsuario } = require('./trabalhador');
const { moduloEfetivo } = require('../permissoes');
const { chaveRemetente } = require('./tarefas');
const { identificarObraNoTexto, normTexto } = require('./obra-texto');
const {
  norm,
  extrairComandoFinanceiro,
  extrairValor,
  resolverDestino,
  rotuloDestino,
  montarDraftFinanceiro,
  montarLancamentoFinanceiro,
  montarMensagemLancamentoSalvo,
  montarMensagemSolicitacaoFinanceiro
} = require('./financeiro');

const PRAZO_APROVACAO_MS = 15 * 24 * 60 * 60 * 1000; // mesmo prazo do painel
const TTL_DESTINO_MS = 30 * 60 * 1000; // mesmo TTL da pergunta a obra

function comoArray(colecao) {
  if (Array.isArray(colecao)) return [...colecao];
  if (!colecao || typeof colecao !== 'object') return [];
  return Object.keys(colecao)
    .filter(k => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map(k => colecao[k]);
}

async function lerLista(db, caminho) {
  const snap = await db.ref(caminho).once('value');
  return comoArray(snap && typeof snap.val === 'function' ? snap.val() : null);
}

/**
 * Quem pode lançar financeiro pelo bot e como (espelho do app/rules):
 * - admin/super_admin: direto;
 * - engenheiro/RH: solicitação de aprovação (RH ainda precisa do módulo
 *   Financeiro, conferido no perfil pelo fluxo);
 * - encarregado e demais: sem acesso.
 */
function modoFinanceiro(user = {}, configPermissoes = null) {
  const papel = papelDoUsuario(user);
  if (papel === 'admin' || papel === 'super_admin') return 'direto';
  if (papel === 'engenheiro' || papel === 'rh') return 'aprovacao';
  // Encarregado/comprador só solicitam se a matriz liberar os dois módulos.
  if ((papel === 'encarregado' || papel === 'comprador')
      && moduloEfetivo(papel, 'bot_whatsapp', { config: configPermissoes })
      && moduloEfetivo(papel, 'financeiro', { config: configPermissoes })) {
    return 'aprovacao';
  }
  return null;
}

/**
 * Valida quem está pedindo o lançamento (antes da prévia e de novo no
 * CONFIRMAR, porque papel/módulos/escopo podem ter mudado no meio).
 * Devolve { ok, modo, uid, perfil } ou { ok: false, motivo }.
 */
async function validarSolicitanteFinanceiro({ db, tenantId, user = {}, obraCod } = {}) {
  const modoLegado = modoFinanceiro(user);
  if (modoLegado === 'direto') return { ok: true, modo: 'direto', uid: String(user?.uid || '') };

  const uid = String(user?.uid || '');
  if (!uid) return { ok: false, motivo: 'sem_uid' };

  const [perfilSnap, configSnap] = await Promise.all([
    db.ref(`profiles/${uid}`).once('value'),
    db.ref(`tenants/${tenantId}/config/permissoesRoles`).once('value').catch(() => null)
  ]);
  const perfil = (perfilSnap && typeof perfilSnap.val === 'function' ? perfilSnap.val() : null) || {};
  const config = (configSnap && typeof configSnap.val === 'function' ? configSnap.val() : null) || null;

  if (perfil.tenantId && String(perfil.tenantId) !== String(tenantId)) {
    return { ok: false, motivo: 'tenant_divergente' };
  }
  if (['inativo', 'bloqueado', 'desativado'].includes(String(perfil.status || '').toLowerCase())) {
    return { ok: false, motivo: 'usuario_inativo' };
  }
  // O perfil é a fonte do papel; se ele diz que a pessoa não solicita
  // financeiro, o vínculo desatualizado não basta. Bot revogado na
  // matriz bloqueia engenheiro/RH também neste fluxo.
  const papel = papelDoUsuario(perfil.role ? { role: perfil.role } : user);
  if (modoFinanceiro({ role: papel }, config) !== 'aprovacao'
      || !moduloEfetivo(papel, 'bot_whatsapp', { config })) {
    return { ok: false, motivo: 'sem_autoridade' };
  }
  const modo = 'aprovacao';

  if (papel === 'rh') {
    const modulosRh = perfil.modulosPermitidos || user?.modulosPermitidos || null;
    if (!moduloEfetivo('rh', 'financeiro', { config, modulosRh })) {
      return { ok: false, motivo: 'sem_modulo_financeiro' };
    }
  }

  if (perfil.acessoObras === 'especificas') {
    const permitidas = new Set((perfil.obrasPermitidas || []).map(String));
    if (!obraCod || !permitidas.has(String(obraCod))) {
      return { ok: false, motivo: 'obra_fora_do_escopo' };
    }
  }

  return { ok: true, modo, uid, perfil };
}

function mensagemMotivoFinanceiro(motivo) {
  switch (motivo) {
    case 'sem_uid':
      return '⚠️ Não consegui identificar seu usuário para a solicitação. Peça ao administrador para revincular seu número na Administração.';
    case 'sem_modulo_financeiro':
      return '⚠️ Seu acesso de RH não inclui o módulo Financeiro. Peça ao administrador.';
    case 'obra_fora_do_escopo':
      return '⚠️ A obra informada está fora do seu escopo de acesso.';
    case 'usuario_inativo':
      return '⚠️ Seu usuário está inativo. Fale com o administrador.';
    default:
      return '⚠️ Lançamento financeiro pelo WhatsApp exige administrador, engenheiro ou RH com o módulo Financeiro vinculado. Peça ao admin ou lance pelo painel.';
  }
}

/**
 * Candidatos de destino: trabalhadores cadastrados e empreiteiros do
 * orçamento DA OBRA resolvida (o empreiteiro pode não ser funcionário —
 * é o caso do adiantamento que soma na linha dele no orçamento).
 */
async function carregarCandidatosDestino({ db, tenantId, obraCod } = {}) {
  const [trabalhadores, orcamento] = await Promise.all([
    lerLista(db, `tenants/${tenantId}/trabalhadores`),
    lerLista(db, `tenants/${tenantId}/orcamento`)
  ]);
  const empreiteiros = orcamento
    .filter(o => o && o.empreiteiro && (!obraCod || String(o.obra || '') === String(obraCod)))
    .map(o => String(o.empreiteiro).trim())
    .filter(Boolean);
  return { trabalhadores, empreiteiros };
}

/**
 * Monta o rascunho resolvendo o destino. Nome ambíguo devolve
 * { ambiguo: candidatos } para quem chama perguntar com lista numerada;
 * destino já escolhido (resposta da pergunta) pula o casamento.
 */
async function prepararDraftFinanceiro({
  db, tenantId, comando, obra, user, from, textoOriginal, hoje, modo, destinoEscolhido
} = {}) {
  let destino = destinoEscolhido || null;
  if (!destino) {
    const { trabalhadores, empreiteiros } = await carregarCandidatosDestino({
      db, tenantId, obraCod: obra ? String(obra.cod || obra._id || '') : ''
    });
    const resolucao = resolverDestino(comando?.nomeDestino, trabalhadores, empreiteiros);
    if (resolucao.status === 'ambiguo') return { ambiguo: resolucao.candidatos };
    destino = resolucao.destino;
  }
  const draft = montarDraftFinanceiro({
    comando, destino, obra, user, from, textoOriginal, hoje, modo
  });
  return { draft };
}

// ==================== PERGUNTA DE DESTINO AMBÍGUO ====================

function caminhoPendente(tenantId, from) {
  return `whatsapp_pendente/${tenantId}/${chaveRemetente(from)}`;
}

const NOVO_COMANDO = /^(tarefa|tarefas|ponto|presenca|trabalhador|trabalhadora|cadastrar|adicionar|incluir|registrar|adiantamento|pagamento|despesa|gasto|financeiro|pagar|paguei|gastei|recebi|oi|ola|bom dia|boa tarde|boa noite|lista|menu)\b/;

async function perguntarDestino({ db, tenantId, from, dados, candidatos }) {
  await db.ref(caminhoPendente(tenantId, from)).set({
    tipo: 'escolher_destino',
    intencao: dados.intencao,
    dados,
    candidatos: (candidatos || []).map(c => ({
      kind: c.kind, cod: c.cod || '', nome: c.nome
    })),
    timestamp: Date.now()
  });
  const lista = (candidatos || [])
    .map((c, i) => `${i + 1}) ${rotuloDestino(c)}`)
    .join('\n');
  return `Esse nome casa com mais de um destino. Qual é?\n${lista}\n\n` +
    'Responda com o número ou o nome completo (ou *cancelar*).';
}

function escolherCandidato(texto, candidatos) {
  const t = String(texto || '').trim();
  if (/^\d+$/.test(t)) {
    return candidatos[parseInt(t, 10) - 1] || null;
  }
  const alvo = norm(t);
  if (!alvo) return null;
  const exatos = candidatos.filter(c => norm(c.nome) === alvo);
  if (exatos.length === 1) return exatos[0];
  const contem = candidatos.filter(c => norm(c.nome).includes(alvo) || alvo.includes(norm(c.nome)));
  if (contem.length === 1) return contem[0];
  // "trabalhador" / "empreiteiro" também responde, se houver um só do tipo.
  if (alvo.includes('empreiteiro')) {
    const emp = candidatos.filter(c => c.kind === 'empreiteiro');
    if (emp.length === 1) return emp[0];
  }
  if (alvo.includes('trabalhador') || alvo.includes('funcionario')) {
    const trab = candidatos.filter(c => c.kind === 'trabalhador');
    if (trab.length === 1) return trab[0];
  }
  return null;
}

// Retorna null quando não há pergunta de destino pendente;
// { cancelado }, { aviso } ou { dados } com o destino escolhido.
async function resolverEscolhaDestino({ db, tenantId, from, txt, agora = Date.now() }) {
  const ref = db.ref(caminhoPendente(tenantId, from));
  const snap = await ref.once('value');
  const pend = snap.val();
  if (!pend || pend.tipo !== 'escolher_destino') return null;

  if (agora - (pend.timestamp || 0) > TTL_DESTINO_MS) {
    await ref.remove();
    return null;
  }

  const texto = String(txt || '').trim();
  if (/^(cancelar|sair|parar|desistir)$/.test(norm(texto))) {
    await ref.remove();
    return { cancelado: true };
  }
  if (NOVO_COMANDO.test(norm(texto))) {
    await ref.remove();
    return null;
  }

  const candidatos = Array.isArray(pend.candidatos) ? pend.candidatos : [];
  const escolhido = escolherCandidato(texto, candidatos);
  if (!escolhido) {
    return {
      aviso: `Não entendi "${texto}". Responda com o número (1-${candidatos.length}), ` +
        'o nome completo, ou *cancelar*.'
    };
  }

  await ref.remove();
  const dados = { ...(pend.dados || {}), intencao: pend.intencao || 'lancar_financeiro' };
  dados.financeiro = {
    ...(dados.financeiro || {}),
    destinoEscolhido: { kind: escolhido.kind, cod: escolhido.cod || '', nome: escolhido.nome }
  };
  return { dados };
}

// ==================== CONFIRMAR / EDITAR ====================

/**
 * CONFIRMAR do lançamento: revalida o solicitante e grava (direto) ou
 * solicita (aprovação `financeiro_lancamento`, mesmo formato do painel).
 * Devolve { ok, mensagem }.
 */
async function confirmarLancamentoFinanceiro({ db, tenantId, draft, user, agora = Date.now() } = {}) {
  const validacao = await validarSolicitanteFinanceiro({
    db, tenantId, user, obraCod: draft?.obra || ''
  });
  if (!validacao.ok) {
    return { ok: false, mensagem: mensagemMotivoFinanceiro(validacao.motivo) };
  }
  if (!(Number(draft?.valor) > 0)) {
    return { ok: false, mensagem: '⚠️ Lançamento sem valor não é gravado. Peça novamente com o valor.' };
  }

  const lancamento = montarLancamentoFinanceiro(draft);

  if (validacao.modo === 'direto') {
    const ref = db.ref(`tenants/${tenantId}/financeiro`);
    if (typeof ref.transaction === 'function') {
      await ref.transaction((atual) => {
        const lista = comoArray(atual);
        lista.push(lancamento);
        return lista;
      });
    } else {
      const lista = await lerLista(db, `tenants/${tenantId}/financeiro`);
      lista.push(lancamento);
      await ref.set(lista);
    }
    return { ok: true, lancamento, mensagem: montarMensagemLancamentoSalvo(draft) };
  }

  // Aprovação: mesmo formato que o painel grava em solicitarAprovacao().
  // Diferente do painel, o `forn` vai no payload: sem ele o adiantamento
  // aprovado não casaria com a linha do empreiteiro no orçamento (o
  // destino `emp:`/`trab:` já expõe o mesmo nome na solicitação).
  const ref = db.ref(`tenants/${tenantId}/aprovacoes`).push();
  const registro = {
    id: ref.key,
    tipo: 'financeiro_lancamento',
    status: 'pendente',
    solicitadoPor: validacao.uid,
    // Carimbo legível para a tela de decisão (o uid segue autoritativo).
    solicitadoPorNome: String(validacao.perfil?.nome || validacao.perfil?.name || ''),
    solicitadoPorEmail: String(validacao.perfil?.email || ''),
    solicitadoPorPapel: String(validacao.perfil?.role || ''),
    solicitadoEm: agora,
    expiraEm: agora + PRAZO_APROVACAO_MS,
    descricao: `${lancamento.desc} — ${draft?.obraNome || lancamento.obra}`,
    payload: { lancamento, obra: draft?.obra || '' },
    alvo: '',
    origem: 'WhatsApp'
  };
  await ref.set(registro);
  return {
    ok: true,
    lancamento,
    aprovacaoId: ref.key,
    mensagem: montarMensagemSolicitacaoFinanceiro(draft)
  };
}

/**
 * EDITAR <correção>: refaz a interpretação do comando corrigido (valor,
 * destino, tipo, data). Só o valor ("EDITAR 700") também vale. A obra só
 * muda se a correção citar outra obra ativa; a data só muda se citar
 * outra. Destino ambíguo na edição não chuta: pede o nome completo.
 * Devolve { ok, draft } ou { ok: false, mensagem }.
 */
async function editarDraftFinanceiro({ db, tenantId, draft, texto, hoje } = {}) {
  const limpo = String(texto || '').trim();
  if (!limpo) {
    return { ok: false, mensagem: '✏️ Envie: EDITAR <correção> (ex.: EDITAR ADIANTAMENTO ao Edmilson de 700)' };
  }

  const comando = extrairComandoFinanceiro(limpo, { hoje });
  if (!comando) {
    const soValor = extrairValor(limpo);
    if (soValor && limpo.replace(/[\d.,\sR$reais]/gi, '') === '') {
      return { ok: true, draft: { ...draft, valor: soValor.valor } };
    }
    return {
      ok: false,
      mensagem: '✏️ Não entendi a correção. Envie: EDITAR <comando corrigido> (ex.: EDITAR ADIANTAMENTO ao Edmilson de 700)'
    };
  }
  if (!(Number(comando.valor) > 0)) {
    return { ok: false, mensagem: '✏️ A correção precisa do valor (ex.: EDITAR ADIANTAMENTO ao Edmilson de 700).' };
  }

  // Obra: mantém a do rascunho, salvo se a correção citar outra ativa.
  let obra = { cod: draft?.obra || '', nome: draft?.obraNome || '' };
  if (comando.obra_nome) {
    const obras = await lerLista(db, `tenants/${tenantId}/obras`);
    const ativas = obras.filter(o => o
      && ['ativa', 'em andamento', 'planejada', 'execucao'].includes(normTexto(o.status)));
    const alvo = normTexto(comando.obra_nome);
    const achada = ativas.find(o => normTexto(o.nome) === alvo || normTexto(o.cod) === alvo)
      || ativas.find(o => normTexto(o.nome).includes(alvo))
      || identificarObraNoTexto(limpo, ativas);
    if (achada) obra = { cod: String(achada.cod || achada._id || ''), nome: String(achada.nome || '') };
  }

  const { trabalhadores, empreiteiros } = await carregarCandidatosDestino({
    db, tenantId, obraCod: obra.cod
  });
  const resolucao = resolverDestino(comando.nomeDestino, trabalhadores, empreiteiros);
  if (resolucao.status === 'ambiguo') {
    const lista = resolucao.candidatos
      .map((c, i) => `${i + 1}) ${rotuloDestino(c)}`)
      .join('\n');
    return {
      ok: false,
      mensagem: `Esse nome casa com mais de um destino:\n${lista}\n\n` +
        'Envie EDITAR com o nome completo de quem deve receber.'
    };
  }

  const novo = montarDraftFinanceiro({
    comando: { ...comando, data: comando.data || draft?.data || hoje },
    destino: resolucao.destino,
    obra,
    user: { nome: draft?.criadoPor, uid: draft?.uid },
    from: draft?.telefone,
    textoOriginal: draft?.textoOriginal,
    hoje,
    modo: draft?.modo
  });
  novo.criadoEm = draft?.criadoEm || novo.criadoEm;
  return { ok: true, draft: novo };
}

module.exports = {
  PRAZO_APROVACAO_MS,
  modoFinanceiro,
  validarSolicitanteFinanceiro,
  mensagemMotivoFinanceiro,
  carregarCandidatosDestino,
  prepararDraftFinanceiro,
  perguntarDestino,
  resolverEscolhaDestino,
  confirmarLancamentoFinanceiro,
  editarDraftFinanceiro
};
