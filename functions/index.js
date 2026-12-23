// v2.1 - Percepção inteligente de nomes e respostas formatadas
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onValueWritten, onValueCreated } = require("firebase-functions/v2/database");
const { defineSecret } = require('firebase-functions/params');
// firebase-admin v14 expõe as APIs de forma modular (getDatabase/getAuth).
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getDatabase } = require('firebase-admin/database');
const axios = require('axios');
const { OpenAI } = require('openai');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { detectarEtapas, detectarPrioridade } = require('./whatsapp/obra-etapas');
const { identificarObraNoTexto } = require('./whatsapp/obra-texto');
const {
  detectarComandoConsulta,
  montarMenuBot,
  montarListaTarefas,
  montarPresencaHoje
} = require('./whatsapp/comandos');
const { vincularEtapaOrcamento } = require('./whatsapp/etapa-orcamento');
const { perguntarObra, resolverEscolhaObra, obrasNoEscopo } = require('./whatsapp/obra-pendente');
const {
  detectarComandoConcluir,
  concluirPorNumeros,
  gravarListaNumerada,
  enviarLembretesTarefasAtrasadas
} = require('./whatsapp/lembrete-tarefas');
const {
  detectarAcaoPendente,
  chaveRemetente,
  montarDraft,
  montarPreviewTarefa,
  formatarTextoTarefa
} = require('./whatsapp/tarefas');
const { tratarAcaoPendente } = require('./whatsapp/fluxo-tarefas');
const {
  extrairComandoTrabalhador,
  montarDraftTrabalhador,
  montarPreviewTrabalhador,
  norm: normTrabalhador
} = require('./whatsapp/trabalhador');
const {
  validarSolicitanteCadastro,
  mensagemMotivoCadastro
} = require('./whatsapp/fluxo-trabalhador');
const {
  extrairComandoFinanceiro,
  normalizarComandoFinanceiro,
  montarPreviewFinanceiro
} = require('./whatsapp/financeiro');
const {
  modoFinanceiro,
  validarSolicitanteFinanceiro,
  mensagemMotivoFinanceiro,
  prepararDraftFinanceiro,
  perguntarDestino,
  resolverEscolhaDestino
} = require('./whatsapp/fluxo-financeiro');
const { handleWhatsappWebhook, urlAudioPermitida, LIMITE_AUDIO, DOMINIO_GRAPH, verificarEstado, chaveTelefone, variantesTelefone } = require('./whatsapp_auth');
const { getStorage } = require('firebase-admin/storage');
const { handleKiwifyWebhook, reconciliarPagamentosPendentes } = require('./kiwify');
const { atualizarBillingStatesJob } = require('./billing');
const { hasFeature } = require('./plan_features');
const { criarUsuarioTenant } = require('./usuarios');
const { mintAutoLoginCode, exchangeAutoLoginCode } = require('./auto_login');
const { aoEscreverAprovacao, processarAprovacoesJob } = require('./aprovacoes');
const { avisarAdminsCorrecaoMedicao } = require('./whatsapp/aviso-correcao-medicao');
const { avisarAdminsAlteracoes, avisarAdminsMedicaoPendente } = require('./whatsapp/aviso-admin-alteracao');
const {
  detectarComandoAtivacao,
  mascararCodigoAtivacao,
  confirmarCodigoAtivacao,
  carregarEstadosAtivacao,
  numeroVerificado
} = require('./whatsapp/ativacao');
const { handleAdminRequest } = require('./super_admin');
const { handleCargoRequest } = require('./cargos');
const { handleAprovacaoRequest } = require('./aprovacoes-api');
const { avaliarSuperAdmin, normalizarRole } = require('./claims');
const {
  processarFotoObra,
  resolverDestinoFotoPendente,
  LIMITE_FOTO
} = require('./whatsapp/foto-obra');
const { processarDesfoqueRosto } = require('./whatsapp/desfoque-rosto');
const { consumirCota } = require('./abuso');
const { moduloEfetivo: moduloPermissaoEfetivo } = require('./permissoes');
const { executarLimpeza } = require('./retencao');

const OPENAI_KEY = defineSecret('OPENAI_KEY');
const META_ACCESS_TOKEN = defineSecret('META_ACCESS_TOKEN');
const META_PHONE_NUMBER_ID = defineSecret('META_PHONE_NUMBER_ID');
const META_VERIFY_TOKEN = defineSecret('META_VERIFY_TOKEN');
const META_APP_SECRET = defineSecret('META_APP_SECRET');
const META_WABA_ID = defineSecret('META_WABA_ID');
const KIWIFY_TOKEN = defineSecret('KIWIFY_TOKEN');
// Credenciais de leitura da API pública da Kiwify (painel super admin).
// O token do webhook (KIWIFY_TOKEN) NÃO serve para a API REST.
const KIWIFY_CLIENT_ID = defineSecret('KIWIFY_CLIENT_ID');
const KIWIFY_CLIENT_SECRET = defineSecret('KIWIFY_CLIENT_SECRET');
const KIWIFY_ACCOUNT_ID = defineSecret('KIWIFY_ACCOUNT_ID');
const KIWIFY_API_TOKEN = defineSecret('KIWIFY_API_TOKEN');

initializeApp();
const db = getDatabase();

// defineSecret().value() pode falhar quando o segredo não foi provisionado.
// No painel isso não pode derrubar a função: apenas desativa a integração.
function valorSegredo(secret) {
  try { return secret.value() || ''; } catch (_) { return ''; }
}

function getHojeBR() {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date()).split('/').reverse().join('-');
}

function formatarDataBR(isoStr) {
  if (!isoStr) return '';
  const partes = isoStr.split('-');
  if (partes.length !== 3) return isoStr;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

/** Extensão do arquivo temporário a partir do mime_type informado pela Meta. */
function extensaoAudioPorMime(mime) {
  const tipo = String(mime || '').toLowerCase();
  if (tipo.includes('mpeg') || tipo.includes('mp3')) return 'mp3';
  if (tipo.includes('mp4') || tipo.includes('m4a') || tipo.includes('aac')) return 'm4a';
  if (tipo.includes('wav')) return 'wav';
  if (tipo.includes('webm')) return 'webm';
  return 'ogg';
}

/**
 * A API de mídia da Meta é um endpoint de metadados: `GET /<media-id>` devolve
 * `{ url, mime_type }`; só então a URL devolvida é baixada. A URL de download
 * (lookaside.fbsbx.com) também é validada para não seguir um host arbitrário.
 */
async function resolverUrlAudio(audioUrl, token) {
  const parsed = new URL(String(audioUrl || ''));
  if (parsed.hostname !== DOMINIO_GRAPH) {
    return { url: audioUrl, contentType: '' };
  }
  const metadados = await axios.get(audioUrl, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    timeout: 20000
  });
  const url = metadados.data && metadados.data.url;
  const contentType = (metadados.data && metadados.data.mime_type) || '';
  if (!url) throw new Error('Metadados de mídia sem URL de download.');
  if (!urlAudioPermitida(url)) throw new Error('URL de mídia fora dos domínios permitidos.');
  return { url, contentType };
}

/** Baixa a foto da Meta pelo mesmo caminho do áudio (metadados + domínio). */
async function baixarFotoWhatsApp(imagem) {
  const token = valorSegredo(META_ACCESS_TOKEN);
  const mediaUrl = `https://${DOMINIO_GRAPH}/v20.0/${encodeURIComponent(imagem.id)}`;
  if (!urlAudioPermitida(mediaUrl)) throw new Error('URL de mídia fora dos domínios permitidos.');
  const { url: urlDownload, contentType } = await resolverUrlAudio(mediaUrl, token);
  const response = await axios.get(urlDownload, {
    responseType: 'arraybuffer',
    maxContentLength: LIMITE_FOTO,
    maxBodyLength: LIMITE_FOTO,
    timeout: 20000,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined
  });
  return { bytes: Buffer.from(response.data), contentType };
}

/**
 * Salva a foto em tenants/<id>/evidencias/, como o upload do app, com
 * token de download persistente (mesma URL que o SDK web devolve no
 * cliente) — URL assinada expiraria e a galeria quebraria depois.
 */
