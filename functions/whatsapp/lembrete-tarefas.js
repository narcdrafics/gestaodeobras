/**
 * functions/whatsapp/lembrete-tarefas.js
 *
 * Lembrete diário de tarefas atrasadas (pedido do Tony, 16/12/2026):
 * toda manhã às 8h (America/Fortaleza) cada usuário com número vinculado
 * e autoridade de escrita no bot recebe as tarefas atrasadas do escopo
 * dele, numeradas; responder "CONCLUIR 1" (ou "1, 3") encerra pelo
 * WhatsApp. Sem nada a lembrar, silêncio.
 *
 * Desde 20/12/2026 (decisão do Tony) entram também as abertas SEM prazo
 * há 3 dias ou mais, pela data de criação (`criacao`): tarefa sem prazo
 * nunca ficava "atrasada" e o lembrete não enxergava a base real dele
 * (7 tarefas, todas sem prazo). Atrasadas primeiro, sem prazo depois;
 * a numeração e o "CONCLUIR n" valem para as duas classes. Tarefa sem
 * data de criação confiável não entra na classe sem prazo (sem inventar
 * idade).
 *
 * A lista numerada persiste em `whatsapp_lembrete_tarefas/<tenant>/<fone>`
 * (nó deny-all nas rules, só o servidor lê/grava) com validade de 24h —
 * o próximo envio das 8h substitui. O comando TAREFA (listar abertas)
 * grava a mesma lista numerada, então "CONCLUIR n" também funciona a
 * partir dele e a resposta a lista expirada pode pedir TAREFA.
 *
 * Ativação obrigatória (22/12/2026): vínculo pendente (número cadastrado
 * mas nunca ativado com ATIVAR <codigo> nem interação legada registrada)
 * NÃO recebe lembrete, nem por template — entra em `pendentesAtivacao`
 * no resumo e é cobrado no banner do app.
 *
 * Janela de 24h da Meta: fora dela (ou sem mensagem recebida registrada),
 * mensagem proativa só via template aprovado. O nome do template é
 * configuração: `tenants/<id>/config/whatsappTemplateLembrete`, padrão
 * `lembrete_tarefas_utilidade` (pt_BR, Utilidade — aprovado/Ativo na
 * Meta em 23/12/2026, R$ 0,035/msg; substitui o anterior
 * `lembrete_tarefas_atrasadas`, reclassificado Marketing a
 * R$ 0,3217/msg; corpo aprovado:
 * "⏰ *Tarefas atrasadas*\n{{1}}\nPara encerrar, responda *CONCLUIR* +
 * número (ex.: CONCLUIR 1 ou CONCLUIR 1, 3)."). Parâmetro de template
 * NÃO aceita quebra de linha/tab/espaços múltiplos: {{1}} é só a lista
 * achatada numa linha (ver montarParametroTemplate). Sem template
 * aprovado na Meta, o envio fora
 * da janela é recusado pela Graph API e fica no log — nunca fingimos
 * que enviou.
 *
 * Módulo sem firebase-admin: recebe `db`, `responder` e o gate de escrita
 * do chamador (testável).
 */

const { chaveTelefone, variantesTelefone } = require('../whatsapp_auth');
const { carregarEstadosAtivacao, vinculoVerificado } = require('./ativacao');
const { obrasNoEscopo } = require('./obra-pendente');
const { nomeObraDeRegistro, normCmd } = require('./comandos');
const { formatarTextoTarefa } = require('./texto-tarefa');
const { removerObraDaDescricao, chaveDescricaoTarefa } = require('./obra-texto');

const LIMITE_LEMBRETE = 15;
const DIAS_SEM_PRAZO_LEMBRETE = 3;
const VALIDADE_LISTA_MS = 24 * 60 * 60 * 1000;
const JANELA_META_MS = 24 * 60 * 60 * 1000;
const TEMPLATE_PADRAO = 'lembrete_tarefas_utilidade';
// Mesmos papéis que o gate de escrita do bot aceita: quem recebe a lista
// precisa poder encerrá-la (encarregado não escreve pelo bot hoje).
const ROLES_LEMBRETE = new Set(['admin', 'super_admin', 'engenheiro', 'rh']);

