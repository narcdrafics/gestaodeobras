/**
 * functions/whatsapp_auth.js
 *
 * Autorização do webhook de WhatsApp depois da validação criptográfica.
 *
 * O HMAC da Meta protege a porta de entrada, mas NÃO prova qual tenant deve
 * receber a mensagem. Antes deste módulo a associação usava campos que o próprio
 * usuário podia alterar (`users/<email>.telefone` / `.whatsappId`), matching por
 * substring e o "primeiro tenant que casou" — combinando isso com o Admin SDK,
 * qualquer número podia ganhar acesso de escrita em outra empresa.
 *
 * Aqui a associação é:
 *   - normalizada (E.164 -> DDD+número, sem substring),
 *   - única (empate entre tenants = rejeição, nunca "primeiro vence"),
 *   - validada na origem (WABA + phone_number_id esperados),
 *   - checada contra status do usuário e billing do tenant,
 *   - deduplicada por `msg.id` com transação atômica (replay não duplica tarefa).
 */
'use strict';

const crypto = require('crypto');

const { hasFeature, normalizarPlano } = require('./plan_features');

const DOMINIO_GRAPH = 'graph.facebook.com';
// Host para onde a Meta redireciona o download da mídia após os metadados.
const DOMINIO_MIDIA = 'lookaside.fbsbx.com';
const LIMITE_AUDIO = 8 * 1024 * 1024; // 8 MB: suficiente para áudio de 2 min.

/** Comparação em tempo constante, com hash prévio para esconder o tamanho. */
function seguroEqual(a, b) {
  const esquerda = crypto.createHash('sha256').update(String(a == null ? '' : a)).digest();
  const direita = crypto.createHash('sha256').update(String(b == null ? '' : b)).digest();
  return crypto.timingSafeEqual(esquerda, direita);
}

function validarVerifyToken(tokenRecebido, tokenEsperado) {
  if (!tokenEsperado || !tokenRecebido) return false;
  return seguroEqual(tokenRecebido, tokenEsperado);
}

/** HMAC-SHA256 sobre o corpo cru, exatamente como a Meta calcula. */
function validarAssinatura(req, appSecret) {
  const assinatura = req && req.headers && req.headers['x-hub-signature-256'];
  if (!appSecret || !assinatura || !Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
    return false;
  }
  const esperado = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
  return seguroEqual(String(assinatura).toLowerCase().trim(), esperado);
}

/** Remove formatação e código do país; devolve DDD(2)+número(8/9) ou ''. */
function normalizarTelefone(valor) {
  let digitos = String(valor == null ? '' : valor).replace(/\D/g, '');
  if (digitos.length > 11 && digitos.startsWith('55')) digitos = digitos.slice(2);
  return digitos.length >= 10 && digitos.length <= 11 ? digitos : '';
}

/**
 * Variantes de um celular brasileiro. Dependendo do cadastro na operadora e do
 * WhatsApp, o MESMO número chega com ou sem o nono dígito (ex.: 98 8498-6360 e
 * 98 98498-6360). Comparar as duas formas evita bloquear quem cadastrou certo.
 * Só gera a variante quando o assinante parece celular (começa em 6-9), para
 * não confundir telefone fixo com número móvel.
 */
function variantesTelefone(valor) {
  const numero = normalizarTelefone(valor);
  if (!numero) return [];
  const variantes = [numero];
  const assinante = numero.slice(2);
  if (numero.length === 10 && /^[6-9]/.test(assinante)) {
    variantes.push(numero.slice(0, 2) + '9' + assinante);
  } else if (numero.length === 11 && assinante.charAt(0) === '9' && /^[6-9]/.test(assinante.slice(1))) {
    // Só remove o nono dígito quando o resultado continua parecendo celular.
    // Sem isso, um fixo 98 3333-4444 casaria com o celular 98 93333-4444.
    variantes.push(numero.slice(0, 2) + assinante.slice(1));
  }
  return variantes;
}

/**
 * Chave ÚNICA de um número para nós por telefone (atividade, lista
 * numerada): DDD + assinante SEM o nono dígito quando a variante é
 * reconhecida por variantesTelefone. Cadastro com 9 (11 dígitos),
 * wa_id sem 9 (12 dígitos com o 55) e cadastro sem 9 (10 dígitos) do
 * MESMO número caem na mesma chave — sem isso a lista do lembrete
 * gravava sob uma chave e o "CONCLUIR n" (que chega pelo wa_id)
 * procurava em outra. Fixo não é afetado: só remove o 9 quando o
 * assinante resultante começa em 6-9 (parece celular).
 */