async function salvarFotoObra({ tenantId, bytes, contentType, extensao }) {
  const bucket = getStorage().bucket();
  const nome = `tenants/${tenantId}/evidencias/${Date.now()}_whatsapp_${crypto.randomUUID()}.${extensao}`;
  const tokenDownload = crypto.randomUUID();
  await bucket.file(nome).save(bytes, {
    metadata: {
      contentType,
      metadata: { firebaseStorageDownloadTokens: tokenDownload }
    }
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/` +
    `${encodeURIComponent(nome)}?alt=media&token=${tokenDownload}`;
}

/**
 * Detecção de rostos na Google Cloud Vision (só caixas, sem
 * reconhecimento). Autentica com a identidade da própria function
 * (ADC) — nenhuma chave nova. Requer a Vision API ativada no projeto
 * e a identidade com permissão de usar o serviço; sem isso a chamada
 * falha e o fluxo da foto é fail-closed (não publica o original).
 * Custo: 1.000 fotos/mês grátis no projeto, depois US$ 0,0015/foto.
 * `sharp` e `google-auth-library` são requeridos tardiamente para
 * não pesar o cold start das demais functions.
 */
let visionAuthPromise = null;
async function detectarRostosVision(bytes) {
  if (!visionAuthPromise) {
    visionAuthPromise = (async () => {
      const { GoogleAuth } = require('google-auth-library');
      const auth = new GoogleAuth({
        scopes: ['https://www.googleapis.com/auth/cloud-vision']
      });
      return auth.getClient();
    })();
  }
  const client = await visionAuthPromise;
  const token = await client.getAccessToken();
  const accessToken = typeof token === 'string' ? token : token && token.token;
  if (!accessToken) throw new Error('Sem token para a Vision API.');
  const resposta = await axios.post(
    'https://vision.googleapis.com/v1/images:annotate',
    {
      requests: [{
        image: { content: Buffer.from(bytes).toString('base64') },
        features: [{ type: 'FACE_DETECTION', maxResults: 50 }]
      }]
    },
    {
      timeout: 20000,
      headers: { Authorization: `Bearer ${accessToken}` },
      maxContentLength: 2 * 1024 * 1024
    }
  );
  return resposta.data;
}

function processarDesfoqueFoto({ bytes }) {
  return processarDesfoqueRosto({ bytes, detectarRostos: detectarRostosVision });
}

/** Apaga uma foto recém-salva que não foi anexada (órfã no bucket). */
async function excluirFotoObra(url) {
  const m = String(url || '').match(/\/o\/([^?]+)/);
  if (!m) return;
  const nome = decodeURIComponent(m[1]);
  if (!nome.startsWith('tenants/') || !nome.includes('/evidencias/')) return;
  await getStorage().bucket().file(nome).delete({ ignoreNotFound: true });
}

function parseDataFromText(texto) {
  if (/ontem/i.test(texto)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(d).split('/').reverse().join('-');
  }
  const match = texto.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (match) {
    let [, dia, mes, ano] = match;
    dia = dia.padStart(2, '0');
    mes = mes.padStart(2, '0');
    if (!ano) {
      const hoje = new Date();
      ano = hoje.getFullYear();
    }
    return `${ano}-${mes}-${dia}`;
  }
  return null;
}

function norm(str) {
  if (!str) return '';
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function levenshtein(a, b) {
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) matrix[i][j] = matrix[i - 1][j - 1];
      else matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1);
    }
  }
  return matrix[b.length][a.length];
}

function similarity(s1, s2) {
  const na = norm(s1), nb = norm(s2);
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) return 0.95;
  const dist = levenshtein(na, nb);
  const maxLen = Math.max(na.length, nb.length);
  return 1 - dist / maxLen;
}

function melhorMatch(termo, lista, getFn, threshold = 0.4) {
  let best = null, bestScore = threshold - 0.001;
  for (const item of lista) {
    const score = similarity(termo, getFn(item));
    if (score > bestScore) { bestScore = score; best = item; }
  }
  return best;
}

// ==================== WHATSAPP: GATE DE ESCRITA (PORTÃO DE APROVAÇÃO) ====================
// Modo de contorno do portão de aprovações (ADR-005): antes de gravar tarefa ou
// presença o servidor revalida estado do tenant, módulo ativo e escopo da obra.
// Escrita sem autoridade decisora é recusada antes de atingir o Admin SDK
// (que ignora as rules do cliente e aplicaria qualquer payload).
// Escrita geral pelo bot = módulo bot_whatsapp da matriz editável
// (padrão: engenheiro/RH escrevem; encarregado/comprador não).

async function podeRegistrarEscrita(db, tenantId, user = {}, obraCod, opcoes = {}) {
  const tenant = (await db.ref(`tenants/${tenantId}`).once('value')).val() || {};
  const autorizacao = verificarEstado(user, tenant);
  if (!autorizacao.ok) return autorizacao;

  const modulo = hasFeature('whatsapp.automacao', tenant.plano, tenant);
  if (!modulo) return { ok: false, motivo: 'modulo_inativo' };

  const papelBruto = String(user?.papelRole || user?.role || '').toLowerCase();
  const papel = papelBruto === 'mestre' ? 'encarregado' : papelBruto;
  // Cadastro de trabalhador é escrita que o encarregado pode pedir pelo
  // bot — e mesmo assim só como solicitação de aprovação (quem grava é o
  // administrador que decide, igual ao painel). Foto de obra é a segunda
  // exceção, só para enviar foto (fase 1, 23/12/2026): não abre escrita
  // geral para o encarregado (F7 continua valendo para o resto).
  const configPermissoes = tenant?.config?.permissoesRoles || null;
  const autorizado = moduloPermissaoEfetivo(papel, 'bot_whatsapp', { config: configPermissoes })
    || (opcoes.cadastroTrabalhador === true && papel === 'encarregado')
    || (opcoes.fotoObra === true && papel === 'encarregado');
  if (!autorizado) return { ok: false, motivo: 'sem_autoridade' };

  if (obraCod) {
    const permitidas = new Set((user?.obrasPermitidas || []).map(String));
    if (user?.acessoObras === 'especificas' && permitidas.size > 0 && !permitidas.has(String(obraCod))) {
      return { ok: false, motivo: 'obra_fora_do_escopo' };
    }
  }

  return { ok: true, tenantId };
}

exports.whatsappWebhook = onRequest({
  secrets: [OPENAI_KEY, META_ACCESS_TOKEN, META_PHONE_NUMBER_ID, META_VERIFY_TOKEN, META_APP_SECRET, META_WABA_ID],
  // A Meta chama o webhook server-to-server: CORS aberto só ampliava a superfície.
  cors: false,
  memory: '512MiB',
  timeoutSeconds: 60,
  minInstances: 0,
  maxInstances: 5
}, async (req, res) => {
  return handleWhatsappWebhook(req, res, {
    db: getDatabase(),
    secrets: {
      verifyToken: valorSegredo(META_VERIFY_TOKEN),
      appSecret: valorSegredo(META_APP_SECRET),
      wabaId: valorSegredo(META_WABA_ID),
      phoneNumberId: valorSegredo(META_PHONE_NUMBER_ID)
    },
    responder: responderWhatsApp,
    processar: processarMensagem
  });
});

/**
 * Processa uma mensagem JÁ autorizada por whatsapp_auth.js.
 * `tenantId`/`user` vêm da resolução estrita feita no handler; nada aqui decide
 * permissão (o Admin SDK ignoraria as rules de qualquer forma).
 */
async function processarMensagem({ from, texto, audioUrl, imagem, tenantId, user = {}, responder: responderInjetado } = {}) {
  let textoTarefa = texto;
  const responder = typeof responderInjetado === 'function' ? responderInjetado : responderWhatsApp;

  console.log(`📡 Mensagem de ${from}: ${mascararCodigoAtivacao(textoTarefa)}`);
  if (!from) return;

  if (!tenantId) {
    console.warn('[WhatsApp] processarMensagem chamado sem tenant autorizado.');
    return;
  }

  try {
    const db = getDatabase();
    const phoneId = String(from).replace(/\D/g, '');

    const chamarFotoObra = (extra = {}) => processarFotoObra({
      db, tenantId, user, from,
      responder, podeRegistrarEscrita,
      baixarFoto: baixarFotoWhatsApp,
      salvarFoto: salvarFotoObra,
      excluirFoto: excluirFotoObra,
      processarDesfoque: processarDesfoqueFoto,
      consumirCota,
      ...extra
    });

    // Foto de obra: legenda identifica a obra e, sem código de tarefa,
    // o bot pergunta o destino numa lista numerada (tarefa aberta, nova
    // tarefa ou galeria) antes de baixar/gravar. Código TF### na legenda
    // segue como atalho direto.
    if (imagem && imagem.id) {
      await chamarFotoObra({ imagem });
      return;
    }

    if (audioUrl) {
      // Defesa em profundidade: o handler já validou a origem da URL.
      if (!urlAudioPermitida(audioUrl)) {
        console.warn('[WhatsApp] URL de áudio recusada fora do domínio da Meta.');
        return;
      }
      console.log('🎙️ Baixando áudio...');
      const openai = new OpenAI({ apiKey: valorSegredo(OPENAI_KEY) });
      const token = valorSegredo(META_ACCESS_TOKEN);
      const { url: urlDownload, contentType } = await resolverUrlAudio(audioUrl, token);
      const response = await axios.get(urlDownload, {
        responseType: 'arraybuffer',
        maxContentLength: LIMITE_AUDIO,
        maxBodyLength: LIMITE_AUDIO,
        timeout: 20000,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      });
      const bytes = Buffer.from(response.data);
      if (bytes.length > LIMITE_AUDIO) throw new Error('Áudio excede o limite permitido.');
      const tempFilePath = path.join(os.tmpdir(), `audio-${crypto.randomUUID()}.${extensaoAudioPorMime(contentType)}`);
      try {
        fs.writeFileSync(tempFilePath, bytes);
        // Upload para o Storage do Firebase: a URL de mídia da Meta expira e não
        // deve ser a fonte usada para transcrição/armazenamento.
        const bucket = getStorage().bucket();
        const nomeAudio = `audios/${crypto.randomUUID()}.ogg`;
        await bucket.file(nomeAudio).save(bytes, { metadata: { contentType } });
        // Admin SDK não tem o método de URL de download do SDK web: usar URL assinada.
        const [urlAudioStorage] = await bucket.file(nomeAudio).getSignedUrl({
          action: 'read',
          expires: Date.now() + 7 * 24 * 60 * 60 * 1000 // 7 dias
        });
        try { await db.ref(`tenants/${tenantId}/tarefas_pendentes/${from}/audioUrl`).set(urlAudioStorage); } catch (_) { /* best effort */ }
        const transcription = await openai.audio.transcriptions.create({ file: fs.createReadStream(tempFilePath), model: "whisper-1", language: "pt" });
        textoTarefa = transcription.text;
        console.log(`📝 Transcrito: "${mascararCodigoAtivacao(textoTarefa)}"`);
      } finally {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      }
    }

    if (!textoTarefa) return;

    const txt = textoTarefa.trim();
    const txtUpper = txt.toUpperCase();

    // Ativação obrigatória do vínculo: ATIVAR <codigo> é resolvido antes
    // de qualquer outra intenção (não vira tarefa via GPT nem consome
    // confirmação pendente). Só o número vinculado ativa o próprio vínculo.
    if (!audioUrl && detectarComandoAtivacao(txt)) {
      const resultado = await confirmarCodigoAtivacao({
        db, tenantId, from, texto: txt
      });
      if (resultado) {
        await responder(phoneId, resultado.mensagem);
        return;
      }
    }

    // Pergunta de destino financeiro ambíguo aguardando resposta: o
    // número/nome retoma o comando original com o destino escolhido.
    // Comando novo abandona a pergunta (resolver devolve null).
    let dadosDestinoPendente = null;
    const destinoPendente = await resolverEscolhaDestino({ db, tenantId, from, txt });
    if (destinoPendente) {
      if (destinoPendente.cancelado) { await responder(phoneId, 'Ok, cancelei o lançamento.'); return; }
      if (destinoPendente.aviso) { await responder(phoneId, destinoPendente.aviso); return; }
      dadosDestinoPendente = destinoPendente.dados;
    }

    // Resposta à lista de destinos da foto: o número escolhe a tarefa,
    // a tarefa nova ou a galeria; CANCELAR descarta a foto. Antes de
    // CONFIRMAR/CONCLUIR para o número não virar outra intenção.
    const destinoFoto = await resolverDestinoFotoPendente({ db, tenantId, from, txt });
    if (destinoFoto) {
      if (destinoFoto.cancelado) {
        await responder(phoneId, 'Ok, cancelei o registro da foto. Nada foi salvo.');
        return;
      }
      if (destinoFoto.expirado) {
        await responder(phoneId,
          '⌛ A escolha do destino da foto expirou. Envie a foto de novo, por favor.');
        return;
      }
      if (destinoFoto.aviso) { await responder(phoneId, destinoFoto.aviso); return; }
      await chamarFotoObra({
        imagem: destinoFoto.dados.foto,
        obraEscolhida: destinoFoto.dados.obra?.cod || destinoFoto.dados.obra?.nome,
        destinoEscolhido: destinoFoto.dados.destinoEscolhido
      });
      return;
    }

    // Se existe uma tarefa aguardando confirmação, CONFIRMAR/CANCELAR/EDITAR
    // são resolvidos antes de qualquer outra intenção.
    const acaoPendente = detectarAcaoPendente(txt);
    if (acaoPendente) {
      const tratado = await tratarAcaoPendente({
        db,
        tenantId,
        from,
        user,
        acao: acaoPendente,
        responder,
        phoneId,
        podeRegistrarEscrita,
        hoje: getHojeBR()
      });
      if (tratado) return;
    }

    // CONCLUIR n: encerra tarefa da última lista numerada enviada a este
    // número (lembrete das 8h ou comando TAREFA). Antes de qualquer outra
    // detecção para não virar criação de tarefa via GPT.
    const numerosConcluir = detectarComandoConcluir(txt);
    if (numerosConcluir !== null) {
      const resposta = await concluirPorNumeros({
        db, tenantId, from, user, numeros: numerosConcluir,
        hoje: getHojeBR(), podeRegistrarEscrita
      });
      await responder(phoneId, resposta);
      return;
    }

    const isTextoCurto = !audioUrl && txt.length < 200;
    let dados = null;
    let usarGPT = true;

    // Continuação de "em qual obra?": a resposta com número/nome retoma o
    // comando original (tarefa/ponto) já com a obra escolhida, sem passar
    // pela detecção local nem pelo GPT. CONFIRMAR/EDITAR/CANCELAR do
    // rascunho foram resolvidos acima; CANCELAR aqui cancela a pergunta.
    const pendente = dadosDestinoPendente
      ? { dados: dadosDestinoPendente }
      : await resolverEscolhaObra({ db, tenantId, from, txt });
    if (pendente) {
      if (pendente.cancelado) { await responder(phoneId, 'Ok, cancelei o lançamento.'); return; }
      if (pendente.aviso) { await responder(phoneId, pendente.aviso); return; }
      // Retomada da foto aguardando obra: com a obra escolhida, o fluxo
      // segue para a lista de destinos (ou o atalho com código).
      if (pendente.dados && pendente.dados.intencao === 'foto_obra' && pendente.dados.foto) {
        await chamarFotoObra({
          imagem: pendente.dados.foto,
          obraEscolhida: pendente.dados.foto.obra_nome
        });
        return;
      }
      dados = pendente.dados;
      usarGPT = false;
    }

    if (isTextoCurto && !dados) {
      const matchTarefa = txt.replace(/^(TAREFA| TAREFAS?)\s*-?\s*/i, '').trim();
      const matchPonto = txt
        .replace(/^(PONTO|PRESENÇA|ENTRADA|SAÍDA|FALTA)\s*/i, '')
        .replace(/\b(presente|falta|sa[ií]da|entrada|meio\s*per[ií]odo)\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

      const comandoConsulta = detectarComandoConsulta(txt);
      if (comandoConsulta) {
        dados = { intencao: comandoConsulta === 'menu' ? 'menu' : 'listar_tarefas' };
        usarGPT = false;
      } else if (txt.match(/^TAREFA\b/i) && !txtUpper.includes('LISTA')) {
        const isObra = matchTarefa.includes(' - ') ? matchTarefa.split(' - ')[0].trim() : null;
        const titulo = isObra ? matchTarefa.split(' - ').slice(1).join(' - ').trim() : matchTarefa;
        const etapas = detectarEtapas(titulo);
        dados = { intencao: 'criar_tarefa', tarefa: { titulo, obra_nome: isObra }, _etapas: etapas };
        usarGPT = false;
      } else if (txtUpper.match(/^PONTO\s/i) || txtUpper.match(/^PRESEN/i)) {
        const presenca = txtUpper.includes('SAÍTA') || txtUpper.includes('SAÍDA') ? 'Saída' : txtUpper.includes('FALTA') ? 'Falta' : 'Presente';
        // Sintaxe: PONTO <Obra> - <nome> [e <nome>] [Presente|Falta|Saída]
        let obraNome = null;
        let nomesTexto = matchPonto;
        if (matchPonto.includes(' - ')) {
          const partes = matchPonto.split(' - ');
          obraNome = partes[0].trim();
          nomesTexto = partes.slice(1).join(' - ').trim();
        }
        const nomes = nomesTexto
          ? nomesTexto.split(/\s*,\s*|\s+e\s+/i).map(n => n.trim()).filter(Boolean)
          : ['Equipe'];
        dados = { intencao: 'lancar_ponto', ponto: { trabalhadores: nomes, presenca, obra_nome: obraNome } };
        usarGPT = false;
      } else if (extrairComandoTrabalhador(txt)) {
        dados = { intencao: 'cadastrar_trabalhador', trabalhador: extrairComandoTrabalhador(txt) };
        usarGPT = false;
      } else if (extrairComandoFinanceiro(txt, { hoje: getHojeBR() })) {
        dados = {
          intencao: 'lancar_financeiro',
          financeiro: extrairComandoFinanceiro(txt, { hoje: getHojeBR() })
        };
        usarGPT = false;
      } else if (txtUpper === 'OI' || txtUpper === 'OLA' || txtUpper.match(/^BOM DIA/i)) {
        dados = { intencao: 'consultar' };
        usarGPT = false;
      } else if (txtUpper === 'PONTO' || txtUpper === 'PRESENÇA') {
        dados = { intencao: 'consultar_ponto' };
        usarGPT = false;
      } else if (txtUpper.includes('TAREFA')) {
        dados = { intencao: 'consultar' };
        usarGPT = false;
      } else {
        const etapas = detectarEtapas(txt);
        if (etapas.length > 0) {
          dados = { intencao: 'criar_tarefa', tarefa: { titulo: txt, obra_nome: null }, _etapas: etapas };
          usarGPT = false;
        }
      }
    }

    const dataHojeBR = getHojeBR();

    if (!dados) {
      const comandoFinanceiro = extrairComandoFinanceiro(txt, { hoje: dataHojeBR });
      if (comandoFinanceiro && Number(comandoFinanceiro.valor) > 0) {
        dados = { intencao: 'lancar_financeiro', financeiro: comandoFinanceiro };
        usarGPT = false;
      }
    }

    if (!dados) {
      const prompt = `Você é um assistente de gestão de obras. Extraia as informações da mensagem para o seguinte formato JSON:
      { 
        "intencao": "lancar_ponto" | "criar_tarefa" | "cadastrar_trabalhador" | "lancar_financeiro" | "consultar", 
        "ponto": { 
          "trabalhadores": ["Nomes mencionados"], 
          "presenca": "Presente" | "Falta" | "Meio período", 
          "obra_nome": "Nome da obra mencionado (ex: Timbumba, Fachada, etc)", 
          "data": "${dataHojeBR}" 
        }, 
        "tarefa": { 
          "titulo": "Descrição clara da tarefa", 
          "obra_nome": "Nome da obra mencionado" 
        },
        "trabalhador": {
          "nome": "Nome do trabalhador",
          "funcao": "Função/cargo mencionado (pedreiro, servente, etc.) ou vazio",
          "obra_nome": "Nome da obra mencionado",
          "diaria": 0
        },
        "financeiro": {
          "tipo": "adiantamento" | "pagamento" | "despesa" | "entrada",
          "valor": 0,
          "nome_destino": "Nome de quem recebe/paga, ou vazio",
          "descricao": "Descrição curta do lançamento",
          "obra_nome": "Nome da obra mencionado",
          "data": "${dataHojeBR}",
          "status": "Pago" | "Pendente"
        }
      }
      Instruções:
      - Se a mensagem for "Oi", "Bom dia", etc, intencao = "consultar".
      - Se a mensagem pedir para adicionar/criar/registrar/abrir uma tarefa, intencao = "criar_tarefa".
      - Se o usuário pedir para ADICIONAR/CADASTRAR/INCLUIR um trabalhador, funcionário, peão ou colaborador, intencao = "cadastrar_trabalhador" (NUNCA "criar_tarefa").
      - Em "trabalhador teste", o nome do trabalhador é "teste" (a palavra após "trabalhador" é o nome).
      - Use "criar_tarefa" apenas quando a mensagem descrever um serviço/atividade a executar (ex.: "fazer reboco no banheiro").
      - Se a mensagem registrar dinheiro (adiantamento, pagamento, despesa, gasto, entrada/recebimento com valor), intencao = "lancar_financeiro" (NUNCA "criar_tarefa"). Em "financeiro.valor", coloque só o número em reais (ex.: 600 ou 1234.56); se não houver valor, use 0. Em "financeiro.nome_destino", coloque o nome de quem recebe exatamente como falado; se não houver, use vazio.
      - No campo "trabalhadores", se disser "toda a equipe", tente identificar se há nomes específicos ou use a frase.
      - Em "tarefa.titulo", coloque somente a descrição da tarefa: sem o verbo "adicionar tarefa" e sem o nome da obra.
      - Em "tarefa.obra_nome", coloque o nome/código da obra exatamente como o usuário falou; se não houver, use null.
      - Seja inteligente ao extrair o nome da obra, ignore preposições como "na", "da", "em".
      - Nunca invente uma obra que não foi mencionada.
      
      Mensagem do usuário: "${textoTarefa}"`;

      const openai = new OpenAI({ apiKey: OPENAI_KEY.value() });
      const gptRes = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "Você é um especialista em extração de dados JSON para construção civil. Retorne apenas o objeto JSON, sem explicações." },
          { role: "user", content: prompt }
        ],
        response_format: { type: "json_object" }
      });

      dados = JSON.parse(gptRes.choices[0].message.content);
      console.log(`🤖 GPT JSON:`, JSON.stringify(dados));
      // Um JSON sem intenção válida não pode derrubar o processamento.
      if (!dados || typeof dados !== 'object' ||
        !['lancar_ponto', 'criar_tarefa', 'cadastrar_trabalhador', 'lancar_financeiro', 'consultar', 'consultar_ponto'].includes(dados.intencao)) {
        dados = { intencao: 'consultar' };
      }
    } else {
      console.log(`🔍 Detecção local:`, JSON.stringify(dados));
    }

    let obrasAtivasDaBusca = [];
    const buscarObra = async () => {
      const nomeOuId = dados.tarefa?.obra_nome || dados.ponto?.obra_nome || dados.trabalhador?.obra_nome || dados.financeiro?.obra_nome;

      const obrasSnap = await db.ref(`tenants/${tenantId}/obras`).once('value');
      console.log(`🔍 DB path: tenants/${tenantId}/obras`);
      const obras = obrasSnap.val() || [];
      const listaObras = Array.isArray(obras) ? obras : Object.values(obras);

      // Filtrar obras ativas com mais flexibilidade no status
      const listaAtivas = listaObras.filter(o => o && (
        ['ativa', 'em andamento', 'planejada', 'execucao'].includes(norm(o.status))
      ));
      obrasAtivasDaBusca = listaAtivas;

      // Sem obra na mensagem: assume a única obra ativa; com várias, pede o nome.
      if (!nomeOuId || nomeOuId === 'nao_informada') {
        // Texto livre (ex.: detecção local sem GPT, ou transcrição de áudio):
        // tenta identificar uma obra ativa mencionada na própria mensagem
        // antes de desistir (regressão do b836996, que deixou obra_nome: null).
        const obraNoTexto = identificarObraNoTexto(textoTarefa, listaAtivas);
        if (obraNoTexto) {
          console.log(`🔍 Obra identificada no texto:`, obraNoTexto.nome);
          return obraNoTexto;
        }
        return listaAtivas.length === 1 ? listaAtivas[0] : null;
      }

      console.log(`🔍 Debug busca obra: "${nomeOuId}" | Total: ${listaObras.length} | Ativas: ${listaAtivas.length}`);
      console.log(`🔍 Obras ativas:`, listaAtivas.map(o => ({ nome: o.nome, cod: o.cod, status: o.status })));

      // 1. Busca exata (Nome, Código ou ID)
      const buscaNorm = norm(nomeOuId);
      const exata = listaAtivas.find(o =>
        norm(o.nome) === buscaNorm ||
        norm(o.cod) === buscaNorm ||
        o._id === nomeOuId
      );
      console.log(`🔍 Busca exata: "${buscaNorm}" | Encontrada:`, exata ? exata.nome : 'null');
      if (exata) return exata;

      // 2. Busca por contém (ex: usuário disse "Timbumba" e a obra chama "Residencial Timbumba")
      const contem = listaAtivas.find(o => norm(o.nome).includes(buscaNorm));
      console.log(`🔍 Busca contém: "${buscaNorm}" | Encontrada:`, contem ? contem.nome : 'null');
      if (contem) return contem;

      // 3. Busca por similaridade (Fuzzy) - Threshold baixo para captar erros de digitação
      return melhorMatch(nomeOuId, listaAtivas, o => o.nome, 0.3);
    };

    // Obra não identificada em tarefa/ponto: com mais de uma ativa, pergunta
    // qual é (lista no escopo de quem lança) e retoma o comando na resposta;
    // sem pergunta possível, mantém o erro orientando a sintaxe. O gate de
    // escrita roda antes de listar obras para não expor nomes a papel sem
    // autoridade; na retomada, o handler revalida o gate com a obra escolhida.
    async function tratarObraNaoIdentificada(motivo, instrucao) {
      const noEscopo = obrasNoEscopo(obrasAtivasDaBusca, user);
      if (obrasAtivasDaBusca.length > 1 && noEscopo.length > 0) {
        const gatePrevio = await podeRegistrarEscrita(db, tenantId, user, null);
        if (!gatePrevio.ok) {
          await responder(phoneId, '⚠️ A ação foi bloqueada pelo segurança do bot. Fale com o administrador.');
          return;
        }
        // Guarda o texto original (áudio transcrito ou digitado): na
        // retomada, a mensagem é só a resposta da obra, e a etapa citada
        // no comando precisa continuar disponível para o vínculo com o
        // orçamento.
        const pergunta = await perguntarObra({
          db, tenantId, from, dados: { ...dados, _textoOriginal: txt }, obras: noEscopo
        });
        await responder(phoneId, pergunta);
        return;
      }
      await responder(phoneId, `${motivo}\n${instrucao}`);
    }

    if (dados.intencao === 'criar_tarefa') {
      const descricaoVazia = !formatarTextoTarefa(dados.tarefa?.titulo);
      if (descricaoVazia) {
        await responder(phoneId, '📋 Qual a descrição da tarefa?\nEnvie: TAREFA <Obra> - <descrição>\nPara ver as abertas, envie só *TAREFA*.');
        return;
      }
      const obraMatch = await buscarObra();
      if (!obraMatch) {
        const alvo = dados.tarefa?.obra_nome;
        const motivo = alvo ? `Obra "${alvo}" não encontrada.` : 'Não identifiquei a obra.';
        await tratarObraNaoIdentificada(motivo, 'Envie: TAREFA <Obra> - <descrição>');
        return;
      }
      const gateEscrita = await podeRegistrarEscrita(db, tenantId, user, obraMatch?.cod);
      if (!gateEscrita.ok) {
        await responder(phoneId, gateEscrita.motivo === 'obra_fora_do_escopo'
          ? '⚠️ A ação foi bloqueada: a obra informada está fora do seu escopo de acesso.'
          : '⚠️ A ação foi bloqueada pelo segurança do bot. Fale com o administrador.');
        return;
      }
      // Nada é gravado em `tarefas` ainda: primeiro o usuário confere a obra,
      // a descrição e a etapa detectada. O rascunho fica no nó transitório
      // `tarefas_pendentes`, isolado por tenant e telefone.
      // Etapa: o vínculo com a etapa real do orçamento da obra vence o
      // catálogo de palavras-chave (pedido do Tony, 12/12/2026). O texto
      // casado é o comando inteiro (transcrição do áudio ou digitado, mais
      // o título extraído), porque a etapa citada pode não estar no título.
      // Leitura best-effort: sem orçamento/sem casamento, catálogo como
      // antes. A obra já passou pelo gate de escrita (escopo respeitado).
      const textoEtapa = `${dados._textoOriginal || txt} ${dados.tarefa.titulo || ''}`;
      const catalogo = dados._etapas?.[0] || detectarEtapas(dados.tarefa.titulo || '')[0] || null;
      let vinculo = null;
      try {
        const orcSnap = await db.ref(`tenants/${tenantId}/orcamento`).once('value');
        vinculo = vincularEtapaOrcamento(textoEtapa, orcSnap.val(), obraMatch);
      } catch (_) { /* sem vínculo: catálogo */ }
      const melhorEtapa = vinculo
        ? {
            etapa: vinculo.etapa,
            subEtapa: vinculo.subEtapa,
            // Frente do item do orçamento; sem ela, a frente do catálogo
            // continua como informação complementar, e por último a
            // subetapa/etapa vinculada.
            frente: vinculo.frente || catalogo?.frente || vinculo.subEtapa || vinculo.etapa,
            codigo: '',
            prioridade: catalogo?.prioridade,
            fonte: 'orcamento'
          }
        : (catalogo ? { ...catalogo, fonte: 'catalogo' } : null);
      const pedido = {
        obra: obraMatch,
        descricao: formatarTextoTarefa(dados.tarefa.titulo),
        etapa: melhorEtapa,
        prioridade: detectarPrioridade(textoEtapa) || catalogo?.prioridade || 'Média',
        // Prazo citado no comando ("amanhã", "até sexta", "20/12") vira
        // campo; sem citação, a prévia pergunta (PRAZO/SEM PRAZO).
        hoje: dataHojeBR,
        textoPrazo: dados._textoOriginal || txt
      };
      const draft = montarDraft({ pedido, user, from, textoOriginal: dados._textoOriginal || txt });
      await db.ref(`tarefas_pendentes/${tenantId}/${chaveRemetente(from)}`).set(draft);
      await responder(phoneId, montarPreviewTarefa(pedido));
      return;

    } else if (dados.intencao === 'cadastrar_trabalhador') {
      const nome = String(dados.trabalhador?.nome || '').trim();
      if (!nome) {
        await responder(phoneId, '👷 Qual o nome do trabalhador?\nEnvie: TRABALHADOR <nome> [como <função>] [na obra <obra>]');
        return;
      }
      const obraMatch = await buscarObra();
      if (dados.trabalhador?.obra_nome && !obraMatch) {
        await responder(phoneId, `Obra "${dados.trabalhador.obra_nome}" não encontrada.`);
        return;
      }
      const gateEscrita = await podeRegistrarEscrita(
        db, tenantId, user, obraMatch?.cod, { cadastroTrabalhador: true }
      );
      if (!gateEscrita.ok) {
        await responder(phoneId, gateEscrita.motivo === 'obra_fora_do_escopo'
          ? '⚠️ A ação foi bloqueada: a obra informada está fora do seu escopo de acesso.'
          : '⚠️ A ação foi bloqueada pelo segurança do bot. Fale com o administrador.');
        return;
      }
      // Admin grava direto; encarregado/engenheiro/RH viram solicitação de
      // aprovação (validarSolicitanteCadastro refaz as travas das rules:
      // módulo Funcionários do RH, escopo de obras, uid do solicitante).
      const validacao = await validarSolicitanteCadastro({
        db, tenantId, user, obraCod: obraMatch?.cod || ''
      });
      if (!validacao.ok) {
        await responder(phoneId, mensagemMotivoCadastro(validacao.motivo));
        return;
      }
      const trabSnap = await db.ref(`tenants/${tenantId}/trabalhadores`).once('value');
      const listaTrabalhadores = Array.isArray(trabSnap.val())
        ? trabSnap.val()
        : Object.values(trabSnap.val() || {});
      const existente = listaTrabalhadores.find(t => t && normTrabalhador(t.nome) === normTrabalhador(nome));
      if (existente) {
        await responder(phoneId, `⚠️ *${existente.nome}* já está cadastrado (${existente.cod || 'sem código'}).`);
        return;
      }
      // Nada é gravado ainda: prévia + CONFIRMAR/EDITAR/CANCELAR, igual à
      // tarefa. O rascunho vive no mesmo nó transitório, por tenant/telefone.
      const draft = montarDraftTrabalhador({
        trabalhador: dados.trabalhador,
        obra: obraMatch,
        user,
        from,
        textoOriginal: txt,
        modo: validacao.modo
      });
      await db.ref(`tarefas_pendentes/${tenantId}/${chaveRemetente(from)}`).set(draft);
      await responder(phoneId, montarPreviewTrabalhador(draft));
      return;

    } else if (dados.intencao === 'lancar_financeiro') {
      const comando = normalizarComandoFinanceiro(dados.financeiro || {}, { hoje: dataHojeBR });
      // Papel sem acesso ao financeiro é recusado antes de qualquer busca,
      // para não expor obras/destinos a quem não pode lançar.
      const cfgFinSnap = await db.ref(`tenants/${tenantId}/config/permissoesRoles`).once('value')
        .catch(() => null);
      if (!modoFinanceiro(user, (cfgFinSnap && cfgFinSnap.val()) || null)) {
        await responder(phoneId, mensagemMotivoFinanceiro('sem_autoridade'));
        return;
      }
      if (!(Number(comando.valor) > 0)) {
        await responder(phoneId,
          '💸 Qual o valor do lançamento?\n' +
          'Envie: ADIANTAMENTO ao <nome> de R$ <valor> obra <obra>');
        return;
      }
      const obraMatch = await buscarObra();
      if (!obraMatch) {
        const alvo = comando.obra_nome;
        const motivo = alvo ? `Obra "${alvo}" não encontrada.` : 'Não identifiquei a obra.';
        await tratarObraNaoIdentificada(
          motivo, 'Envie: ADIANTAMENTO ao <nome> de R$ <valor> obra <obra>');
        return;
      }
      const gateEscrita = await podeRegistrarEscrita(db, tenantId, user, obraMatch?.cod);
      if (!gateEscrita.ok) {
        await responder(phoneId, gateEscrita.motivo === 'obra_fora_do_escopo'
          ? '⚠️ A ação foi bloqueada: a obra informada está fora do seu escopo de acesso.'
          : '⚠️ A ação foi bloqueada pelo segurança do bot. Fale com o administrador.');
        return;
      }
      // Admin grava direto; engenheiro/RH viram solicitação de aprovação
      // (validarSolicitanteFinanceiro refaz as travas das rules: módulo
      // Financeiro do RH, escopo de obras, uid do solicitante).
      const validacao = await validarSolicitanteFinanceiro({
        db, tenantId, user, obraCod: obraMatch?.cod || ''
      });
      if (!validacao.ok) {
        await responder(phoneId, mensagemMotivoFinanceiro(validacao.motivo));
        return;
      }
      // Destino: trabalhadores E empreiteiros do orçamento da obra.
      // Ambíguo pergunta com lista numerada; nada é gravado ainda.
      const preparado = await prepararDraftFinanceiro({
        db,
        tenantId,
        comando,
        obra: obraMatch,
        user,
        from,
        textoOriginal: txt,
        hoje: dataHojeBR,
        modo: validacao.modo,
        destinoEscolhido: dados.financeiro?.destinoEscolhido || null
      });
      if (preparado.ambiguo) {
        const pergunta = await perguntarDestino({
          db, tenantId, from, dados, candidatos: preparado.ambiguo
        });
        await responder(phoneId, pergunta);
        return;
      }
      await db.ref(`tarefas_pendentes/${tenantId}/${chaveRemetente(from)}`).set(preparado.draft);
      await responder(phoneId, montarPreviewFinanceiro(preparado.draft));
      return;

    } else if (dados.intencao === 'lancar_ponto') {
      const obraMatch = await buscarObra();
      if (!obraMatch) {
        const alvo = dados.ponto?.obra_nome;
        const motivo = alvo ? `Obra "${alvo}" não identificada.` : 'Não identifiquei a obra.';
        await tratarObraNaoIdentificada(motivo, 'Envie: PONTO <Obra> - <nome> Presente');
        return;
      }
      const gateEscrita = await podeRegistrarEscrita(db, tenantId, user, obraMatch?.cod);
      if (!gateEscrita.ok) {
        await responder(phoneId, gateEscrita.motivo === 'obra_fora_do_escopo'
          ? '⚠️ A ação foi bloqueada: a obra informada está fora do seu escopo de acesso.'
          : '⚠️ A ação foi bloqueada pelo segurança do bot. Fale com o administrador.');
        return;
      }

      const trabSnap = await db.ref(`tenants/${tenantId}/trabalhadores`).once('value');
      const trabalhadores = trabSnap.val() || [];
      const listaTrab = Array.isArray(trabalhadores) ? trabalhadores : Object.values(trabalhadores);
      const listaAtivos = listaTrab.filter(t => t && norm(t.status) === 'ativo');

      const presencaRef = db.ref(`tenants/${tenantId}/presenca`);
      const nomesTrab = dados.ponto?.trabalhadores || [];
      const dataLanc = dados.ponto?.data || dataHojeBR;
      const statusP = dados.ponto?.presenca || 'Presente';
      const resultados = [];
      const novos = [];

      for (const nomeB of nomesTrab) {
        const trab = melhorMatch(nomeB, listaAtivos, t => t.nome, 0.5);
        if (!trab) { resultados.push(`⚠️ "${nomeB}" não achado`); continue; }

        let total = 0, hnorm = 0;
        // CLT (vinculo + salario base): ponto alimenta o fechamento
        // mensal, nao gera diaria.
        const ehCLT = norm(trab.vinculo) === 'clt' && parseFloat(trab.salarioBase) > 0;
        if (statusP === 'Presente') { total = ehCLT ? 0 : (trab.diaria || 0); hnorm = 8; }
        else if (statusP === 'Meio período') { total = ehCLT ? 0 : (trab.diaria || 0) / 2; hnorm = 4; }
        else if (statusP === 'Falta') { total = 0; hnorm = 0; }

        novos.push({
          data: dataLanc, obra: obraMatch.cod || obraMatch._id, trab: trab.cod, nome: trab.nome,
          funcao: trab.funcao || '', vinculo: trab.vinculo || 'Informal', equipe: trab.equipe || '',
          entrada: statusP === 'Falta' ? '00:00' : '07:00', saida: statusP === 'Meio período' ? '12:00' : (statusP === 'Falta' ? '00:00' : '17:00'),
          hnorm, hextra: 0, presenca: statusP, diaria: parseFloat(trab.diaria) || 0, total: parseFloat(total),
          pgtoStatus: 'Pendente', valpago: 0, lancador: user?.nome || 'WhatsApp Bot',
          hrLanc: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date()),
          origem: 'WhatsApp', telefoneAutor: phoneId, _s: statusP
        });
      }

      if (novos.length > 0) {
        await presencaRef.transaction((current) => {
          let lista = Array.isArray(current) ? current : Object.values(current || {});
          for (const n of novos) {
            const idx = lista.findIndex(p => p && p.data === n.data && p.trab === n.trab);
            const { _s, ...final } = n;
            if (idx === -1) {
              lista.push(final);
              resultados.push(`✅ ${n.nome} (${n.funcao || '—'}) — ${_s}`);
            } else {
              lista[idx] = { ...lista[idx], ...final };
              resultados.push(`🔄 ${n.nome} (${n.funcao || '—'}) alterado para ${_s} em ${obraMatch.nome}`);
            }
          }
          return lista;
        });
      }
      const dataFmt = formatarDataBR(dataLanc);
      await responder(phoneId, `📋 Presença — ${dataFmt} · ${obraMatch.nome || ''}:\n${resultados.join('\n')}`);
    } else if (dados.intencao === 'consultar_ponto') {
      const [presencaSnap, obrasSnap] = await Promise.all([
        db.ref(`tenants/${tenantId}/presenca`).once('value'),
        db.ref(`tenants/${tenantId}/obras`).once('value')
      ]);
      const registros = presencaSnap.val() || [];
      const lista = Array.isArray(registros) ? registros : Object.values(registros);
      const doDia = lista.filter(r => r && r.data === dataHojeBR);
      await responder(phoneId, montarPresencaHoje(doDia, obrasSnap.val(), formatarDataBR(dataHojeBR)));
    } else if (dados.intencao === 'menu') {
      const cfgSnap = await db.ref(`tenants/${tenantId}/config/permissoesRoles`).once('value')
        .catch(() => null);
      await responder(phoneId, montarMenuBot(user, (cfgSnap && cfgSnap.val()) || null));
    } else if (dados.intencao === 'listar_tarefas') {
      const [tarefasSnap, obrasSnap] = await Promise.all([
        db.ref(`tenants/${tenantId}/tarefas`).once('value'),
        db.ref(`tenants/${tenantId}/obras`).once('value')
      ]);
      const obrasVal = obrasSnap.val() || [];
      const listaObras = Array.isArray(obrasVal) ? obrasVal : Object.values(obrasVal);
      const noEscopo = obrasNoEscopo(listaObras, user);
      const codsEscopo = new Set(noEscopo.map(o => String(o?.cod || '')));
      const tarefasVal = tarefasSnap.val() || [];
      const listaTarefas = (Array.isArray(tarefasVal) ? tarefasVal : Object.values(tarefasVal))
        .filter(t => t && (noEscopo.length === listaObras.length || codsEscopo.has(String(t.obra || ''))));
      const abertasOrdenadas = [...listaTarefas]
        .filter(t => t && !/conclu/i.test(String(t.status || '')) && String(t.desc || t.titulo || '').trim())
        .sort((a, b) => String(a.prazo || '9999').localeCompare(String(b.prazo || '9999')));
      if (abertasOrdenadas.length > 0) {
        await gravarListaNumerada({ db, tenantId, from, tarefas: abertasOrdenadas, origem: 'lista' });
      }
      const msgLista = montarListaTarefas(listaTarefas, listaObras);
      await responder(phoneId, abertasOrdenadas.length > 0
        ? msgLista + "\n\nPara encerrar, responda *CONCLUIR* + número (ex.: CONCLUIR 1)."
        : msgLista);
    } else if (dados.intencao === 'consultar') {
      await processarConsultaGeral(phoneId, tenantId, user, responder);
    }
  } catch (err) {
    console.error('Erro:', err);
    await responder(from, 'Erro no servidor.');
  }
}

/** A Graph API exige o número no formato E.164, sem o `+`. */
function telefoneE164(valor) {
  let digitos = String(valor == null ? '' : valor).replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
  return digitos;
}

/**
 * Envia pela Graph API e devolve { ok, messageId, erro }: quem chama
 * (lembrete das 8h) só conta "enviado" com ok. Aceite da Graph API
 * ainda não é entrega — o status final chega no callback do webhook
 * (logado em whatsapp_auth). Log sem número completo nem conteúdo.
 */
async function responderWhatsApp(para, msg, { tipo = 'text', templateName = 'relatorio_diario' } = {}) {
  const accessToken = META_ACCESS_TOKEN.value();
  const phoneNumberId = META_PHONE_NUMBER_ID.value();
  const mascarado = `•••${String(para == null ? '' : para).replace(/\D/g, '').slice(-4)}`;

  if (!accessToken || !phoneNumberId) {
    console.error('❌ Falta configuração da Meta (Token ou PhoneID)');
    return { ok: false, messageId: null, erro: 'sem_configuracao_meta' };
  }

  if (!msg) {
    console.warn(`⚠️ Tentativa de enviar mensagem vazia para ${mascarado}`);
    return { ok: false, messageId: null, erro: 'mensagem_vazia' };
  }

  const destino = telefoneE164(para);
  if (!destino) {
    console.warn(`⚠️ Destino de WhatsApp inválido: ${mascarado}`);
    return { ok: false, messageId: null, erro: 'destino_invalido' };
  }

  let payload = null;
  try {
    const cleanPhoneId = phoneNumberId.trim();
    const url = `https://graph.facebook.com/v20.0/${cleanPhoneId}/messages`;
    // Janela de 24h da Meta: respostas proativas (ex.: relatório diário) só são
    // entregues via Template previamente aprovado quando saiu a janela de conversa.
    payload = tipo === 'template'
      ? {
          messaging_product: "whatsapp",
          to: destino,
          type: "template",
          template: {
            name: templateName,
            language: { code: "pt_BR" },
            components: [{ type: "body", parameters: [{ type: "text", text: msg }] }]
          }
        }
      : {
          messaging_product: "whatsapp",
          to: destino,
          type: "text",
          text: { body: msg }
        };

    const resposta = await axios.post(url, payload, {
      headers: {
        'Authorization': `Bearer ${accessToken.trim()}`,
        'Content-Type': 'application/json'
      }
    });
    const messageId = resposta?.data?.messages?.[0]?.id || null;
    console.log(`✅ WhatsApp aceito pela Meta para ${mascarado} (${tipo}) id=${messageId || '-'}`);
    return { ok: true, messageId, erro: null };
  } catch (error) {
    const erroMeta = error.response?.data?.error;
    const codigo = erroMeta?.code != null ? String(erroMeta.code) : '';
    const titulo = String(erroMeta?.message || error.message || 'erro').slice(0, 160);
    console.error(`❌ Erro Meta API para ${mascarado} (${tipo})${codigo ? ` codigo=${codigo}` : ''}: ${titulo}`);
    return { ok: false, messageId: null, erro: codigo || titulo };
  }
}

exports.dailyReport = onSchedule({
  schedule: '0 21 * * *', // 18h Brasília (UTC-3)
  timeZone: 'America/Sao_Paulo',
  secrets: [META_ACCESS_TOKEN, META_PHONE_NUMBER_ID],
  memory: '512MiB',
  timeoutSeconds: 120,
  maxInstances: 1
}, async (event) => {
  const db = getDatabase();
  const hoje = getHojeBR();

  console.log(`🕒 Iniciando relatório diário agendado para ${hoje}`);

  try {
    const tenantsSnap = await db.ref('tenants').once('value');
    const tenants = tenantsSnap.val();
    if (!tenants) return;

    for (const tenantId in tenants) {
      const tenant = tenants[tenantId];
      // Mesma matriz de features do front: apenas quem tem o módulo recebe o relatório.
      if (!hasFeature('relatorio.whatsapp.diario', tenant.plano, tenant)) {
        console.log(`⏭️  Tenant ${tenantId} sem módulo de relatório diário (${tenant.plano || 'sem plano'}).`);
        continue;
      }
      // Verifica se o tenant está ativo e possui telefone de admin configurado
      if (!tenant.adminPhone || tenant.status === 'inativo') continue;

      console.log(`📊 Gerando relatório para tenant: ${tenantId} (${tenant.nome || 'Sem nome'})`);

      const [presencaSnap, pontoSnap, tarefasSnap] = await Promise.all([
        db.ref(`tenants/${tenantId}/presenca`).once('value'),
        // Formato legado: mantido como fallback para instalações antigas.
        db.ref(`tenants/${tenantId}/ponto/${hoje}`).once('value'),
        db.ref(`tenants/${tenantId}/tarefas`).once('value')
      ]);

      let ponto = Object.values(presencaSnap.val() || {}).filter(p => p && p.data === hoje);
      if (ponto.length === 0) ponto = Object.values(pontoSnap.val() || {});
      const tarefas = Object.values(tarefasSnap.val() || {});

      const presentes = ponto.filter(p => !p.falta &&
        (/presente|meio/i.test(p.presenca || '') || (!p.presenca && p.entrada))).length;
      const ausentes = ponto.filter(p => p.falta === true || /falta/i.test(p.presenca || '')).length;
      const totalPessoal = ponto.length;

      const concluidasHoje = tarefas.filter(t => t.status === 'Concluída' &&
        (t.conclusao === hoje || String(t.concluidaEm || '').startsWith(hoje))).length;
      const pendentes = tarefas.filter(t => t.status === 'Pendente').length;
      const atrasadas = tarefas.filter(t => t.status === 'Pendente' && t.prazo && t.prazo < hoje).length;

      const msg = `📊 *Relatório Diário — ${tenant.nome || 'ObraReal'}*\n` +
        `📅 Data: ${formatarDataBR(hoje)}\n\n` +
        `👷 *Pessoal*\n` +
        `✅ Presentes: ${presentes}\n` +
        `❌ Faltas: ${ausentes}\n` +
        `👥 Total: ${totalPessoal}\n\n` +
        `📋 *Tarefas*\n` +
        `✅ Concluídas hoje: ${concluidasHoje}\n` +
        `🔵 Em aberto: ${pendentes}\n` +
        `🔴 Em atraso: ${atrasadas}\n\n` +
        `Para detalhes, responda *MENU*.`;

      // Ativação obrigatória: adminPhone pendente/sem evidência de
      // interação não recebe relatório como se estivesse ativo.
      const estadosAtivacao = await carregarEstadosAtivacao(db, tenantId);
      if (!numeroVerificado(estadosAtivacao, tenant.adminPhone)) {
        console.log(`⏭️  Tenant ${tenantId}: adminPhone pendente de ativação no bot; relatório não enviado.`);
        continue;
      }

      // Janela de 24h da Meta: relatório proativo fora da janela exige Template.
      let ultimaMsgEm = 0;
      for (const chave of [...new Set([chaveTelefone(tenant.adminPhone), ...variantesTelefone(tenant.adminPhone)].filter(Boolean))]) {
        const snapAtiv = await db.ref(`whatsapp_atividade/${tenantId}/${chave}`).once('value');
        ultimaMsgEm = Math.max(ultimaMsgEm, Number(snapAtiv.val()?.ultimaMensagemEm || 0));
      }
      const foraJanela = !(ultimaMsgEm > 0 && (Date.now() - ultimaMsgEm) <= 24 * 60 * 60 * 1000);

      await responderWhatsApp(tenant.adminPhone, msg, {
        tipo: foraJanela ? 'template' : 'text',
        templateName: 'relatorio_diario'
      });
    }
    console.log('✅ Relatórios diários enviados com sucesso.');
  } catch (error) {
    console.error('❌ Erro ao processar relatórios diários:', error);
  }
});


// Lembrete diário de tarefas atrasadas (pedido do Tony, 16/12/2026):
// 8h America/Fortaleza, só atrasadas, silêncio sem atrasadas, CONCLUIR n
// encerra pelo WhatsApp. Fora da janela de 24h usa template aprovado
// (config whatsappTemplateLembrete, padrão lembrete_tarefas_utilidade).
exports.lembreteTarefasAtrasadas = onSchedule({
  schedule: '0 8 * * *',
  timeZone: 'America/Fortaleza',
  secrets: [META_ACCESS_TOKEN, META_PHONE_NUMBER_ID],
  memory: '512MiB',
  timeoutSeconds: 120,
  maxInstances: 1
}, async () => {
  try {
    const resumo = await enviarLembretesTarefasAtrasadas({
      db: getDatabase(),
      hoje: getHojeBR(),
      responder: responderWhatsApp,
      temModulo: (tenant) => hasFeature('whatsapp.automacao', tenant.plano, tenant),
      tenantAtivo: (tenant) => verificarEstado(null, tenant).ok
    });
    console.log('Lembretes de tarefas atrasadas:', JSON.stringify(resumo));
  } catch (error) {
    console.error('Erro no lembrete de tarefas atrasadas:', error);
  }
});


async function processarConsultaGeral(para, tenantId, user, responder = responderWhatsApp) {
  const db = getDatabase();
  const hoje = getHojeBR();

  const [obrasSnap, tarefasSnap, pontoSnap] = await Promise.all([
    db.ref(`tenants/${tenantId}/obras`).once('value'),
    db.ref(`tenants/${tenantId}/tarefas`).once('value'),
    db.ref(`tenants/${tenantId}/presenca`).once('value')
  ]);

  const obras = Object.values(obrasSnap.val() || {}).filter(o => o && ['ativa', 'em andamento', 'planejada', 'execucao'].includes(norm(o.status)));
  const hojePonto = Object.values(pontoSnap.val() || {}).filter(p => p && p.data === hoje);
  const tarefasAbertas = Object.values(tarefasSnap.val() || {}).filter(t => t && t.status !== 'Concluída');

  const nomeEmpresa = 'Empresa';
  const nomeObra = obras[0]?.nome || 'Sem obra';
  const presentes = hojePonto.filter(p => p.presenca === 'Presente').length;
  const faltantes = hojePonto.filter(p => p.presenca === 'Falta').length;
  const tarefasPendentes = tarefasAbertas.length;

  const msg = `👋 *Olá!* ${user?.nome || ''}\n\n📅 *${hoje}*\n\n🏗️ *${nomeObra}*\n\n👷 *Presentes:* ${presentes}\n❌ *Faltas:* ${faltantes}\n📋 *Tarefas abertas:* ${tarefasPendentes}\n\nUse:\n*TAREFA* — listar tarefas\n*PONTO* — lançar ponto\n*MENU* — ver opções`;

  await responder(para, msg);
}


// ==================== TRAVA DE PLANO (SERVER-SIDE) ====================
// As Firebase Rules protegem os campos de plano (cliente não consegue aumentá-los),
// mas o RTDB não expõe numChildren() para validar QUANTIDADE de registros.
// O enforcement de quantidade é feito aqui, com o Admin SDK (ignora as rules),
// então funciona também para quem escreve direto pelo SDK/DevTools.

const LIMITE_PLANO_ILIMITADO = 9999;
const LIMITE_FALLBACK = 1; // plano mais restrito quando o metadado está ausente

function normalizarLimite(valor) {
  const n = Number(valor);
  // Number(null) === 0: nunca tratar ausência como 0 (bloquearia tudo) nem como ilimitado.
  if (!Number.isFinite(n) || n <= 0) return LIMITE_FALLBACK;
  return Math.floor(n);
}

function contarFilhos(snap) {
  const val = snap && typeof snap.val === 'function' ? snap.val() : snap;
  if (!val || typeof val !== 'object') return 0;
  return Object.keys(val).length;
}

async function lerLimiteDoPlano(tenantId, campo) {
  const snap = await db.ref(`tenants/${tenantId}/config/${campo}`).once('value');
  return normalizarLimite(snap.val());
}

// Reverte um crescimento acima do limite do plano. Preserva o estado anterior
// (não apaga registros legados) — apenas desfaz a escrita que estourou a cota.
async function reverterCrescimentoAcimaDoLimite(ref, beforeVal, limite) {
  await ref.transaction((atual) => {
    const quantidade = contarFilhos(atual);
    if (quantidade <= limite) return atual; // já voltou ao normal, nada a fazer
    // Sem estado anterior não há como reverter com segurança: aborta (undefined = não grava).
    if (contarFilhos(beforeVal) === 0) return undefined;
    return beforeVal;
  });
}

async function enforceGrowthLimit(event, campo, recursivo) {
  const tenantId = event.params.tenantId;
  const before = event.data.before.val();
  const after = event.data.after.val();
  const quantidadeAntes = contarFilhos(before);
  const quantidadeDepois = contarFilhos(after);

  if (quantidadeDepois <= quantidadeAntes) return null; // remoção/edição: sempre permitido

  const tenantSnap = await db.ref(`tenants/${tenantId}/config`).once('value');
  if (!tenantSnap.exists()) return null; // tenant sem metadados: não bloqueia (legado)

  const limite = await lerLimiteDoPlano(tenantId, campo);
  if (limite >= LIMITE_PLANO_ILIMITADO) return null;

  if (quantidadeDepois > limite) {
    const descricao = recursivo === 'obras' ? 'obras' : 'usuários';
    console.warn(`[enforce] tenant=${tenantId} tentou exceder limite de ${descricao} (${quantidadeDepois}/${limite}). Revertendo.`);
    await reverterCrescimentoAcimaDoLimite(event.data.after.ref, before, limite);
  }
  return null;
}

// Conta perfis ativos (sem status 'pendente') do tenant, excluindo o próprio uid.
async function contarPerfisAtivos(tenantId, uid) {
  const snap = await db.ref('profiles').once('value');
  const perfis = snap.val() || {};
  return Object.values(perfis).filter((p) => {
    if (!p || p.tenantId !== tenantId) return false;
    if (uid && p.uid === uid) return false;
    return p.status !== 'pendente';
  }).length;
}

// Trava de assentos: o dono (admin) conta separado e não é afetado.
// Se o tenant já estiver cheio, o perfil novo é marcado como `pendente` e não recebe claims.
async function aplicarLimiteDeAssentos(uid, tenantId, role) {
  if (!tenantId) return role;

  try {
    const tenantSnap = await db.ref(`tenants/${tenantId}/config`).once('value');
    if (!tenantSnap.exists()) return role;

    const limite = await lerLimiteDoPlano(tenantId, 'limiteUsuarios');
    const ativos = await contarPerfisAtivos(tenantId, uid);

    // limiteUsuarios = máximo de funcionários; o dono conta separado (+1).
    if (ativos >= limite + 1) {
      console.warn(`[assentos] tenant=${tenantId} cheio (${ativos}/${limite + 1}). Perfil ${uid} marcado como pendente.`);
      await db.ref(`profiles/${uid}/status`).set('pendente');
      // Claims sem role/tenant: o usuário autentica mas não acessa dados do tenant.
      await getAuth().setCustomUserClaims(uid, { role: 'pendente', tenantId: null });
      return 'pendente';
    }

    return role;
  } catch (e) {
    console.error(`[assentos] Erro ao aplicar limite em ${uid}/${tenantId}:`, e);
    return role;
  }
}

// Triggers: aplicam a cota de quantidade mesmo quando a escrita vem do SDK/DevTools
// (o Admin SDK ignora as rules, então estas funções continuam valendo nesses casos).
exports.enforceObrasLimit = onValueWritten("tenants/{tenantId}/obras", async (event) => {
  return enforceGrowthLimit(event, 'limiteObras', 'obras');
});

exports.enforceUsuariosLimit = onValueWritten("tenants/{tenantId}/usuarios", async (event) => {
  return enforceGrowthLimit(event, 'limiteUsuarios', 'usuarios');
});

// Subdomínio personalizado é Pro+. O slug inicial do cadastro é sempre igual ao
// tenantId (necessário para criar a conta) e por isso é permitido a todos.
async function enforceSubdomainPlan(event) {
  const tenantId = event.params.tenantId;
  const depois = event.data.after.val();
  const antes = event.data.before.val();

  if (!depois || depois === tenantId) return null;

  const tenantSnap = await db.ref(`tenants/${tenantId}`).once('value');
  const tenant = tenantSnap.val() || {};

  if (hasFeature('subdominio', tenant.plano, tenant)) return null;

  console.warn(`[enforce] tenant=${tenantId} (${tenant.plano || 'sem plano'}) tentou definir subdomínio "${depois}". Revertendo.`);
  const valorSeguro = antes && antes !== depois ? antes : tenantId;
  await event.data.after.ref.set(valorSeguro);

  // Remove o nó público criado para um slug que o plano não pode usar.
  await db.ref(`tenants_public/${depois}`).transaction((atual) => {
    return atual && atual.tenantId === tenantId ? null : atual;
  });
  return null;
}

exports.enforceSubdomainPlan = onValueWritten("tenants/{tenantId}/subdominioSlug", enforceSubdomainPlan);
exports.enforceConfigSlugPlan = onValueWritten("tenants/{tenantId}/config/slug", enforceSubdomainPlan);

exports.syncCustomClaims = onValueWritten("profiles/{uid}", async (event) => {
  const uid = event.params.uid;
  const after = event.data.after.val();

  if (!after) {
    // Perfil deletado: exclui a conta e credenciais do usuário no Firebase Auth
    try {
      await getAuth().deleteUser(uid);
      console.log(`[syncCustomClaims] Usuário e credenciais deletados no Firebase Auth para uid: ${uid}`);
    } catch (e) {
      console.warn(`[syncCustomClaims] Aviso ao deletar usuário no Auth para uid ${uid}:`, e);
      try {
        await getAuth().updateUser(uid, { disabled: true });
        await getAuth().setCustomUserClaims(uid, null);
      } catch (_) {}
    }
    return null;
  }

  let role = after.role || 'admin';
  // `mestre` é alias legado: as claims passam a usar sempre `encarregado`.
  if (role === 'mestre') role = 'encarregado';
  let tenantId = after.tenantId || null;

  // Perfis 'pendente' (sem assento) e 'bloqueado' (painel master) nunca recebem
  // claims de acesso. No bloqueio, revoga também os tokens já emitidos.
  if (after.status === 'pendente' || after.status === 'bloqueado') {
    try {
      await getAuth().setCustomUserClaims(uid, { role: after.status, tenantId: null });
      if (after.status === 'bloqueado') await getAuth().revokeRefreshTokens(uid);
    } catch (e) {
      console.warn(`[syncCustomClaims] Erro ao bloquear claims de ${uid}:`, e);
    }
    return null;
  }

  // Trava de assentos: só vale para perfis novos, para não punir usuários legados.
  if (!event.data.before.exists()) {
    role = await aplicarLimiteDeAssentos(uid, tenantId, role);
    if (role === 'pendente') return null; // claims de bloqueio já aplicadas
  }

  try {
    const userRecord = await getAuth().getUser(uid);
    const currentClaims = userRecord.customClaims || {};
    const email = (userRecord.email || '').toLowerCase();

    // Nunca confie em users/<email>/role para PROMOVER: esse nó é um espelho
    // legado. A autoridade é super_admins/<uid>, gravada só pelo servidor.
    const decisao = await avaliarSuperAdmin({ uid, email, currentClaims, db });

    if (decisao.autorizado) {
      if (role !== 'super_admin') {
        role = 'super_admin';
        tenantId = 'MASTER_SYSTEM';
        await db.ref(`profiles/${uid}`).update({
          role: 'super_admin',
          tenantId: 'MASTER_SYSTEM',
          status: 'ativo'
        });
      }
    } else if (role === 'super_admin') {
      // Tentativa de escalação: derruba a claim e corrige o perfil, pois as
      // rules do RTDB também leem profiles/<uid>/role para autorizar leituras.
      console.warn(`[syncCustomClaims] Escalação bloqueada (${decisao.motivo}): uid=${uid}, email=${email}`);
      const tenantSeguro = after.tenantId === 'MASTER_SYSTEM' ? null : after.tenantId;
      role = 'admin';
      tenantId = tenantSeguro || null;
      await db.ref(`profiles/${uid}`).update({
        role: 'admin',
        tenantId: tenantId,
        cargoAtualizadoPor: 'syncCustomClaims'
      });
    }

    // Revoke imediato ao perder o papel master: tokens antigos deixam de valer.
    if (currentClaims.role === 'super_admin' && role !== 'super_admin') {
      await getAuth().revokeRefreshTokens(uid);
    }

    // Evitar updates desnecessários (otimização de cota e performance).
    // Para RH, módulos/obras também fazem parte da assinatura das claims.
    const modulosClaimAtual = (currentClaims.modulosPermitidos && typeof currentClaims.modulosPermitidos === 'object')
      ? Object.keys(currentClaims.modulosPermitidos).filter(k => currentClaims.modulosPermitidos[k] === true).sort()
      : [];
    // Escopo de obras vale para todo role editável; módulos, só para o RH.
    const temEscopoAtual = ['engenheiro', 'encarregado', 'comprador', 'rh'].includes(currentClaims.role);
    const assinaturaAtual = JSON.stringify({
      modulos: currentClaims.role === 'rh' ? modulosClaimAtual : null,
      acesso: temEscopoAtual ? (currentClaims.acessoObras || 'todas') : null,
      obras: temEscopoAtual
        ? (Array.isArray(currentClaims.obrasPermitidas) ? currentClaims.obrasPermitidas.slice().sort() : [])
        : []
    });
    const modulosPerfil = (after.modulosPermitidos && typeof after.modulosPermitidos === 'object')
      ? Object.keys(after.modulosPermitidos).filter(k => after.modulosPermitidos[k] === true).sort()
      : [];
    const obrasPerfil = (Array.isArray(after.obrasPermitidas) ? after.obrasPermitidas : [])
      .map(o => String(o || '').trim()).filter(Boolean).sort();
    const temEscopoPerfil = ['engenheiro', 'encarregado', 'comprador', 'rh'].includes(role);
    const assinaturaPerfil = JSON.stringify({
      modulos: role === 'rh' ? modulosPerfil : null,
      acesso: temEscopoPerfil ? (after.acessoObras === 'especificas' ? 'especificas' : 'todas') : null,
      obras: temEscopoPerfil ? obrasPerfil : []
    });
    if (currentClaims.role === role && currentClaims.tenantId === tenantId &&
        assinaturaAtual === assinaturaPerfil) {
      console.log(`[syncCustomClaims] Claims inalteradas para uid: ${uid}`);
      return null;
    }

    // RH carrega nas claims os módulos e o escopo de obras definidos pelo
    // admin, para que as rules e o cliente decidam sem outra leitura.
    const claimsUpdate = { role: role, tenantId: tenantId };
    if (role === 'rh') {
      const modulos = after.modulosPermitidos && typeof after.modulosPermitidos === 'object'
        ? after.modulosPermitidos : null;
      const modulosLimpos = {};
      if (modulos) {
        Object.keys(modulos).forEach(chave => {
          if (modulos[chave] === true) modulosLimpos[chave] = true;
        });
      }
      claimsUpdate.modulosPermitidos = modulosLimpos;
    }
    if (temEscopoPerfil) {
      claimsUpdate.acessoObras = after.acessoObras === 'especificas' ? 'especificas' : 'todas';
      const obras = Array.isArray(after.obrasPermitidas)
        ? after.obrasPermitidas.map(o => String(o || '').trim()).filter(Boolean).slice(0, 50)
        : [];
      claimsUpdate.obrasPermitidas = obras;
    }
    // setCustomUserClaims substitui o objeto inteiro: para os outros cargos as
    // chaves de RH simplesmente não existem (equivalem a null nas rules).
    await getAuth().setCustomUserClaims(uid, claimsUpdate);

    console.log(`[syncCustomClaims] Atualizado uid: ${uid} -> role: ${role}, tenant: ${tenantId}`);
    return { success: true };
  } catch (err) {
    console.error(`[syncCustomClaims] Erro ao atualizar claims para uid: ${uid}`, err);
    return null;
  }
});

// ==================== WEBHOOK KIWIFY (SAAS BILLING) ====================
exports.kiwifyWebhook = onRequest({
  secrets: [KIWIFY_TOKEN],
  cors: false,
  memory: '256MiB',
  timeoutSeconds: 60,
  maxInstances: 3
}, async (req, res) => {
  try {
    return await handleKiwifyWebhook(req, res, {
    secret: valorSegredo(KIWIFY_TOKEN),
      db: getDatabase()
    });
  } catch (err) {
    // Captura de erro (inerte sem SENTRY_DSN); relança para manter o 500.
    await require('./error-capture').captureException(err, { origem: 'kiwify-webhook' });
    throw err;
  }
});

// Reconcilia compras da Kiwify recebidas antes da criação da empresa (`pending_tenant`).
exports.reconciliarCompraPendente = onValueCreated("tenants/{tenantId}", async (event) => {
  const tenantId = event.params.tenantId;
  const tenant = event.data && event.data.val();
  if (!tenant || tenantId === 'MASTER_SYSTEM' || !tenant.emailAdmin) return null;
  try {
    return await reconciliarPagamentosPendentes(getDatabase(), {
      tenantId,
      email: tenant.emailAdmin,
      agora: Date.now()
    });
  } catch (err) {
    console.error(`[Kiwify] Falha ao reconciliar compras pendentes para ${tenantId}:`, err);
    return null;
  }
});

// ==================== CRIAÇÃO DE USUÁRIO PELO PAINEL ADMIN ====================
exports.criarUsuarioTenant = criarUsuarioTenant;

// ==================== LOGIN AUTOMÁTICO APÓS O CADASTRO ====================
// Código de uso único: o cadastro minta, o subdomínio troca por custom token.
exports.mintAutoLoginCode = mintAutoLoginCode;
exports.exchangeAutoLoginCode = exchangeAutoLoginCode;

// ==================== API DO PAINEL SUPER ADMIN ====================
// Ações de conta (reset/bloqueio/exclusão/plano/limites) e leitura da Kiwify.
// Token do Firebase é verificado dentro de handleAdminRequest (Admin SDK).
const cacheTokenKiwify = {};
exports.adminAccountApi = onRequest({
  cors: false,
  memory: '256MiB',
  timeoutSeconds: 60,
  maxInstances: 3,
  secrets: [KIWIFY_CLIENT_ID, KIWIFY_CLIENT_SECRET, KIWIFY_ACCOUNT_ID, KIWIFY_API_TOKEN]
}, async (req, res) => {
  return handleAdminRequest(req, res, {
    auth: getAuth(),
    db: getDatabase(),
    http: axios,
    cache: cacheTokenKiwify,
    credenciaisKiwify: {
      clientId: valorSegredo(KIWIFY_CLIENT_ID),
      clientSecret: valorSegredo(KIWIFY_CLIENT_SECRET),
      accountId: valorSegredo(KIWIFY_ACCOUNT_ID),
      apiToken: valorSegredo(KIWIFY_API_TOKEN)
    }
  });
});

// ==================== CARGOS (SERVIDOR) ====================
// Toda alteração de cargo/tenant passa por aqui. O navegador nunca escreve
// role/tenantId/status diretamente no banco.
exports.gerenciarCargo = onRequest({
  cors: false,
  memory: '256MiB',
  timeoutSeconds: 60,
  maxInstances: 3
}, async (req, res) => {
  return handleCargoRequest(req, res, {
    auth: getAuth(),
    db: getDatabase()
  });
});

// ==================== APROVAÇÕES (SERVIDOR) ====================
// Decisão via Admin SDK: o navegador não escreve status/decidido* no RTDB.
// cobre admin comum e super_admin operando tenant alheio (billing permitido).
exports.decidirAprovacaoApi = onRequest({
  cors: false,
  memory: '256MiB',
  timeoutSeconds: 60,
  maxInstances: 3
}, async (req, res) => {
  return handleAprovacaoRequest(req, res, {
    auth: getAuth(),
    db: getDatabase()
  });
});

// A operação real é aplicada aqui depois da decisão gravada pela API.
// Na criação de uma correção de medição, avisa os admins no WhatsApp
// (só dentro da janela de 24h; sem template aprovado para isso, fora da
// janela quem avisa é o badge no app — ver whatsapp/aviso-correcao-medicao).
exports.aplicarAprovacao = onValueWritten(
  {
    ref: "tenants/{tenantId}/aprovacoes/{aprovacaoId}",
    secrets: [META_ACCESS_TOKEN, META_PHONE_NUMBER_ID]
  },
  async (event) => {
    const depois = event.data.after.val();
    const antes = event.data.before.val();
    if (depois && !antes && depois.tipo === 'medicao_correcao' && depois.status === 'pendente') {
      try {
        const aviso = await avisarAdminsCorrecaoMedicao({
          db: getDatabase(),
          tenantId: event.params.tenantId,
          aprovacaoId: event.params.aprovacaoId,
          aprovacao: depois,
          responder: responderWhatsApp,
          chaveTelefone,
          variantesTelefone,
          agora: Date.now()
        });
        console.log('[correcao-medicao] aviso WhatsApp:', JSON.stringify(aviso));
      } catch (e) {
        console.error('[correcao-medicao] falha ao avisar admins:', e);
      }
      return { ignorado: true, aviso: true };
    }
    if (depois && !antes && depois.tipo === 'medicao_fechamento' && depois.status === 'pendente') {
      try {
        const aviso = await avisarAdminsMedicaoPendente({
          db: getDatabase(),
          tenantId: event.params.tenantId,
          aprovacaoId: event.params.aprovacaoId,
          aprovacao: depois,
          responder: responderWhatsApp,
          chaveTelefone,
          variantesTelefone,
          temModulo: (tenant) => hasFeature('whatsapp.automacao', tenant.plano, tenant),
          tenantAtivo: (tenant) => verificarEstado(null, tenant).ok,
          agora: Date.now()
        });
        console.log('[medicao-pendente] aviso WhatsApp:', JSON.stringify(aviso));
      } catch (e) {
        console.error('[medicao-pendente] falha ao avisar admins:', e);
      }
      return { ignorado: true, aviso: true };
    }
    return aoEscreverAprovacao(
      getDatabase(),
      event.params.tenantId,
      event.params.aprovacaoId,
      depois,
      antes,
      Date.now()
    );
  }
);

// Alertas em 7/12 dias, expiração em 15 e retomada de aplicações órfãs.
exports.aprovacoesPrazosJob = onSchedule({
  schedule: "every day 06:00",
  timeZone: "America/Sao_Paulo",
  memory: "256MiB",
  timeoutSeconds: 120
}, async () => processarAprovacoesJob(getDatabase(), Date.now()));

// Limpeza de cotas, dedup e trilha de auditoria (evita crescimento ilimitado).
exports.retencaoSegurancaJob = onSchedule({
  schedule: "every day 03:30",
  timeZone: "America/Sao_Paulo",
  memory: "256MiB",
  timeoutSeconds: 120
}, async () => executarLimpeza(getDatabase()));

// ==================== JOB DIÁRIO: BILLING ENFORCEMENT ====================
exports.dailyBillingStateJob = onSchedule({
  schedule: "every day 04:00",
  timeZone: "America/Sao_Paulo",
  memory: "256MiB",
  timeoutSeconds: 120
}, async (event) => {
  console.log('[BillingJob] Iniciando recalculo diário de billingState...');
  return atualizarBillingStatesJob(getDatabase());
});



// Aviso ao admin no WhatsApp quando o encarregado altera tarefa/medição
// (pedido do Tony, 22/12/2026). Só dentro da janela de 24h, sem template
// pago; autoria pelo carimbo alteradoPor* gravado no item. Ver
// whatsapp/aviso-admin-alteracao.js.
function triggerAvisoAdminAlteracao(tipo, ref) {
  return onValueWritten(
    { ref, secrets: [META_ACCESS_TOKEN, META_PHONE_NUMBER_ID] },
    async (event) => {
      try {
        const aviso = await avisarAdminsAlteracoes({
          db: getDatabase(),
          tenantId: event.params.tenantId,
          tipo,
          antes: event.data.before.val(),
          depois: event.data.after.val(),
          responder: responderWhatsApp,
          chaveTelefone,
          variantesTelefone,
          temModulo: (tenant) => hasFeature('whatsapp.automacao', tenant.plano, tenant),
          tenantAtivo: (tenant) => verificarEstado(null, tenant).ok,
          agora: Date.now()
        });
        if (aviso.avisado) console.log(`[aviso-admin-${tipo}]`, JSON.stringify(aviso));
        return aviso;
      } catch (e) {
        console.error(`[aviso-admin-${tipo}] falha ao avisar admins:`, e);
        return { avisado: false, motivo: 'erro' };
      }
    }
  );
}
exports.avisarAdminTarefaAlterada = triggerAvisoAdminAlteracao(
  'tarefa', 'tenants/{tenantId}/tarefas');
exports.avisarAdminMedicaoAlterada = triggerAvisoAdminAlteracao(
  'medicao', 'tenants/{tenantId}/medicao');
