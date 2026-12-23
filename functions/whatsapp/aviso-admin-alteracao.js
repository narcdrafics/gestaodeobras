// Aviso ao admin no WhatsApp quando o ENCARREGADO altera tarefa ou
// medição (pedido do Tony, 22/12/2026: "o encarregado fez alguma
// alteração nas tarefas ou nas medições, o administrador recebe essa
// notificação direto no WhatsApp cadastrado").
//
// Autoria: tarefa/medição não gravavam quem alterou. A captura mínima é
// o carimbo alteradoPor/alteradoPorRole/alteradoEm/alteradoVia gravado
// no próprio item nos pontos de salvamento (app e bot). Sem carimbo de
// encarregado, sem aviso — nunca chutar autor.
//
// Janela de 24h da Meta: dentro da janela, texto livre grátis. Fora da
// janela NÃO usamos template pago nesta branch (Marketing custa
// R$ 0,3217/msg por edição; o template de Utilidade segue em análise):
// registra foraJanela no nó de dedup e não envia. O admin continua
// vendo pelo app (badge de aprovações / telas).
//
// Ativação obrigatória (integração 22/12/2026): admin pendente de
// ativação NÃO recebe aviso, mesmo dentro da janela de 24h (ex.: mandou
// código errado — a mensagem abriu a janela, mas o vínculo não vale).
// Conta como pendentesAtivacao no resumo, igual ao aviso de correção.
//
// Medição do encarregado não grava direto (rules): vira solicitação de
// aprovação. Por isso há dois caminhos:
//  1. item de tarefa/medição escrito com carimbo de encarregado;
//  2. solicitação medicao_fechamento pendente criada por encarregado
//     (a correção de medição já tem aviso próprio, sem duplicar).
// Na aplicação da aprovação, efeitosMedicao marca avisoAdminEm no item
// para o caminho 1 não avisar de novo o que o caminho 2 já avisou.

'use strict';

const crypto = require('crypto');
const { ultimaAtividade } = require('./aviso-correcao-medicao');
const { carregarEstadosAtivacao, numeroVerificado } = require('./ativacao');

const JANELA_MS = 24 * 60 * 60 * 1000;
const ADMIN_ROLES = new Set(['admin', 'super_admin']);
const CAMPOS_CARIMBO = ['alteradoPor', 'alteradoPorRole', 'alteradoEm', 'alteradoVia', 'avisoAdminEm'];

function normalizarRole(role) {
  return role === 'mestre' ? 'encarregado' : String(role || '');
}

function ehEncarregado(role) {
  return normalizarRole(role) === 'encarregado';
}

function semCarimbo(item) {
  if (!item || typeof item !== 'object') return null;
  const copia = { ...item };
  CAMPOS_CARIMBO.forEach(c => delete copia[c]);
  return copia;
}

function mesmoConteudo(a, b) {
  return JSON.stringify(semCarimbo(a)) === JSON.stringify(semCarimbo(b));
}