function chaveTelefone(valor) {
  const numero = normalizarTelefone(valor);
  if (!numero) return '';
  const variantes = variantesTelefone(numero);
  // A variante mais curta é a sem nono dígito; sem variante, ela mesma.
  return variantes.reduce((menor, v) => (v.length < menor.length ? v : menor), numero);
}

/**
 * Normaliza `telefonesPermitidos`, que o painel grava em formatos variados:
 * array, string separada por vírgula/ponto-e-vírgula/quebra de linha, ou um
 * único número formatado. Sem isso, "11999999999, 11888888888" virava um
 * número de 22 dígitos e nunca casava com ninguém.
 */
function normalizarListaTelefones(valor) {
  if (valor == null) return [];
  const itens = (Array.isArray(valor) ? valor : [valor]).flat(Infinity);
  const numeros = [];
  for (const item of itens) {
    if (item == null) continue;
    for (const parte of String(item).split(/[,;\n]+/)) {
      const numero = normalizarTelefone(parte);
      if (numero) numeros.push(numero);
    }
  }
  return numeros;
}

/**
 * Confere se o payload veio da WABA e do número configurados no servidor.
 * Valores não configurados são ignorados (compatibilidade com instalações
 * antigas), mas valores configurados são obrigatórios e exatos.
 */
function validarOrigem(entryId, value, { wabaId, phoneNumberId } = {}) {
  if (wabaId && !seguroEqual(entryId, wabaId)) return false;
  const recebido = value && value.metadata && value.metadata.phone_number_id;
  if (phoneNumberId && !seguroEqual(recebido, phoneNumberId)) return false;
  return true;
}

/** Aceita apenas o objeto da WhatsApp Business API (não Messenger/`page`). */
function extrairMensagem(body) {
  if (!body || body.object !== 'whatsapp_business_account') return null;
  const entradas = Array.isArray(body.entry) ? body.entry : [];
  for (const entry of entradas) {
    const mudancas = entry && Array.isArray(entry.changes) ? entry.changes : [];
    for (const mudanca of mudancas) {
      const value = mudanca && mudanca.value;
      const msg = value && Array.isArray(value.messages) ? value.messages[0] : null;
      if (!msg || !msg.from) continue;
      const audio = Array.isArray(msg.audio) ? msg.audio[0] : (msg.audio || null);
      const imagem = Array.isArray(msg.image) ? msg.image[0] : (msg.image || null);
      return {
        from: String(msg.from),
        msgId: msg.id ? String(msg.id) : '',
        texto: (msg.text && msg.text.body) || (msg.button && msg.button.text) || '',
        audioUrl: audio && audio.id ? `https://${DOMINIO_GRAPH}/v20.0/${encodeURIComponent(audio.id)}` : null,
        // Foto de obra (fase 1): id da mídia + legenda, hoje descartados.
        imagem: imagem && imagem.id ? {
          id: String(imagem.id),
          legenda: String(imagem.caption || ''),
          mimeType: String(imagem.mime_type || '')
        } : null,
        entryId: entry.id,
        value
      };
    }
  }
  return null;
}

/** URL de mídia precisa estar nos domínios da Meta — nunca um host arbitrário. */
function urlAudioPermitida(url) {
  try {
    const parsed = new URL(String(url || ''));
    const host = parsed.hostname;
    return parsed.protocol === 'https:' &&
      (host === DOMINIO_GRAPH || host === DOMINIO_MIDIA || host.endsWith('.fbcdn.net'));
  } catch (_) {
    return false;
  }
}

/**
 * Resolve o tenant de forma estrita. Usa `users` primeiro (fonte canônica) e,
 * na ausência, a allowlist `config.telefonesPermitidos`. Empate entre tenants
 * diferentes é ambiguidade e deve ser rejeitada — nunca escolher o primeiro.
 */
