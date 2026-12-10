/**
 * functions/whatsapp/fluxo-tarefas.js
 *
 * Executa a confirmação de uma tarefa pedida pelo WhatsApp. Fica separado do
 * `index.js` para poder ser testado com um banco falso, sem inicializar o
 * firebase-admin.
 *
 * Resgate do commit b768a71 (04/12/2026). O rascunho vive no nó transitório
 * `tarefas_pendentes/<tenantId>/<telefone>` (top-level, isolado por tenant
 * e telefone). O `audioUrl` das mensagens de voz vive em outro nó
 * (`tenants/<tenantId>/tarefas_pendentes/<telefone>/audioUrl`); o guarda
 * `tipo !== 'tarefa'` abaixo protege o fluxo caso qualquer outro registro
 * apareça no caminho do rascunho.
 */

const {
  chaveRemetente,
  atualizarDraftComDescricao,
  montarPreviewDraft,
  draftExpirado,
  proximoCodigoTarefa,
  montarTarefaSalva,
  montarMensagemTarefaSalva
} = require('./tarefas');

function caminhoDraft(tenantId, from) {
  return `tarefas_pendentes/${tenantId}/${chaveRemetente(from)}`;
}

/**
 * Resolve CONFIRMAR/CANCELAR/EDITAR quando existe um rascunho de tarefa.
 * Devolve true quando a mensagem foi consumida pelo fluxo de confirmação.
 *
 * `podeRegistrarEscrita` e `hoje` são injetados pelo index para manter este
 * módulo livre do Firebase. `agora` só é usado nos testes de expiração.
 */
async function tratarAcaoPendente({
  db,
  tenantId,
  from,
  user,
  acao,
  responder,
  phoneId,
  podeRegistrarEscrita,
  hoje,
  agora = Date.now()
} = {}) {
  const draftRef = db.ref(caminhoDraft(tenantId, from));
  const snap = await draftRef.once('value');
  let draft = snap.val();
  let expirado = false;

  // Só um rascunho de tarefa (tipo === 'tarefa') participa da confirmação;
  // qualquer outro registro no mesmo caminho é ignorado.
  if (draft && draft.tipo !== 'tarefa') draft = null;

  if (draft && draftExpirado(draft, agora)) {
    await draftRef.remove().catch(() => {});
    draft = null;
    expirado = true;
  }

  if (!draft) {
    if (expirado) {
      await responder(phoneId, '⌛ A confirmação anterior expirou (mais de 1 hora). Peça a tarefa novamente.');
      return true;
    }
    // SIM/OK/NÃO sem rascunho seguem o fluxo normal; comandos explícitos
    // recebem uma explicação curta em vez de cair no GPT.
    if (!acao.forte) return false;
    const msg = acao.acao === 'editar'
      ? '❓ Não há tarefa pendente para editar. Peça a tarefa primeiro (ex.: _Timbumba - fazer reboco_).'
      : acao.acao === 'cancelar'
        ? '❓ Não há tarefa pendente para cancelar.'
        : '❓ Não há tarefa pendente para confirmar. Peça a tarefa primeiro (ex.: _Timbumba - fazer reboco_).';
    await responder(phoneId, msg);
    return true;
  }

  if (acao.acao === 'cancelar') {
    await draftRef.remove();
    await responder(phoneId, '❌ Tarefa descartada. Nada foi salvo.');
    return true;
  }

  if (acao.acao === 'editar') {
    const atualizado = atualizarDraftComDescricao(draft, acao.novaDescricao);
    if (!atualizado) {
      await responder(phoneId, '✏️ Envie: EDITAR <nova descrição da tarefa>');
      return true;
    }
    await draftRef.set(atualizado);
    await responder(phoneId, montarPreviewDraft(atualizado));
    return true;
  }

  // CONFIRMAR: revalida o portão de escrita (o plano/escopo pode ter mudado
  // entre a prévia e a confirmação) e só então grava a tarefa.
  const gate = await podeRegistrarEscrita(db, tenantId, user, draft.obra);
  if (!gate.ok) {
    await draftRef.remove().catch(() => {});
    await responder(phoneId, gate.motivo === 'obra_fora_do_escopo'
      ? '⚠️ A confirmação foi bloqueada: a obra está fora do seu escopo de acesso.'
      : '⚠️ A confirmação foi bloqueada pelo segurança do bot. Fale com o administrador.');
    return true;
  }

  const tarefasRef = db.ref(`tenants/${tenantId}/tarefas`);
  const tarefasSnap = await tarefasRef.once('value');
  const lista = Object.values(tarefasSnap.val() || {});
  const tarefa = montarTarefaSalva(draft, {
    user,
    hoje: hoje || '',
    cod: proximoCodigoTarefa(lista)
  });
  lista.push(tarefa);
  await tarefasRef.set(lista);
  await draftRef.remove();
  await responder(phoneId, montarMensagemTarefaSalva(tarefa, { nome: draft.obraNome }));
  return true;
}

module.exports = {
  caminhoDraft,
  tratarAcaoPendente
};