function fmtValor(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Decide se a escrita é alteração de encarregado que merece aviso.
 * Retorna null (sem aviso) ou { acao, autor, obra, descricao, detalhe }.
 */
function detectarAlteracao({ tipo, antes, depois } = {}) {
  if (!depois || typeof depois !== 'object') return null; // exclusão: sem autor gravado
  if (!ehEncarregado(depois.alteradoPorRole)) return null;
  const alteradoEm = Number(depois.alteradoEm || 0);
  if (!(alteradoEm > 0)) return null;
  // Item aplicado via aprovação já foi avisado na solicitação pendente.
  if (depois.avisoAdminEm) return null;
  if (antes) {
    // Reescrita do array inteiro (persistDB) sem mudança neste item,
    // ou carimbo velho republicado: não é alteração nova.
    if (Number(antes.alteradoEm || 0) >= alteradoEm) return null;
    if (mesmoConteudo(antes, depois)) return null;
  }
  const autor = String(depois.alteradoPor || 'Encarregado').slice(0, 80);
  const obra = String(depois.obra || '');
  if (tipo === 'tarefa') {
    const descricao = String(depois.desc || depois.titulo || 'Tarefa').slice(0, 160);
    let acao = antes ? 'alterou a tarefa' : 'criou a tarefa';
    let detalhe = '';
    if (antes && String(antes.status || '') !== String(depois.status || '')) {
      detalhe = `Status: ${antes.status || '—'} → ${depois.status || '—'}`;
      if (String(depois.status || '') === 'Concluída') acao = 'concluiu a tarefa';
    } else if (depois.status) {
      detalhe = `Status: ${depois.status}`;
    }
    if (depois.prazo) detalhe += `${detalhe ? ' · ' : ''}Prazo: ${depois.prazo}`;
    return { acao, autor, obra, descricao, detalhe, alteradoEm };
  }
  const descricao = String(depois.servico || depois.etapa || 'Medição').slice(0, 160);
  const acao = antes ? 'alterou a medição' : 'registrou a medição';
  const partes = [];
  if (antes && String(antes.qreal ?? '') !== String(depois.qreal ?? '')) {
    partes.push(`Quantidade: ${antes.qreal ?? '—'} → ${depois.qreal ?? '—'}`);
  } else if (depois.qreal != null && depois.qreal !== '') {
    partes.push(`Quantidade: ${depois.qreal}`);
  }
  const valor = fmtValor(depois.vtotal);
  if (valor) partes.push(`Valor: ${valor}`);
  if (antes && String(antes.aprovacao || '') !== String(depois.aprovacao || '')) {
    partes.push(`Aprovação: ${antes.aprovacao || '—'} → ${depois.aprovacao || '—'}`);
  }
  if (antes && String(antes.pgtoStatus || '') !== String(depois.pgtoStatus || '')) {
    partes.push(`Pagamento: ${antes.pgtoStatus || '—'} → ${depois.pgtoStatus || '—'}`);
  }
  return { acao, autor, obra, descricao, detalhe: partes.join(' · '), alteradoEm };
}

function montarMensagemAlteracao(alteracao, nomeObra) {
  const linhas = [
    `🔔 *${alteracao.autor} ${alteracao.acao}*`,
    `${alteracao.descricao}${nomeObra ? ` (${nomeObra})` : ''}`
  ];
  if (alteracao.detalhe) linhas.push(alteracao.detalhe);
  linhas.push('Veja no ObraReal.');
  return linhas.join('\n');
}

/**
 * Admins do tenant com WhatsApp vinculado, respeitando o escopo de
 * obras do destinatário (obrasPermitidas vazio/ausente = todas).
 * adminPhone do tenant entra sem escopo (é o número do dono).
 */
async function destinatariosAdminEscopo(db, tenantId, obra, chaveTelefone) {
  const [tenantSnap, usersSnap] = await Promise.all([
    db.ref(`tenants/${tenantId}/adminPhone`).once('value'),
    db.ref('users').once('value')
  ]);
  const candidatos = [];
  const adminPhone = tenantSnap && tenantSnap.val();
  if (adminPhone) candidatos.push(String(adminPhone));
  const users = (usersSnap && usersSnap.val()) || {};
  Object.values(users).forEach(u => {
    if (!u || String(u.tenantId || '') !== String(tenantId)) return;
    if (!ADMIN_ROLES.has(normalizarRole(u.role))) return;
    if (['inativo', 'bloqueado', 'desativado', 'pendente'].includes(String(u.status || '').toLowerCase())) return;
    const permitidas = Array.isArray(u.obrasPermitidas) ? u.obrasPermitidas.map(String) : [];
    if (obra && permitidas.length && !permitidas.includes(String(obra))) return;
    const tel = u.whatsappId || u.telefone;
    if (tel) candidatos.push(String(tel));
  });
  const vistos = new Set();
  return candidatos.filter(tel => {
    const chave = chaveTelefone ? chaveTelefone(tel) : tel.replace(/\D/g, '');
    if (!chave || vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

async function nomeDaObra(db, tenantId, obra) {
  if (!obra) return '';
  try {
    const snap = await db.ref(`tenants/${tenantId}/obras`).once('value');
    const bruto = snap && snap.val();
    const lista = Array.isArray(bruto) ? bruto : Object.values(bruto || {});
    const achada = lista.find(o => o && String(o.cod || '') === String(obra));
    return achada ? String(achada.nome || obra) : String(obra);
  } catch (_) {
    return String(obra);
  }
}

function chaveDedup(partes) {
  return crypto.createHash('sha256').update(partes.join('|')).digest('hex').slice(0, 40);
}

/**
 * Envia (ou registra por que não enviou) uma única vez por alteração.
 * `temModulo(tenant)` e `tenantAtivo(tenant)` são o gate do lembrete.
 */
async function enviarAvisoAdmin({
  db, tenantId, dedup, alteracao, responder,
  chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora = Date.now()
}) {
  const path = `whatsapp_aviso_admin/${tenantId}/${dedup}`;
  const reserva = await db.ref(path).transaction(atual => {
    if (atual) return atual;
    return { reservadoEm: agora, acao: alteracao.acao };
  });
  if (!reserva.committed) return { avisado: false, motivo: 'ja_avisado' };

  const tenantSnap = await db.ref(`tenants/${tenantId}`).once('value');
  const tenant = (tenantSnap && tenantSnap.val()) || {};
  let resumo;
  if ((typeof tenantAtivo === 'function' && !tenantAtivo(tenant))
    || (typeof temModulo === 'function' && !temModulo(tenant))) {
    resumo = { em: agora, destinatarios: 0, enviados: 0, foraJanela: 0, pendentesAtivacao: 0, falhas: 0, motivo: 'sem_modulo_ou_inativo' };
  } else {
    const mensagem = montarMensagemAlteracao(alteracao, await nomeDaObra(db, tenantId, alteracao.obra));
    const destinatarios = await destinatariosAdminEscopo(db, tenantId, alteracao.obra, chaveTelefone);
    const estadosAtivacao = await carregarEstadosAtivacao(db, tenantId);
    let enviados = 0;
    let foraJanela = 0;
    let pendentesAtivacao = 0;
    let falhas = 0;
    for (const telefone of destinatarios) {
      if (!numeroVerificado(estadosAtivacao, telefone)) {
        pendentesAtivacao++;
        continue;
      }
      const ultima = await ultimaAtividade(db, tenantId, telefone, chaveTelefone, variantesTelefone);
      if (!(ultima > 0) || (agora - ultima) > JANELA_MS) {
        foraJanela++;
        continue;
      }
      const r = await responder(telefone, mensagem, { tipo: 'text' });
      if (r && r.ok) enviados++;
      else falhas++;
    }
    resumo = { em: agora, destinatarios: destinatarios.length, enviados, foraJanela, pendentesAtivacao, falhas };
  }
  await db.ref(`${path}/resumo`).set(resumo);
  return { avisado: true, ...resumo };
}

/** Caminho 1: item de tarefa/medição escrito com carimbo de encarregado. */
async function avisarAdminsAlteracao({
  db, tenantId, tipo, itemId, antes, depois, responder,
  chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora = Date.now()
}) {
  const alteracao = detectarAlteracao({ tipo, antes, depois });
  if (!alteracao) return { avisado: false, motivo: 'sem_alteracao_encarregado' };
  // Sem o indice na chave: exclusao desloca o array e a mesma alteracao
  // nao pode avisar de novo so porque mudou de posicao.
  const dedup = chaveDedup([tipo, String(alteracao.alteradoEm),
    JSON.stringify(semCarimbo(depois))]);
  return enviarAvisoAdmin({
    db, tenantId, dedup, alteracao, responder,
    chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora
  });
}

/**
 * Caminho 2: medição do encarregado nasce como solicitação pendente
 * (medicao_fechamento). Autor resolvido pelo perfil do solicitante;
 * sem perfil de encarregado, sem aviso.
 */
async function avisarAdminsMedicaoPendente({
  db, tenantId, aprovacaoId, aprovacao, responder,
  chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora = Date.now()
}) {
  if (!aprovacao || aprovacao.tipo !== 'medicao_fechamento' || aprovacao.status !== 'pendente') {
    return { avisado: false, motivo: 'nao_e_medicao_pendente' };
  }
  const uid = String(aprovacao.solicitadoPor || '');
  if (!uid) return { avisado: false, motivo: 'sem_solicitante' };
  const perfilSnap = await db.ref(`profiles/${uid}`).once('value');
  const perfil = (perfilSnap && perfilSnap.val()) || {};
  if (String(perfil.tenantId || '') !== String(tenantId) || !ehEncarregado(perfil.role)) {
    return { avisado: false, motivo: 'solicitante_nao_encarregado' };
  }
  const item = (aprovacao.payload && aprovacao.payload.item) || {};
  const editando = aprovacao.payload && aprovacao.payload.indice != null;
  const alteracao = {
    acao: editando ? 'alterou a medição (aguardando aprovação)' : 'registrou a medição (aguardando aprovação)',
    autor: String(item.alteradoPor || perfil.nome || perfil.email || 'Encarregado').slice(0, 80),
    obra: String(item.obra || ''),
    descricao: String(item.servico || item.etapa || 'Medição').slice(0, 160),
    detalhe: [
      item.qreal != null && item.qreal !== '' ? `Quantidade: ${item.qreal}` : '',
      fmtValor(item.vtotal) ? `Valor: ${fmtValor(item.vtotal)}` : ''
    ].filter(Boolean).join(' · ')
  };
  return enviarAvisoAdmin({
    db, tenantId, dedup: chaveDedup(['medicao_fechamento', String(aprovacaoId)]),
    alteracao, responder, chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora
  });
}

function comoLista(bruto) {
  if (Array.isArray(bruto)) return bruto;
  if (bruto && typeof bruto === 'object') {
    return Object.keys(bruto).sort((a, b) => Number(a) - Number(b)).map(k => bruto[k]);
  }
  return [];
}

/**
 * Caminho 1 no nivel do array: o persistDB reescreve a lista inteira a
 * cada salvamento, entao o trigger escuta a lista e so os itens com
 * carimbo novo de encarregado e conteudo mudado geram aviso.
 */
async function avisarAdminsAlteracoes({
  db, tenantId, tipo, antes, depois, responder,
  chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora = Date.now()
}) {
  const listaAntes = comoLista(antes);
  const listaDepois = comoLista(depois);
  const resultados = [];
  for (let i = 0; i < listaDepois.length; i++) {
    const r = await avisarAdminsAlteracao({
      db, tenantId, tipo, itemId: String(i),
      antes: listaAntes[i] || null, depois: listaDepois[i],
      responder, chaveTelefone, variantesTelefone, temModulo, tenantAtivo, agora
    });
    if (r.avisado) resultados.push(r);
  }
  return {
    avisado: resultados.length > 0,
    alteracoes: resultados.length,
    enviados: resultados.reduce((acc, r) => acc + (r.enviados || 0), 0),
    foraJanela: resultados.reduce((acc, r) => acc + (r.foraJanela || 0), 0),
    pendentesAtivacao: resultados.reduce((acc, r) => acc + (r.pendentesAtivacao || 0), 0)
  };
}

module.exports = {
  JANELA_MS,
  normalizarRole,
  ehEncarregado,
  detectarAlteracao,
  montarMensagemAlteracao,
  destinatariosAdminEscopo,
  avisarAdminsAlteracao,
  avisarAdminsAlteracoes,
  avisarAdminsMedicaoPendente
};