async function autorizarRemetente(db, { from }) {
  const chaves = new Set(variantesTelefone(from));
  if (!chaves.size) return { ok: false, motivo: 'telefone_invalido' };

  const usersSnap = await db.ref('users').once('value');
  const users = usersSnap.val() || {};
  const candidatos = [];
  for (const email in users) {
    const u = users[email];
    if (!u || !u.tenantId) continue;
    const ids = [u.whatsappId, u.telefone]
      .reduce((todos, bruto) => todos.concat(variantesTelefone(bruto)), []);
    if (ids.some((id) => chaves.has(id))) {
      candidatos.push({ tenantId: String(u.tenantId), user: u });
    }
  }
  if (candidatos.length > 0) {
    const tenants = new Set(candidatos.map((c) => c.tenantId));
    if (tenants.size > 1) return { ok: false, motivo: 'numero_ambigu', tenants: [...tenants] };
    return { ok: true, tenantId: candidatos[0].tenantId, user: candidatos[0].user, origem: 'users' };
  }

  const tenantsSnap = await db.ref('tenants').once('value');
  const tenants = tenantsSnap.val() || {};
  const permitidos = [];
  for (const [tid, tenant] of Object.entries(tenants)) {
    const bruto = tenant && tenant.config && tenant.config.telefonesPermitidos;
    const encontrado = normalizarListaTelefones(bruto)
      .some((numero) => variantesTelefone(numero).some((v) => chaves.has(v)));
    if (encontrado) permitidos.push(String(tid));
  }
  if (permitidos.length === 1) {
    return { ok: true, tenantId: permitidos[0], user: null, origem: 'telefonesPermitidos' };
  }
  if (permitidos.length > 1) return { ok: false, motivo: 'numero_ambigu', tenants: permitidos };
  return { ok: false, motivo: 'numero_nao_autorizado' };
}

/** Status da conta e do tenant precisam permitir escrita. */
function verificarEstado(user, tenant) {
  if (!tenant) return { ok: false, motivo: 'tenant_inexistente' };
  if (tenant.status === 'inativo' || tenant.status === 'bloqueado') {
    return { ok: false, motivo: 'tenant_inativo' };
  }
  if (tenant.billingState === 'bloqueado' || tenant.billingState === 'somente_leitura') {
    return { ok: false, motivo: 'tenant_bloqueado' };
  }
  if (user && ['inativo', 'bloqueado', 'desativado'].includes(String(user.status || '').toLowerCase())) {
    return { ok: false, motivo: 'usuario_inativo' };
  }
  return { ok: true };
}

/** O trial venceu e o tenant ainda não fez upgrade. */
function trialEncerrado(tenant) {
  if (!tenant || normalizarPlano(tenant.plano) !== 'free_trial') return false;
  const expiracao = Number(tenant.trialExpiracao);
  return expiracao > 0 && Date.now() >= expiracao;
}

/**
 * Registra a última mensagem recebida por número, para o painel do cliente
 * conseguir testar o cadastro ("envie OI e verifique o recebimento").
 * Falhas aqui nunca podem derrubar o webhook.
 */
async function registrarAtividade(db, tenantId, telefone, status, extra = {}) {
  const numero = chaveTelefone(telefone);
  if (!db || !tenantId || !numero) return;
  // wa_id real como a Meta registra o número (com ou sem o nono dígito):
  // é o destino que entrega no envio proativo. Cadastro com 9 de quem
  // está registrado sem 9 é aceito pela Graph API e morre na entrega.
  const digitos = String(telefone == null ? '' : telefone).replace(/\D/g, '');
  const waId = digitos.length >= 12 && digitos.length <= 13 && digitos.startsWith('55')
    ? digitos
    : '';
  try {
    await db.ref(`whatsapp_atividade/${tenantId}/${numero}`).update({
      ultimaMensagemEm: Date.now(),
      ultimoStatus: String(status || '').slice(0, 40),
      ...(waId ? { waId } : {}),
      ...extra
    });
  } catch (err) {
    console.warn('[WhatsApp] Falha ao registrar atividade:', err && (err.message || err));
  }
}

