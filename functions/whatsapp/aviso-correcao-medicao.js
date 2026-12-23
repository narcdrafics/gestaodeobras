// Aviso ao admin no WhatsApp quando encarregado/engenheiro submete uma
// correção de medição (regra do Tony, 22/12/2026: badge no app E bot).
//
// Destinatários: `tenant.adminPhone` + usuários do tenant com papel
// admin/super_admin e telefone cadastrado (users/<email>.telefone|whatsappId),
// o mesmo mapeamento que o lembrete de tarefas usa.
//
// Janela de 24h da Meta: mensagem proativa fora da janela exige template
// aprovado, e NÃO há template aprovado para correção de medição. Por isso
// aqui só enviamos texto livre para quem falou com o bot nas últimas 24h
// (whatsapp_atividade). Fora da janela: não envia, registra no nó da
// solicitação (avisoWhatsapp.foraJanela) e o admin vê pelo badge no app.
// Não inventar template nem prometer entrega fora da janela.
//
// Ativação obrigatória (22/12/2026): destinatário pendente (sem ATIVAR
// <codigo> e sem interação legada) não recebe como ativo; conta em
// `pendentesAtivacao` no resumo gravado na solicitação.

'use strict';

const { carregarEstadosAtivacao, numeroVerificado } = require('./ativacao');

const JANELA_MS = 24 * 60 * 60 * 1000;
const ADMIN_ROLES = new Set(['admin', 'super_admin']);

function normalizarRole(role) {
  return role === 'mestre' ? 'encarregado' : String(role || '');
}

function montarMensagemCorrecao(aprovacao) {
  const p = (aprovacao && aprovacao.payload) || {};
  const antes = p.antes || {};
  const depois = p.depois || {};
  const linhas = [
    '✏️ *Correção de medição aguardando sua decisão*',
    '',
    `Serviço: ${depois.servico || antes.servico || '—'}`,
    `Obra: ${p.obra || antes.obra || '—'}`
  ];
  if (String(antes.qreal ?? '') !== String(depois.qreal ?? '')) {
    linhas.push(`Quantidade: ${antes.qreal ?? '—'} → ${depois.qreal ?? '—'}`);
  }
  const dataAntes = antes.semana || antes.data || '';
  const dataDepois = depois.semana || depois.data || '';
  if (dataAntes !== dataDepois) linhas.push(`Data: ${dataAntes || '—'} → ${dataDepois || '—'}`);
  if (String(antes.etapa || '') !== String(depois.etapa || '')) {
    linhas.push(`Etapa: ${antes.etapa || '—'} → ${depois.etapa || '—'}`);
  }
  if (p.motivo) linhas.push(`Motivo: ${String(p.motivo).slice(0, 300)}`);
  linhas.push('', 'Abra o ObraReal em Aprovações para aprovar ou recusar.');
  return linhas.join('\n');
}

/** Telefones de admin do tenant, deduplicados pela chave sem nono dígito. */
async function destinatariosAdmin(db, tenantId, chaveTelefone) {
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

async function ultimaAtividade(db, tenantId, telefone, chaveTelefone, variantesTelefone) {
  const chaves = [...new Set([
    chaveTelefone ? chaveTelefone(telefone) : '',
    ...(variantesTelefone ? variantesTelefone(telefone) : [])
  ].filter(Boolean))];
  let ultima = 0;
  for (const chave of chaves) {
    const snap = await db.ref(`whatsapp_atividade/${tenantId}/${chave}`).once('value');
    const valor = snap && snap.val();
    ultima = Math.max(ultima, Number((valor && valor.ultimaMensagemEm) || 0));
  }
  return ultima;
}

/**
 * Avisa os admins uma única vez por solicitação (reserva em transação no
 * próprio nó). `responder(para, msg, {tipo})` é o envio da Graph API.
 */
async function avisarAdminsCorrecaoMedicao({
  db, tenantId, aprovacaoId, aprovacao, responder,
  chaveTelefone, variantesTelefone, agora = Date.now()
}) {
  const path = `tenants/${tenantId}/aprovacoes/${aprovacaoId}`;
  const reserva = await db.ref(path).transaction(atual => {
    if (!atual || atual.tipo !== 'medicao_correcao' || atual.status !== 'pendente') return atual;
    if (atual.avisoWhatsappEm) return atual;
    return { ...atual, avisoWhatsappEm: agora };
  });
  if (!reserva.committed || !reserva.snapshot.val()
    || reserva.snapshot.val().avisoWhatsappEm !== agora) {
    return { avisado: false, motivo: 'ja_avisado_ou_invalido' };
  }

  const mensagem = montarMensagemCorrecao(aprovacao || reserva.snapshot.val());
  const destinatarios = await destinatariosAdmin(db, tenantId, chaveTelefone);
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

  const resumo = {
    em: agora,
    destinatarios: destinatarios.length,
    enviados,
    foraJanela,
    pendentesAtivacao,
    falhas
  };
  await db.ref(`${path}/avisoWhatsapp`).set(resumo);
  return { avisado: true, ...resumo };
}

module.exports = {
  JANELA_MS,
  montarMensagemCorrecao,
  destinatariosAdmin,
  ultimaAtividade,
  avisarAdminsCorrecaoMedicao
};