function caminhoLista(tenantId, from) {
  // Chave canônica (sem nono dígito): a lista gravada a partir do
  // cadastro (com 9) é achada pelo "CONCLUIR n" que chega pelo wa_id
  // (sem 9), e vice-versa. Antes cada formato gravava numa chave.
  return `whatsapp_lembrete_tarefas/${tenantId}/${chaveTelefone(from) || 'desconhecido'}`;
}

/**
 * Destino do envio proativo no formato que a Meta entrega: o wa_id
 * real persistido no inbound quando conhecido; sem ele, 55 + chave
 * canônica (remove o nono dígito só na variante que variantesTelefone
 * reconhece). Enviar para cadastro com 9 de número registrado sem 9
 * é aceito pela Graph API e falha na entrega em silêncio (21/12/2026).
 */
function destinoLembrete(telefone, atividade) {
  const waId = String(atividade?.waId || '').replace(/\D/g, '');
  if (waId.length >= 12 && waId.length <= 13 && waId.startsWith('55')) return waId;
  const chave = chaveTelefone(telefone);
  return chave ? `55${chave}` : String(telefone || '').replace(/\D/g, '');
}

/** Atividade mais recente entre a chave canônica e as variantes legadas. */
async function lerAtividade(db, tenantId, telefone) {
  const chaves = [...new Set([chaveTelefone(telefone), ...variantesTelefone(telefone)].filter(Boolean))];
  let melhor = null;
  for (const chave of chaves) {
    try {
      const snap = await db.ref(`whatsapp_atividade/${tenantId}/${chave}`).once('value');
      const valor = snap.val();
      if (valor && (!melhor || Number(valor.ultimaMensagemEm || 0) > Number(melhor.ultimaMensagemEm || 0))) {
        melhor = valor;
      }
    } catch (_) { /* sem atividade: trata como fora da janela */ }
  }
  return melhor;
}

function papelDe(user = {}) {
  const papel = String(user?.papelRole || user?.role || '').toLowerCase();
  return papel === 'mestre' ? 'encarregado' : papel;
}

function listaDe(valor) {
  if (Array.isArray(valor)) return valor;
  return Object.values(valor || {});
}

function prazoValido(prazo) {
  return /^\d{4}-\d{2}-\d{2}/.test(String(prazo || ''));
}