function chaveDedup(msgId) {
  return String(msgId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
}

/** Reserva o msg.id antes de processar; transação impede duas instâncias. */
async function reservarMensagem(db, msgId) {
  const chave = chaveDedup(msgId);
  if (!chave) return { ok: true, ref: null }; // payload sem id: não bloqueia legados
  const ref = db.ref(`whatsapp_messages/${chave}`);
  if (typeof ref.transaction === 'function') {
    const tx = await ref.transaction((atual) => (atual ? undefined : { recebidaEm: Date.now(), status: 'processing' }));
    if (!tx.committed) return { ok: false, ref };
  } else {
    const snap = await ref.once('value');
    if (snap.exists()) return { ok: false, ref };
    await ref.set({ recebidaEm: Date.now(), status: 'processing' });
  }
  return { ok: true, ref };
}

async function concluirMensagem(ref, status) {
  if (!ref || typeof ref.update !== 'function') return;
  try {
    await ref.update({ status, concluidaEm: Date.now() });
  } catch (_) {
    // A reserva expira sozinha via job de limpeza; não pode falhar a resposta.
  }
}

/**
 * Mensagem de boas-vindas de primeiro contato (inicializador).
 *
 * No primeiro contato de um número, o bot envia UMA mensagem de boas-vindas
 * com o e-mail de contato — uma única vez por telefone, para sempre. O
 * registro é global por telefone (`whatsapp_boasvindas/<numero>`), não por
 * tenant, porque o remetente desconhecido (cliente novo) ainda não tem tenant.
 *
 * A reserva é atômica (transação, como `reservarMensagem`): duas entregas
 * concorrentes do primeiro contato não enviam a boas-vindas duas vezes.
 * Falha ao registrar ou ao enviar nunca derruba o webhook.
 */
const TEXTO_BOAS_VINDAS =
  'Olá! Este é o WhatsApp do ObraReal, sistema de gestão de obras. ' +
  'Para falar com a gente: contato@obrareal.com ou https://obrareal.com.';

async function enviarBoasVindasSePrimeiroContato(db, from, responder) {
  const numero = normalizarTelefone(from);
  if (!db || !numero || typeof responder !== 'function') return false;
  const ref = db.ref(`whatsapp_boasvindas/${numero}`);
  let reivindicado = false;
  try {
    if (typeof ref.transaction === 'function') {
      const tx = await ref.transaction((atual) => (atual
        ? undefined
        : { recebidaEm: Date.now(), primeiraMensagemEm: Date.now() }));
      reivindicado = !!tx.committed;
    } else {
      const snap = await ref.once('value');
      if (snap.exists()) return false;
      await ref.set({ recebidaEm: Date.now(), primeiraMensagemEm: Date.now() });
      reivindicado = true;
    }
  } catch (err) {
    console.warn('[WhatsApp] Falha ao registrar boas-vindas:', err && (err.message || err));
    return false;
  }
  if (!reivindicado) return false;
  try {
    await responder(from, TEXTO_BOAS_VINDAS);
  } catch (err) {
    console.warn('[WhatsApp] Falha ao enviar boas-vindas:', err && (err.message || err));
  }
  return true;
}

/**
 * Callbacks de status da Meta (sent/delivered/read/failed) de mensagens
 * que NÓS enviamos. Sem logar isso, "enviado" no log do job não prova
 * entrega: a Graph API aceita destino com nono dígito de número
 * registrado sem ele e a falha (ex.: 131026) só aparece aqui.
 * Não loga número do destinatário nem conteúdo — só id, status e erro.
 */
function extrairStatusCallbacks(body) {
  if (!body || body.object !== 'whatsapp_business_account') return [];
  const callbacks = [];
  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    for (const mudanca of (entry && Array.isArray(entry.changes)) ? entry.changes : []) {
      const statuses = mudanca && mudanca.value && mudanca.value.statuses;
      for (const st of Array.isArray(statuses) ? statuses : []) {
        if (!st || !st.status) continue;
        const erro = Array.isArray(st.errors) && st.errors[0] ? st.errors[0] : null;
        callbacks.push({
          id: String(st.id || ''),
          status: String(st.status),
          erroCodigo: erro && erro.code != null ? String(erro.code) : '',
          erroTitulo: erro ? String(erro.title || erro.message || '').slice(0, 120) : ''
        });
      }
    }
  }
  return callbacks;
}

function logarStatusCallbacks(body) {
  for (const cb of extrairStatusCallbacks(body)) {
    const erro = cb.erroCodigo ? ` erro=${cb.erroCodigo}${cb.erroTitulo ? ` (${cb.erroTitulo})` : ''}` : '';
    const linha = `[WhatsApp] Status de entrega: id=${cb.id || '-'} status=${cb.status}${erro}`;
    if (cb.status === 'failed') console.error(linha);
    else console.log(linha);
  }
}

/**
 * Orquestrador HTTP. `processar` e `responder` são injetados por index.js para
 * manter a lógica de negócio (GPT, tarefas, envio pela Graph) fora deste módulo.
 */
