/**
 * functions/whatsapp/fluxo-tarefas.js
 *
 * Executa a confirmação de uma tarefa pedida pelo WhatsApp. Fica separado do
 * `index.js` para poder ser testado com um banco falso, sem inicializar o
 * firebase-admin.
 *
 * O mesmo nó transitório guarda o rascunho de cadastro de trabalhador
 * (`tipo: 'trabalhador'`, resgate do a201c1b) e o de lançamento
 * financeiro (`tipo: 'financeiro'`): CONFIRMAR grava direto (admin) ou
 * gera a solicitação de aprovação, via `fluxo-trabalhador.js` /
 * `fluxo-financeiro.js`.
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
  atualizarDraftComPrazo,
  montarPreviewDraft,
  draftExpirado,
  proximoCodigoTarefa,
  montarTarefaSalva,
  montarMensagemTarefaSalva
} = require('./tarefas');
const {
  montarPreviewTrabalhador,
  atualizarDraftTrabalhador
} = require('./trabalhador');
const { confirmarCadastroTrabalhador } = require('./fluxo-trabalhador');
const { vincularEtapaOrcamento } = require('./etapa-orcamento');
const { montarPreviewFinanceiro } = require('./financeiro');
const {
  confirmarLancamentoFinanceiro,
  editarDraftFinanceiro
} = require('./fluxo-financeiro');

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

  // Só rascunhos de tarefa/cadastro participam da confirmação; qualquer
  // outro registro no mesmo caminho (ex.: audioUrl) é ignorado.
  if (draft && !['tarefa', 'trabalhador', 'financeiro'].includes(draft.tipo)) draft = null;

  if (draft && draftExpirado(draft, agora)) {
    await draftRef.remove().catch(() => {});
    draft = null;
    expirado = true;
  }

  if (!draft) {
    if (expirado) {
      await responder(phoneId, '⌛ A confirmação anterior expirou (mais de 1 hora). Peça novamente.');
      return true;
    }
    // SIM/OK/NÃO sem rascunho seguem o fluxo normal; comandos explícitos
    // recebem uma explicação curta em vez de cair no GPT.
    if (!acao.forte) return false;
    const msg = acao.acao === 'prazo'
      ? '❓ Não há tarefa pendente para definir prazo. Peça a tarefa primeiro (ex.: _Timbumba - fazer reboco_).'
      : acao.acao === 'editar'
      ? '❓ Não há tarefa pendente para editar. Peça a tarefa primeiro (ex.: _Timbumba - fazer reboco_).'
      : acao.acao === 'cancelar'
        ? '❓ Não há tarefa pendente para cancelar.'
        : '❓ Não há tarefa pendente para confirmar. Peça a tarefa primeiro (ex.: _Timbumba - fazer reboco_).';
    await responder(phoneId, msg);
    return true;
  }

  if (acao.acao === 'cancelar') {
    await draftRef.remove();
    await responder(phoneId, draft.tipo === 'trabalhador'
      ? '❌ Cadastro descartado. Nada foi salvo.'
      : draft.tipo === 'financeiro'
        ? '❌ Lançamento descartado. Nada foi salvo.'
        : '❌ Tarefa descartada. Nada foi salvo.');
    return true;
  }

  if (acao.acao === 'prazo') {
    if (draft.tipo !== 'tarefa') {
      await responder(phoneId, '📅 Prazo só vale para tarefa pendente de confirmação.');
      return true;
    }
    const atualizado = atualizarDraftComPrazo(draft, acao.prazoTexto, hoje);
    if (!atualizado) {
      await responder(phoneId,
        '📅 Não entendi o prazo. Envie *PRAZO amanhã*, *PRAZO 20/12*, *PRAZO sexta* ou *SEM PRAZO*.');
      return true;
    }
    await draftRef.set(atualizado);
    await responder(phoneId, montarPreviewDraft(atualizado));
    return true;
  }

  if (acao.acao === 'editar') {
    if (draft.tipo === 'financeiro') {
      const resultado = await editarDraftFinanceiro({
        db, tenantId, draft, texto: acao.novaDescricao, hoje
      });
      if (!resultado.ok) {
        await responder(phoneId, resultado.mensagem);
        return true;
      }
      await draftRef.set(resultado.draft);
      await responder(phoneId, montarPreviewFinanceiro(resultado.draft));
      return true;
    }
    if (draft.tipo === 'trabalhador') {
      const atualizado = atualizarDraftTrabalhador(draft, acao.novaDescricao);
      if (!atualizado) {
        await responder(phoneId, '✏️ Envie: EDITAR <nome> [como <função>]');
        return true;
      }
      await draftRef.set(atualizado);
      await responder(phoneId, montarPreviewTrabalhador(atualizado));
      return true;
    }
    // EDITAR refaz também o vínculo com a etapa do orçamento da obra do
    // rascunho (só aquela obra — escopo já validado na criação). Leitura
    // best-effort: falhar aqui cai no catálogo, como antes.
    let vinculo = null;
    try {
      const orcSnap = await db.ref(`tenants/${tenantId}/orcamento`).once('value');
      vinculo = vincularEtapaOrcamento(
        acao.novaDescricao,
        orcSnap.val(),
        { cod: draft.obra, nome: draft.obraNome }
      );
    } catch (_) { /* sem vínculo: catálogo */ }
    const atualizado = atualizarDraftComDescricao(draft, acao.novaDescricao, vinculo, hoje);
    if (!atualizado) {
      await responder(phoneId, '✏️ Envie: EDITAR <nova descrição da tarefa>');
      return true;
    }
    await draftRef.set(atualizado);
    await responder(phoneId, montarPreviewDraft(atualizado));
    return true;
  }

  // CONFIRMAR: revalida o portão de escrita (o plano/escopo pode ter mudado
  // entre a prévia e a confirmação) e só então grava.
  const gate = await podeRegistrarEscrita(
    db, tenantId, user, draft.obra || undefined,
    draft.tipo === 'trabalhador' ? { cadastroTrabalhador: true } : undefined
  );
  if (!gate.ok) {
    await draftRef.remove().catch(() => {});
    await responder(phoneId, gate.motivo === 'obra_fora_do_escopo'
      ? '⚠️ A confirmação foi bloqueada: a obra está fora do seu escopo de acesso.'
      : '⚠️ A confirmação foi bloqueada pelo segurança do bot. Fale com o administrador.');
    return true;
  }

  if (draft.tipo === 'trabalhador') {
    const resultado = await confirmarCadastroTrabalhador({
      db, tenantId, draft, user, hoje, agora
    });
    await draftRef.remove();
    await responder(phoneId, resultado.mensagem);
    return true;
  }

  if (draft.tipo === 'financeiro') {
    const resultado = await confirmarLancamentoFinanceiro({
      db, tenantId, draft, user, agora
    });
    await draftRef.remove();
    await responder(phoneId, resultado.mensagem);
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
