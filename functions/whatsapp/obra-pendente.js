// Pergunta em qual obra lançar quando há mais de uma ativa e retoma o comando
// original quando o usuário responde com o número ou o nome da obra.
// Sem dependência de firebase-admin: recebe o `db` do chamador (testável).

const TTL_MS = 30 * 60 * 1000;

const norm = (str) => String(str == null ? '' : str)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Mensagem que começa um comando novo abandona a pergunta pendente.
const NOVO_COMANDO = /^(tarefa|tarefas|ponto|presenca|entrada|saida|falta|presente|meio periodo|oi|ola|bom dia|boa tarde|boa noite|lista|menu)\b/;

function nomeObra(o) {
  return String((o && (o.nome || o.cod)) || '').trim();
}

function escolherObra(texto, obras) {
  const t = String(texto || '').trim();
  if (/^\d+$/.test(t)) {
    const idx = parseInt(t, 10) - 1;
    return obras[idx] || null;
  }
  const alvo = norm(t);
  if (!alvo) return null;
  return obras.find(o => norm(o.cod) === alvo || norm(o.nome) === alvo)
    || obras.find(o => norm(o.nome).includes(alvo) || alvo.includes(norm(o.nome)))
    || null;
}

async function perguntarObra({ db, tenantId, from, dados, obras }) {
  const lista = obras.map(o => nomeObra(o));
  await db.ref(`tenants/${tenantId}/whatsapp_pendente/${from}`).set({
    tipo: 'escolher_obra',
    intencao: dados.intencao,
    dados,
    obras: obras.map(o => ({ cod: String(o.cod || o._id || ''), nome: nomeObra(o) })),
    timestamp: Date.now()
  });
  return `Não identifiquei a obra. Em qual delas?\n` +
    lista.map((nome, i) => `${i + 1}) ${nome}`).join('\n') +
    `\n\nResponda com o número ou o nome da obra (ou *cancelar*).`;
}

// Retorna null quando não há pergunta pendente; { cancelado }, { aviso } ou { dados }.
async function resolverEscolhaObra({ db, tenantId, from, txt, agora = Date.now() }) {
  const ref = db.ref(`tenants/${tenantId}/whatsapp_pendente/${from}`);
  const snap = await ref.once('value');
  const pend = snap.val();
  if (!pend || pend.tipo !== 'escolher_obra') return null;

  if (agora - (pend.timestamp || 0) > TTL_MS) {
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

  const obras = Array.isArray(pend.obras) ? pend.obras : [];
  const escolhida = escolherObra(texto, obras);
  if (!escolhida) {
    return { aviso: `Não entendi "${texto}". Responda com o número (1-${obras.length}), o nome da obra, ou *cancelar*.` };
  }

  await ref.remove();
  const dados = { ...(pend.dados || {}), intencao: pend.intencao };
  if (dados.ponto) dados.ponto = { ...dados.ponto, obra_nome: escolhida.nome };
  if (dados.tarefa) dados.tarefa = { ...dados.tarefa, obra_nome: escolhida.nome };
  return { dados };
}

module.exports = { perguntarObra, resolverEscolhaObra, escolherObra };