async function handleWhatsappWebhook(req, res, { db, secrets = {}, processar, responder }) {
  const { verifyToken, appSecret, wabaId, phoneNumberId } = secrets;

  if (req.method === 'GET') {
    const ok = validarVerifyToken(
      req.query && req.query['hub.verify_token'],
      verifyToken
    ) && String(req.query && req.query['hub.mode']) === 'subscribe';
    if (!ok) return res.status(403).send('Token inválido');
    return res.status(200).send(req.query['hub.challenge'] || '');
  }

  if (req.method !== 'POST') return res.status(405).send('Method not allowed');
  if (!validarAssinatura(req, appSecret)) {
    console.error('[WhatsApp] Assinatura inválida detectada.');
    return res.status(401).send('Invalid signature');
  }

  const mensagem = extrairMensagem(req.body);
  if (!mensagem) {
    // Callbacks de status (entregue/lido) não têm `messages`: responder 200
    // evita que a Meta fique reenviando um evento que não é para o bot.
    if (req.body && req.body.object === 'whatsapp_business_account') {
      logarStatusCallbacks(req.body);
      return res.status(200).send('EVENT_IGNORED');
    }
    return res.status(404).send('Not Found');
  }
  if (!validarOrigem(mensagem.entryId, mensagem.value, { wabaId, phoneNumberId })) {
    // IDs de WABA/número são identificadores públicos de configuração (não são
    // tokens): logá-los permite corrigir a config sem adivinhar qual está errada.
    const recebido = mensagem.value && mensagem.value.metadata && mensagem.value.metadata.phone_number_id;
    console.warn(
      `[WhatsApp] Origem não confere. ` +
      `recebido{waba:${mensagem.entryId || '-'}, telefone:${recebido || '-'}} ` +
      `esperado{waba:${wabaId || '(livre)'}, telefone:${phoneNumberId || '(livre)'}}`
    );
    return res.status(403).send('Origin not allowed');
  }

  const reserva = await reservarMensagem(db, mensagem.msgId);
  if (!reserva.ok) {
    // 200 evita que a Meta reenvie um evento já entregue.
    return res.status(200).send('DUPLICATE');
  }

  let respondido = false;
  let autorizacao = null;
  try {
    // Boas-vindas de primeiro contato, ANTES da autorização: o cliente novo
    // precisa receber a mensagem mesmo sem tenant; o trabalhador conhecido
    // recebe a boas-vindas e segue o fluxo normal da mensagem.
    const boasVindas = await enviarBoasVindasSePrimeiroContato(db, mensagem.from, responder);
    autorizacao = await autorizarRemetente(db, { from: mensagem.from });
    if (!autorizacao.ok) {
      console.warn(`[WhatsApp] Remetente não autorizado: ${autorizacao.motivo}`);
      if (boasVindas) {
        // Primeiro contato: só a boas-vindas, sem o texto de bloqueio.
        await concluirMensagem(reserva.ref, 'done');
        return res.status(200).send('WELCOME_SENT');
      }
      if (typeof responder === 'function') {
        await responder(mensagem.from, 'Número não autorizado. Fale com o administrador.');
        respondido = true;
      }
      await concluirMensagem(reserva.ref, 'rejected');
      // 200: já respondemos e a rejeição é permanente; 4xx faria a Meta reenviar
      // o mesmo evento por dias, repetindo a mensagem de bloqueio.
      return res.status(200).send('UNAUTHORIZED');
    }

    const tenantSnap = await db.ref(`tenants/${autorizacao.tenantId}`).once('value');
    const tenant = tenantSnap.val();
    const estado = verificarEstado(autorizacao.user, tenant);
    if (!estado.ok) {
      console.warn(`[WhatsApp] Tenant/usuário bloqueado: ${estado.motivo} (${autorizacao.tenantId})`);
      await registrarAtividade(db, autorizacao.tenantId, mensagem.from, estado.motivo, {
        origem: autorizacao.origem
      });
      if (typeof responder === 'function') {
        const texto = estado.motivo === 'usuario_inativo'
          ? 'Seu usuário está bloqueado para usar o WhatsApp. Fale com o administrador.'
          : 'A automação no WhatsApp está suspensa porque o plano ou o período de teste da empresa não está ativo. Fale com o administrador para regularizar.';
        await responder(mensagem.from, texto);
        respondido = true;
      }
      await concluirMensagem(reserva.ref, 'rejected');
      // Rejeição permanente: 200 evita reenvios da Meta por dias.
      return res.status(200).send('TENANT_BLOCKED');
    }

    // Automação no WhatsApp é recurso dos planos Pro e superiores. No teste
    // grátis ela funciona como prévia e é suspensa ao vencer o trial.
    if (!hasFeature('whatsapp.automacao', tenant.plano, tenant)) {
      const venceu = trialEncerrado(tenant);
      console.warn(
        `[WhatsApp] Plano sem automação: ${tenant.plano || 'sem_plano'}` +
        `${venceu ? ' (trial encerrado)' : ''} (${autorizacao.tenantId})`
      );
      await registrarAtividade(
        db, autorizacao.tenantId, mensagem.from, venceu ? 'trial_encerrado' : 'plano_bloqueado',
        { origem: autorizacao.origem }
      );
      if (typeof responder === 'function') {
        await responder(
          mensagem.from,
          venceu
            ? 'Seu período de teste terminou. A automação no WhatsApp é exclusiva dos planos Pro e superiores. Faça upgrade para continuar usando o bot.'
            : 'A automação no WhatsApp está disponível nos planos Pro e superiores. Fale com o administrador para fazer upgrade.'
        );
        respondido = true;
      }
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(200).send(venceu ? 'TRIAL_EXPIRED' : 'PLAN_NOT_ALLOWED');
    }

    if (mensagem.imagem && mensagem.imagem.id &&
        !urlAudioPermitida(`https://${DOMINIO_GRAPH}/v20.0/${encodeURIComponent(mensagem.imagem.id)}`)) {
      console.warn('[WhatsApp] URL de imagem rejeitada (host não permitido).');
      await registrarAtividade(db, autorizacao.tenantId, mensagem.from, 'imagem_invalida', {
        origem: autorizacao.origem
      });
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(400).send('Invalid image URL');
    }

    if (mensagem.audioUrl && !urlAudioPermitida(mensagem.audioUrl)) {
      console.warn('[WhatsApp] URL de áudio rejeitada (host não permitido).');
      await registrarAtividade(db, autorizacao.tenantId, mensagem.from, 'audio_invalido', {
        origem: autorizacao.origem
      });
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(400).send('Invalid audio URL');
    }

    // ACK somente depois de processar: falha devolve 5xx para a Meta reenviar
    // (a reserva é liberada no catch, então o retry não cai em DUPLICATE).
    await registrarAtividade(db, autorizacao.tenantId, mensagem.from, 'recebida', {
      origem: autorizacao.origem
    });
    await processar({
      from: mensagem.from,
      texto: mensagem.texto,
      audioUrl: mensagem.audioUrl,
      imagem: mensagem.imagem || null,
      tenantId: autorizacao.tenantId,
      user: autorizacao.user || {}
    });
    await registrarAtividade(db, autorizacao.tenantId, mensagem.from, 'processada', {
      origem: autorizacao.origem
    });
    await concluirMensagem(reserva.ref, 'done');
    return res.status(200).send('OK');
  } catch (err) {
    console.error('[WhatsApp] Erro no processamento:', err);
    // Captura de erro (inerte sem SENTRY_DSN; sem telefone/payload no evento).
    await require('./error-capture').captureException(err, {
      origem: 'whatsapp-webhook',
      tenantId: autorizacao && autorizacao.tenantId
    });
    if (autorizacao && autorizacao.ok) {
      await registrarAtividade(db, autorizacao.tenantId, mensagem.from, 'erro', {
        origem: autorizacao.origem
      });
    }
    if (reserva.ref && typeof reserva.ref.remove === 'function') {
      try { await reserva.ref.remove(); } catch (_) { /* reserva expira por TTL */ }
    }
    if (!respondido && typeof responder === 'function') {
      await responder(mensagem.from, 'Erro no servidor.').catch(() => {});
    }
    return res.status(500).send('Internal error');
  }
}

module.exports = {
  seguroEqual,
  validarVerifyToken,
  validarAssinatura,
  normalizarTelefone,
  variantesTelefone,
  chaveTelefone,
  extrairStatusCallbacks,
  normalizarListaTelefones,
  validarOrigem,
  extrairMensagem,
  urlAudioPermitida,
  autorizarRemetente,
  verificarEstado,
  trialEncerrado,
  registrarAtividade,
  chaveDedup,
  reservarMensagem,
  TEXTO_BOAS_VINDAS,
  enviarBoasVindasSePrimeiroContato,
  handleWhatsappWebhook,
  DOMINIO_GRAPH,
  LIMITE_AUDIO
};