function diasEntre(de, ate) {
  const iso = (v) => (typeof v === 'number' && Number.isFinite(v)
    ? new Date(v).toISOString()
    : String(v || ''));
  const a = Date.parse(`${iso(de).slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${iso(ate).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

function diasAtraso(prazo, hoje) {
  const dias = diasEntre(prazo, hoje);
  return dias === null ? 0 : Math.max(0, dias);
}

/** Idade em dias pela criação registrada; null sem data confiável. */
function idadeDias(tarefa, hoje) {
  return diasEntre(tarefa?.criacao || tarefa?.criadoEm, hoje);
}

/**
 * Classe da tarefa no lembrete: 'atrasada' (prazo vencido),
 * 'sem-prazo' (sem prazo válido e aberta há 3+ dias) ou null (fora).
 */
function classeLembrete(tarefa, hoje) {
  if (!tarefa) return null;
  if (prazoValido(tarefa.prazo)) {
    return String(tarefa.prazo).slice(0, 10) < String(hoje).slice(0, 10)
      ? 'atrasada'
      : null;
  }
  const idade = idadeDias(tarefa, hoje);
  return idade !== null && idade >= DIAS_SEM_PRAZO_LEMBRETE ? 'sem-prazo' : null;
}

/** Atrasadas primeiro (prazo mais antigo), depois sem prazo (criação mais antiga). */
function ordenarParaLembrete(tarefas, hoje) {
  const ordem = { atrasada: 0, 'sem-prazo': 1 };
  return [...tarefas].sort((a, b) => {
    const ca = classeLembrete(a, hoje);
    const cb = classeLembrete(b, hoje);
    if (ordem[ca] !== ordem[cb]) return (ordem[ca] ?? 2) - (ordem[cb] ?? 2);
    const da = ca === 'atrasada' ? String(a.prazo) : String(a.criacao || a.criadoEm || '');
    const db = cb === 'atrasada' ? String(b.prazo) : String(b.criacao || b.criadoEm || '');
    return da.localeCompare(db);
  });
}

function formatarPrazo(prazo) {
  const m = String(prazo || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : '';
}

/**
 * Tarefas do lembrete no escopo: atrasadas (prazo vencido) e abertas
 * sem prazo há 3+ dias, status diferente de Concluída, obra dentro do
 * escopo de quem recebe. Ordenadas atrasadas -> sem prazo.
 */
function selecionarParaLembrete(tarefas, obras, user, hoje) {
  const listaObras = listaDe(obras).filter(Boolean);
  const noEscopo = obrasNoEscopo(listaObras, user);
  const escopoTotal = noEscopo.length === listaObras.length;
  const refsEscopo = new Set();
  for (const o of noEscopo) {
    if (o.cod) refsEscopo.add(String(o.cod));
    if (o._id) refsEscopo.add(String(o._id));
    if (o.nome) refsEscopo.add(normCmd(o.nome));
  }
  const selecionadas = listaDe(tarefas)
    .filter(t => t
      && normCmd(t.status) !== 'concluida'
      && String(t.desc || t.titulo || '').trim()
      && classeLembrete(t, hoje) !== null
      && (escopoTotal
        || refsEscopo.has(String(t.obra || ''))
        || refsEscopo.has(normCmd(t.obra))));
  return ordenarParaLembrete(selecionadas, hoje);
}

/** Nome antigo mantido para compatibilidade; seleção é a do lembrete. */
function selecionarAtrasadas(tarefas, obras, user, hoje) {
  return selecionarParaLembrete(tarefas, obras, user, hoje);
}

/** Itens numerados que serão persistidos (número -> tarefa). */
function itensNumerados(tarefas, limite = LIMITE_LEMBRETE) {
  return tarefas.slice(0, limite).map((t, i) => ({
    n: i + 1,
    id: String(t.id || t._id || ''),
    cod: String(t.cod || ''),
    obra: String(t.obra || ''),
    obraNome: String(t.obraNome || ''),
    desc: String(t.desc || t.titulo || '').trim()
  }));
}

/**
 * Rótulo compacto da idade (formatação 21/12/2026, a partir do print
 * real): "19d" para sem prazo; atrasada mantém a data do prazo, que é
 * a informação acionável: "prazo 10/12, 6d de atraso". Nada de repetir
 * "sem prazo há X dias" item a item — o grupo já diz a classe.
 */
function rotuloCompacto(tarefa, hoje) {
  if (classeLembrete(tarefa, hoje) === 'atrasada') {
    return `prazo ${formatarPrazo(tarefa.prazo)}, ${diasAtraso(tarefa.prazo, hoje)}d de atraso`;
  }
  return `${idadeDias(tarefa, hoje) || 0}d`;
}

/** Obras distintas (nome resolvido) entre as tarefas exibidas. */
function obrasExibidas(exibidas, obras) {
  return [...new Set(exibidas
    .map(t => nomeObraDeRegistro(t.obra, obras))
    .filter(Boolean))];
}

/**
 * Linha numerada compacta: "1. Descrição (19d)". A obra só entra item
 * a item quando a lista mistura obras; com obra única ela é nomeada
 * uma vez no cabeçalho/prefixo (ver montarMensagemLembrete e
 * montarParametroTemplate). Menção à obra no fim da descrição
 * ("... casa 4 obra timbumba") sai da exibição — dado gravado intacto.
 */
function linhaLembrete(tarefa, indice, obras, hoje, mostrarObra = false) {
  const nomeObra = nomeObraDeRegistro(tarefa.obra, obras);
  const descBruta = String(tarefa.desc || tarefa.titulo || '');
  const desc = formatarTextoTarefa(
    removerObraDaDescricao(descBruta, nomeObra) || descBruta);
  const detalhe = [mostrarObra ? nomeObra : '', rotuloCompacto(tarefa, hoje)]
    .filter(Boolean).join(' · ');
  return `${indice + 1}. ${desc} (${detalhe})`;
}

function prepararLembrete(tarefas, hoje) {
  const validas = (tarefas || []).filter(t => classeLembrete(t, hoje) !== null);
  return ordenarParaLembrete(validas, hoje);
}

/** Mensagem das 8h (texto livre, dentro da janela). Null = silêncio. */
function montarMensagemLembrete(tarefas, obras, hoje) {
  const ordenadas = prepararLembrete(tarefas, hoje);
  if (ordenadas.length === 0) return null;
  const exibidas = ordenadas.slice(0, LIMITE_LEMBRETE);
  const classes = new Set(ordenadas.map(t => classeLembrete(t, hoje)));
  const classesExibidas = new Set(exibidas.map(t => classeLembrete(t, hoje)));
  const titulo = classes.size > 1
    ? `⏰ *Tarefas para encerrar (${ordenadas.length})*`
    : classes.has('sem-prazo')
      ? `⏰ *Tarefas sem prazo há ${DIAS_SEM_PRAZO_LEMBRETE}+ dias (${ordenadas.length})*`
      : `⏰ *Tarefas atrasadas (${ordenadas.length})*`;
  const nomesObras = obrasExibidas(exibidas, obras);
  const obraUnica = nomesObras.length === 1 ? nomesObras[0] : '';
  const linhas = [];
  let classeAnterior = null;
  exibidas.forEach((t, i) => {
    const classe = classeLembrete(t, hoje);
    if (classesExibidas.size > 1 && classe !== classeAnterior) {
      if (linhas.length > 0) linhas.push('');
      linhas.push(classe === 'atrasada' ? '*Atrasadas:*' : `*Sem prazo há ${DIAS_SEM_PRAZO_LEMBRETE}+ dias:*`);
    }
    classeAnterior = classe;
    linhas.push(linhaLembrete(t, i, obras, hoje, !obraUnica));
  });
  const resto = ordenadas.length - exibidas.length;
  return `${titulo}` +
    (obraUnica ? `\nObra: ${obraUnica}` : '') +
    `\n\n${linhas.join('\n')}` +
    (resto > 0 ? `\n…e mais ${resto}. Veja todas no app.` : '') +
    '\n\nPara encerrar, responda *CONCLUIR* + número (ex.: CONCLUIR 1 ou CONCLUIR 1, 3).';
}

/**
 * Parâmetro {{1}} do template aprovado: SÓ a lista, achatada numa linha.
 * A Graph API recusa parâmetro com quebra de linha, tab ou espaços
 * múltiplos; título e instrução de encerramento vivem no corpo aprovado
 * do template, não no parâmetro. O corpo fixo diz "Tarefas atrasadas",
 * então o parâmetro carrega os rótulos de grupo quando há sem prazo —
 * sem quebrar o template aprovado. Teto de caracteres para o corpo
 * total caber no limite do template; o excedente vira aviso de resto.
 */
const LIMITE_PARAMETRO_TEMPLATE = 850;
function montarParametroTemplate(tarefas, obras, hoje) {
  const ordenadas = prepararLembrete(tarefas, hoje);
  if (ordenadas.length === 0) return null;
  const exibidas = ordenadas.slice(0, LIMITE_LEMBRETE);
  const classes = new Set(ordenadas.map(t => classeLembrete(t, hoje)));
  const nomesObras = obrasExibidas(exibidas, obras);
  const obraUnica = nomesObras.length === 1 ? nomesObras[0] : '';
  // Prefixo único: classe (quando não é só atrasada, que o corpo do
  // template já anuncia) e obra única nomeada uma vez só.
  // Ex.: "Sem prazo · Timbumba: 1. ... (19d) ▪ 2. ... (15d)".
  // Sem marcação *negrito* dentro do parâmetro: sem teste real não dá
  // para garantir que a Meta renderiza em vez de mostrar os asteriscos.
  let prefixo = '';
  if (classes.size === 1 && classes.has('sem-prazo')) {
    prefixo = obraUnica ? `Sem prazo · ${obraUnica}: ` : 'Sem prazo: ';
  } else if (classes.size === 1 && obraUnica) {
    prefixo = `${obraUnica}: `;
  } else if (obraUnica) {
    prefixo = `${obraUnica} — `;
  }
  let classeAnterior = null;
  const itens = exibidas.map((t, i) => {
    const classe = classeLembrete(t, hoje);
    let rotuloGrupo = '';
    if (classes.size > 1 && classe !== classeAnterior) {
      rotuloGrupo = classe === 'atrasada' ? 'Atrasadas: ' : 'Sem prazo: ';
    }
    classeAnterior = classe;
    return rotuloGrupo + linhaLembrete(t, i, obras, hoje, !obraUnica);
  });
  let resto = ordenadas.length - exibidas.length;
  const montar = () => prefixo + itens.join(' ▪ ');
  let parametro = montar();
  while (parametro.length > LIMITE_PARAMETRO_TEMPLATE && itens.length > 1) {
    itens.pop();
    resto++;
    parametro = montar();
  }
  if (resto > 0) parametro += ` ▪ …e mais ${resto}. Veja todas no app.`;
  return parametro.replace(/\s+/g, ' ').trim();
}

/**
 * "CONCLUIR 1", "fechar 1, 3", "encerrar 2 e 4" -> [1, 3].
 * Verbo sem número devolve [] (o chamador orienta); outra coisa, null.
 */
function detectarComandoConcluir(texto) {
  const t = normCmd(texto);
  const m = t.match(/^(concluir|conclui|fechar|fecha|encerrar|encerra|finalizar|finaliza)\b(.*)$/);
  if (!m) return null;
  const numeros = (m[2].match(/\d+/g) || []).map(n => parseInt(n, 10)).filter(n => n > 0);
  return [...new Set(numeros)];
}

async function gravarListaNumerada({ db, tenantId, from, tarefas, agora = Date.now(), origem = 'lembrete' }) {
  const itens = itensNumerados(tarefas);
  await db.ref(caminhoLista(tenantId, from)).set({
    itens,
    origem,
    enviadaEm: agora,
    expiraEm: agora + VALIDADE_LISTA_MS
  });
  return itens;
}

/**
 * Encerra tarefas pelos números da última lista enviada ao telefone.
 * Revalida o gate de escrita por obra antes de gravar; nunca encerra
 * fora do escopo/papel. Devolve a mensagem de resposta.
 */
async function concluirPorNumeros({
  db, tenantId, from, user, numeros, hoje, agora = Date.now(), podeRegistrarEscrita
}) {
  let snap = await db.ref(caminhoLista(tenantId, from)).once('value');
  let lista = snap.val();
  if (!lista) {
    // Listas gravadas antes da chave canônica (cadastro com 9 ou wa_id
    // cru) ainda valem por 24h: procura nas chaves legadas.
    const legadas = [...new Set([
      ...variantesTelefone(from),
      String(from == null ? '' : from).replace(/\D/g, '')
    ].filter(Boolean))];
    for (const chave of legadas) {
      snap = await db.ref(`whatsapp_lembrete_tarefas/${tenantId}/${chave}`).once('value');
      lista = snap.val();
      if (lista) break;
    }
  }
  const itens = Array.isArray(lista?.itens) ? lista.itens : [];
  if (!lista || itens.length === 0 || agora > Number(lista.expiraEm || 0)) {
    return '📋 Não tenho uma lista numerada válida para você (ela vale por 24h). ' +
      'Envie *TAREFA* para listar as abertas e depois *CONCLUIR* + número.';
  }
  if (!numeros || numeros.length === 0) {
    return `📋 Qual número encerrar? Responda *CONCLUIR* + número da lista (1-${itens.length}).`;
  }

  const porNumero = new Map(itens.map(i => [Number(i.n), i]));
  const fora = numeros.filter(n => !porNumero.has(n));
  const alvos = numeros.filter(n => porNumero.has(n)).map(n => porNumero.get(n));

  // Gate por obra antes de qualquer escrita.
  const autorizados = [];
  const bloqueados = [];
  for (const alvo of alvos) {
    const gate = typeof podeRegistrarEscrita === 'function'
      ? await podeRegistrarEscrita(db, tenantId, user, alvo.obra || null)
      : { ok: true };
    (gate && gate.ok ? autorizados : bloqueados).push(alvo);
  }

  let encerradas = [];
  let jaConcluidas = [];
  let naoAchadas = [];
  if (autorizados.length > 0) {
    const ref = db.ref(`tenants/${tenantId}/tarefas`);
    await ref.transaction((current) => {
      // A função pode rodar mais de uma vez (valor local velho, depois
      // o do servidor): os resultados são da última chamada, sem
      // duplicar encerradas/não achadas.
      encerradas = [];
      jaConcluidas = [];
      naoAchadas = [];
      const tarefas = listaDe(current);
      for (const alvo of autorizados) {
        // Identidade: ID, código único, ou descrição normalizada na
        // mesma obra (sem pontuação de borda/acento/caixa/sufixo de
        // obra) — o mesmo casamento da foto, sem título exato frágil.
        const daObra = tarefas.filter(t => t &&
          String(t.obra || '') === String(alvo.obra || ''));
        let achada = null;
        if (alvo.id) {
          const porId = daObra.filter(t => String(t.id || t._id || '') === String(alvo.id));
          if (porId.length === 1) achada = porId[0];
        }
        if (!achada && alvo.cod) {
          const porCodigo = daObra.filter(t => String(t.cod || '') === alvo.cod);
          if (porCodigo.length === 1) achada = porCodigo[0];
          else if (porCodigo.length > 1) {
            const chave = chaveDescricaoTarefa(alvo.desc, alvo.obraNome);
            const porDesc = porCodigo.filter(t =>
              chaveDescricaoTarefa(t.desc || t.titulo, alvo.obraNome) === chave);
            if (porDesc.length === 1) achada = porDesc[0];
          }
        }
        if (!achada && !alvo.cod) {
          const chave = chaveDescricaoTarefa(alvo.desc, alvo.obraNome);
          const porDesc = chave ? daObra.filter(t =>
            chaveDescricaoTarefa(t.desc || t.titulo, alvo.obraNome) === chave) : [];
          if (porDesc.length === 1) achada = porDesc[0];
        }
        const idx = achada ? tarefas.indexOf(achada) : -1;
        if (idx === -1) { naoAchadas.push(alvo); continue; }
        if (normCmd(tarefas[idx].status) === 'concluida') { jaConcluidas.push(alvo); continue; }
        tarefas[idx] = {
          ...tarefas[idx],
          status: 'Concluída',
          conclusao: hoje,
          perc: 100,
          concluidaPor: String(user?.nome || user?.email || 'WhatsApp'),
          alteradoPor: String(user?.nome || user?.email || 'WhatsApp'),
          alteradoPorRole: String(user?.role || ''),
          alteradoEm: agora,
          alteradoVia: 'WhatsApp',
          concluidaVia: 'WhatsApp',
          concluidaEm: new Date(agora).toISOString()
        };
        encerradas.push(alvo);
      }
      return tarefas;
    });
  }

  const linhas = [];
  if (encerradas.length > 0) {
    linhas.push('✅ *Encerradas:*');
    for (const a of encerradas) linhas.push(`${a.n}) ${formatarTextoTarefa(a.desc)}`);
  }
  if (jaConcluidas.length > 0) {
    linhas.push(`ℹ️ Já estavam concluídas: ${jaConcluidas.map(a => a.n).join(', ')}.`);
  }
  if (bloqueados.length > 0) {
    linhas.push(`⚠️ Sem permissão para encerrar: ${bloqueados.map(a => a.n).join(', ')} (obra fora do seu escopo ou papel sem escrita).`);
  }
  if (naoAchadas.length > 0) {
    linhas.push(`⚠️ Não achei mais no app: ${naoAchadas.map(a => a.n).join(', ')}.`);
  }
  if (fora.length > 0) {
    linhas.push(`⚠️ Número fora da lista: ${fora.join(', ')} (a lista vai de 1 a ${itens.length}).`);
  }
  return linhas.join('\n');
}

/**
 * Job das 8h: para cada tenant ativo com o módulo, cada usuário vinculado
 * (users/<email>.telefone|whatsappId) com papel de escrita recebe as
 * atrasadas e sem prazo há 3+ dias do escopo dele. Sem nada, silêncio.
 * `responder(para, msg, { tipo, templateName })` é o envio da Graph API.
 */
async function enviarLembretesTarefasAtrasadas({
  db, hoje, agora = Date.now(), responder, temModulo, tenantAtivo
}) {
  const [tenantsSnap, usersSnap] = await Promise.all([
    db.ref('tenants').once('value'),
    db.ref('users').once('value')
  ]);
  const tenants = tenantsSnap.val() || {};
  const users = usersSnap.val() || {};
  const resumo = { tenants: 0, enviados: 0, silencios: 0, templates: 0, falhas: 0, pendentesAtivacao: 0 };

  const porTenant = new Map();
  for (const [chaveEmail, u] of Object.entries(users)) {
    if (!u || !u.tenantId) continue;
    const telefone = String(u.whatsappId || u.telefone || '').replace(/\D/g, '');
    if (!telefone) continue;
    if (!ROLES_LEMBRETE.has(papelDe(u))) continue;
    if (['inativo', 'bloqueado', 'desativado', 'pendente'].includes(String(u.status || '').toLowerCase())) continue;
    if (!porTenant.has(String(u.tenantId))) porTenant.set(String(u.tenantId), []);
    porTenant.get(String(u.tenantId)).push({ user: u, telefone, email: chaveEmail.replace(/,/g, '.') });
  }

  for (const [tenantId, tenant] of Object.entries(tenants)) {
    const destinatarios = porTenant.get(tenantId) || [];
    if (destinatarios.length === 0) continue;
    if (typeof tenantAtivo === 'function' && !tenantAtivo(tenant)) continue;
    if (typeof temModulo === 'function' && !temModulo(tenant)) continue;
    resumo.tenants++;

    const [tarefasSnap, obrasSnap] = await Promise.all([
      db.ref(`tenants/${tenantId}/tarefas`).once('value'),
      db.ref(`tenants/${tenantId}/obras`).once('value')
    ]);
    const tarefas = tarefasSnap.val();
    const obras = obrasSnap.val();
    const templateName = String(tenant?.config?.whatsappTemplateLembrete || TEMPLATE_PADRAO);
    const estadosAtivacao = await carregarEstadosAtivacao(db, tenantId);

    const jaEnviados = new Set();
    for (const { user, telefone, email } of destinatarios) {
      const chave = chaveTelefone(telefone) || telefone;
      if (jaEnviados.has(chave)) continue;
      jaEnviados.add(chave);
      const selecionadas = selecionarParaLembrete(tarefas, obras, user, hoje);
      const msg = montarMensagemLembrete(selecionadas, obras, hoje);
      if (!msg) { resumo.silencios++; continue; }
      if (!vinculoVerificado(estadosAtivacao, email, telefone, agora)) {
        resumo.pendentesAtivacao++;
        continue;
      }

      await gravarListaNumerada({ db, tenantId, from: telefone, tarefas: selecionadas, agora });

      // Janela de 24h: sem mensagem recebida registrada ou última há mais
      // de 24h, proativo só via template aprovado. A atividade é lida
      // pela chave canônica (e variantes legadas), a mesma que o inbound
      // grava — antes lia pelo cadastro com 9 e nunca casava.
      const atividade = await lerAtividade(db, tenantId, telefone);
      const ultimaEm = Number(atividade?.ultimaMensagemEm || 0);
      const foraJanela = !(ultimaEm > 0 && (agora - ultimaEm) <= JANELA_META_MS);

      const resultado = await responder(
        destinoLembrete(telefone, atividade),
        foraJanela ? montarParametroTemplate(selecionadas, obras, hoje) : msg,
        { tipo: foraJanela ? 'template' : 'text', templateName }
      );
      // Só conta como enviado com aceite da Graph API: recusa vira
      // falha no resumo, nunca "enviados" fingido.
      if (resultado && resultado.ok) {
        resumo.enviados++;
        if (foraJanela) resumo.templates++;
      } else {
        resumo.falhas++;
      }
    }
  }
  return resumo;
}

module.exports = {
  LIMITE_LEMBRETE,
  DIAS_SEM_PRAZO_LEMBRETE,
  VALIDADE_LISTA_MS,
  TEMPLATE_PADRAO,
  caminhoLista,
  destinoLembrete,
  selecionarAtrasadas,
  selecionarParaLembrete,
  classeLembrete,
  itensNumerados,
  montarMensagemLembrete,
  montarParametroTemplate,
  detectarComandoConcluir,
  gravarListaNumerada,
  concluirPorNumeros,
  enviarLembretesTarefasAtrasadas,
  diasAtraso
};
