/**
 * functions/whatsapp/obra-pendente.js
 *
 * Pergunta em qual obra lançar quando há mais de uma ativa e a mensagem não
 * identifica a obra; retoma o comando original quando o usuário responde com
 * o número ou o nome da obra. Sem dependência de firebase-admin: recebe o
 * `db` do chamador (testável).
 *
 * Resgate do commit 015f596 (06/12/2026, "pergunta a obra quando ha mais de
 * uma ativa"), adaptado à main atual:
 * - A pendência vive em `whatsapp_pendente/<tenant>/<telefone>` (nó
 *   top-level com deny-all nas rules), não mais dentro do tenant: a regra de
 *   leitura do tenant cascateia para qualquer membro, e o estado da conversa
 *   (com o comando original) não é dado do cliente. Quem lê/grava é só o
 *   servidor (Admin SDK ignora as rules). TTL de 30 minutos, como no
 *   original.
 * - A lista oferecida respeita o escopo de obras de quem lança
 *   (`obrasNoEscopo`, mesma semântica do gate `podeRegistrarEscrita`): RH com
 *   `acessoObras: 'especificas'` só vê as obras permitidas.
 * - Comando novo de cadastro de trabalhador também abandona a pergunta (a
 *   intenção não existia quando o commit foi feito).
 * - A retomada devolve `dados` com `obra_nome` preenchido; quem chama segue
 *   o fluxo normal (prévia + CONFIRMAR/EDITAR/CANCELAR na tarefa, gate de
 *   escrita revalidado nos dois casos). Nada é gravado pela pergunta.
 */

const { chaveRemetente } = require('./tarefas');

const TTL_MS = 30 * 60 * 1000;

const norm = (str) => String(str == null ? '' : str)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Mensagem que começa um comando novo abandona a pergunta pendente.
const NOVO_COMANDO = /^(tarefa|tarefas|ponto|presenca|entrada|saida|falta|presente|meio periodo|trabalhador|trabalhadora|cadastrar|adicionar|incluir|registrar|adiantamento|pagamento|despesa|gasto|financeiro|pagar|paguei|gastei|recebi|oi|ola|bom dia|boa tarde|boa noite|lista|menu)\b/;

function nomeObra(o) {
  return String((o && (o.nome || o.cod)) || '').trim();
}

function caminhoPendente(tenantId, from) {
  return `whatsapp_pendente/${tenantId}/${chaveRemetente(from)}`;
}

/**
 * Obras ativas que quem lança pode ver/escolher. Espelha o gate de escrita:
 * sem `acessoObras: 'especificas'` (ou sem lista) vale o tenant inteiro;
 * com escopo, só as permitidas. Obra sem `cod` passa, igual ao gate (que só
 * bloqueia quando há código para conferir).
 */
function obrasNoEscopo(obras, user = {}) {
  const lista = Array.isArray(obras) ? obras : [];
  const permitidas = new Set((user?.obrasPermitidas || []).map(String));
  if (user?.acessoObras !== 'especificas' || permitidas.size === 0) return lista;
  return lista.filter(o => o && (!o.cod || permitidas.has(String(o.cod))));
}

function escolherObra(texto, obras) {
  const t = String(texto || '').trim();
  if (/^\d+$/.test(t)) {
    const idx = parseInt(t, 10) - 1;
    return obras[idx] || null;
  }
  const alvo = norm(t);
  if (!alvo) return null;
  return obras.find(o => (norm(o.cod) && norm(o.cod) === alvo) || (norm(o.nome) && norm(o.nome) === alvo))
    || obras.find(o => norm(o.nome) && (norm(o.nome).includes(alvo) || alvo.includes(norm(o.nome))))
    || null;
}

async function perguntarObra({ db, tenantId, from, dados, obras }) {
  const lista = obras.map(o => nomeObra(o));
  await db.ref(caminhoPendente(tenantId, from)).set({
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
  const ref = db.ref(caminhoPendente(tenantId, from));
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
  if (dados.financeiro) dados.financeiro = { ...dados.financeiro, obra_nome: escolhida.nome };
  if (dados.foto) dados.foto = { ...dados.foto, obra_nome: escolhida.nome };
  return { dados };
}

module.exports = { perguntarObra, resolverEscolhaObra, escolherObra, obrasNoEscopo, caminhoPendente };
