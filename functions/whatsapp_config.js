/**
 * functions/whatsapp_config.js
 *
 * Cadastro dos números autorizados a conversar com o bot de WhatsApp.
 *
 * O navegador NÃO grava `tenants/<id>/config/telefonesPermitidos`: ele chama
 * POST /api/admin/cargo com `acao: whatsapp_*` e o Firebase ID token. O handler
 * de cargos confirma que o chamador é admin da empresa e estas ações escrevem
 * com Admin SDK (ignorando as rules do cliente, que continuam restritas).
 *
 * A fonte canônica de autorização continua sendo `users/<email>.telefone` /
 * `.whatsappId`; `config.telefonesPermitidos` é o fallback por empresa. Por isso
 * o cadastro recusa números que já pertençam a outra empresa.
 */
'use strict';

const {
  normalizarTelefone,
  variantesTelefone,
  normalizarListaTelefones,
  verificarEstado,
  trialEncerrado
} = require('./whatsapp_auth');
const { hasFeature } = require('./plan_features');
const {
  atividadeDoNumero,
  statusVinculo,
  carregarEstadosAtivacao,
  gerarCodigoAtivacao,
  removerAtivacao
} = require('./whatsapp/ativacao');

const MAX_TELEFONES = 20;
const RE_TENANT = /^[A-Za-z0-9_-]{1,128}$/;
const BILLING_SEM_ESCRITA = new Set(['somente_leitura', 'bloqueado']);

function erro(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

/** Formata DDD+número para exibição: (98) 98526-2006. */
function formatarTelefone(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

function e164(numero) {
  return `55${String(numero || '').replace(/\D/g, '')}`;
}

/**
 * Compara dois números tolerando a variação do nono dígito do celular. É o que
 * evita o falso "não cadastrado" quando a operadora entrega 98 8498-6360 e o
 * painel guardou 98 98498-6360 (ou vice-versa).
 */
function mesmoNumero(a, b) {
  const variantesA = variantesTelefone(a);
  if (!variantesA.length) return false;
  const variantesB = new Set(variantesTelefone(b));
  return variantesA.some((numero) => variantesB.has(numero));
}

function lerTelefones(tenant) {
  const bruto = tenant && tenant.config && tenant.config.telefonesPermitidos;
  return [...new Set(normalizarListaTelefones(bruto))];
}

function telefonesResposta(numeros) {
  return numeros.map((numero) => ({
    numero,
    formatado: formatarTelefone(numero),
    e164: e164(numero)
  }));
}

function tenantDoChamador(dados, chamador) {
  const alvo = dados && dados.tenantId ? String(dados.tenantId).trim() : '';
  let tid;
  if (chamador && chamador.ehMaster) {
    // Master pode operar qualquer empresa; sem alvo explícito usa o próprio
    // tenant quando existir (o painel comum não exibe seletor de empresa).
    tid = alvo || String((chamador && chamador.tenantId) || '');
    if (tid === 'MASTER_SYSTEM') tid = '';
  } else {
    tid = String((chamador && chamador.tenantId) || '');
  }
  if (!tid) {
    throw erro(400, 'tenant_obrigatorio', 'Selecione a empresa para configurar o WhatsApp.');
  }
  if (!RE_TENANT.test(tid)) {
    throw erro(400, 'tenant_invalido', 'Empresa inválida.');
  }
  return tid;
}

async function carregarTenant(db, tenantId) {
  const snap = await db.ref(`tenants/${tenantId}`).once('value');
  const tenant = snap && typeof snap.val === 'function' ? snap.val() : null;
  if (!tenant) throw erro(404, 'tenant_inexistente', 'Empresa não encontrada.');
  return tenant;
}

function diasDeTrial(tenant) {
  const expiracao = Number(tenant && tenant.trialExpiracao);
  if (!expiracao) return null;
  return Math.max(0, Math.ceil((expiracao - Date.now()) / 86400000));
}

function statusDoPlano(tenant) {
  return {
    plano: (tenant && tenant.plano) || null,
    billingState: (tenant && tenant.billingState) || null,
    automacaoLiberada: hasFeature('whatsapp.automacao', tenant && tenant.plano, tenant),
    trialDiasRestantes: diasDeTrial(tenant),
    trialVencido: trialEncerrado(tenant)
  };
}

/** Mapa número normalizado (e variante do 9º dígito) -> usuários. */
async function mapaUsuarios(db) {
  const snap = await db.ref('users').once('value');
  const users = (snap && typeof snap.val === 'function' ? snap.val() : null) || {};
  const mapa = new Map();
  for (const [email, user] of Object.entries(users)) {
    if (!user || !user.tenantId) continue;
    for (const bruto of [user.whatsappId, user.telefone]) {
      for (const numero of variantesTelefone(bruto)) {
        if (!mapa.has(numero)) mapa.set(numero, []);
        mapa.get(numero).push({
          tenantId: String(user.tenantId),
          email,
          nome: user.nome || user.name || '',
          role: user.role || null,
          status: user.status || 'ativo'
        });
      }
    }
  }
  return mapa;
}

/**
 * Conflito é qualquer vínculo do número com OUTRA empresa: usuário canônico ou
 * allowlist. Sem isso, cadastrar aqui poderia sequestrar/ambiguar um número.
 */
function conflitoDoNumero(numero, tenantId, usuarios, tenants) {
  const usuariosDoNumero = usuarios.get(numero) || [];
  const usuarioOutroTenant = usuariosDoNumero.find((u) => u.tenantId && u.tenantId !== tenantId);
  if (usuarioOutroTenant) {
    return { tipo: 'usuario', tenantId: usuarioOutroTenant.tenantId };
  }
  for (const [outroId, outro] of Object.entries(tenants || {})) {
    if (outroId === tenantId) continue;
    if (lerTelefones(outro).some((salvo) => mesmoNumero(salvo, numero))) {
      return { tipo: 'allowlist', tenantId: outroId };
    }
  }
  return null;
}

async function carregarMapas(db) {
  const [usuarios, tenantsSnap] = await Promise.all([
    mapaUsuarios(db),
    db.ref('tenants').once('value')
  ]);
  const tenants = (tenantsSnap && typeof tenantsSnap.val === 'function' ? tenantsSnap.val() : null) || {};
  return { usuarios, tenants };
}

function normalizarEntrada(entrada) {
  const numeros = [];
  const invalidos = [];
  for (const item of entrada) {
    if (item == null) continue;
    for (const parte of String(item).split(/[,;\n]+/)) {
      const bruto = parte.trim();
      if (!bruto) continue;
      const numero = normalizarTelefone(bruto);
      if (!numero) {
        if (invalidos.length < 10) invalidos.push(bruto.slice(0, 40));
        continue;
      }
      if (!numeros.some((existente) => mesmoNumero(existente, numero))) numeros.push(numero);
    }
  }
  return { numeros, invalidos };
}

async function acaoListar({ db }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);
  return {
    ok: true,
    tenantId,
    ...statusDoPlano(tenant),
    telefones: telefonesResposta(lerTelefones(tenant))
  };
}

async function acaoSalvar({ db }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);

  if (tenant.status === 'inativo' || tenant.status === 'bloqueado') {
    throw erro(403, 'tenant_inativo', 'A empresa está inativa/bloqueada para alterações.');
  }
  if (BILLING_SEM_ESCRITA.has(tenant.billingState)) {
    throw erro(
      403,
      'plano_somente_leitura',
      'O plano está em somente leitura ou bloqueado. Faça upgrade para alterar os números.'
    );
  }
  // Mesma matriz do webhook: só Pro+ cadastra. Durante o trial a prévia vale;
  // ao vencer, o cadastro fica bloqueado até o upgrade.
  if (!hasFeature('whatsapp.automacao', tenant.plano, tenant)) {
    const venceu = trialEncerrado(tenant);
    throw erro(
      403,
      venceu ? 'trial_encerrado' : 'plano_sem_automacao',
      venceu
        ? 'Seu período de teste terminou. Faça upgrade para o Pro para cadastrar números.'
        : 'A automação no WhatsApp está disponível nos planos Pro e superiores.'
    );
  }

  const temLista = Array.isArray(dados.telefones);
  const temTelefone = dados.telefone != null && String(dados.telefone).trim() !== '';
  if (!temLista && !temTelefone) {
    throw erro(400, 'dados_invalidos', 'Informe os números de WhatsApp.');
  }
  const entrada = temLista ? dados.telefones : [dados.telefone];
  if (entrada.length > 200) {
    throw erro(400, 'lista_muito_grande', 'Envie menos números por vez.');
  }

  const { numeros, invalidos } = normalizarEntrada(entrada);
  if (invalidos.length) {
    const falha = erro(
      400,
      'telefone_invalido',
      `Número inválido: ${invalidos.join(', ')}. Use DDD + número (ex.: 98 98526-2006).`
    );
    falha.invalidos = invalidos;
    throw falha;
  }
  if (numeros.length > MAX_TELEFONES) {
    throw erro(400, 'limite_telefones', `Cadastre no máximo ${MAX_TELEFONES} números.`);
  }

  // Lista vazia é permitida: significa remover todos os números.
  const { usuarios, tenants } = await carregarMapas(db);
  for (const numero of numeros) {
    const conflito = conflitoDoNumero(numero, tenantId, usuarios, tenants);
    if (conflito) {
      throw erro(
        409,
        'numero_de_outra_empresa',
        `O número ${formatarTelefone(numero)} já está vinculado a outra empresa.`
      );
    }
  }

  await db.ref(`tenants/${tenantId}/config/telefonesPermitidos`).set(numeros.length ? numeros : null);

  return {
    ok: true,
    tenantId,
    ...statusDoPlano(tenant),
    telefones: telefonesResposta(numeros)
  };
}

async function acaoTestar({ db }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);
  const salvos = lerTelefones(tenant);

  let alvos = salvos;
  if (dados.telefone != null && String(dados.telefone).trim() !== '') {
    const numero = normalizarTelefone(dados.telefone);
    if (!numero) throw erro(400, 'telefone_invalido', 'Informe DDD + número.');
    alvos = [numero];
  } else if (Array.isArray(dados.telefones) && dados.telefones.length) {
    const { numeros, invalidos } = normalizarEntrada(dados.telefones);
    if (invalidos.length || !numeros.length) {
      throw erro(400, 'telefone_invalido', 'Um ou mais números estão em formato inválido.');
    }
    alvos = numeros;
  }

  const { usuarios, tenants } = await carregarMapas(db);
  const atividade = {};
  for (const numero of alvos) {
    // A atividade é gravada com o número exatamente como chegou da Meta; pode
    // estar na variante sem o nono dígito. Consulta todas e usa a mais recente.
    let registro = null;
    for (const variante of variantesTelefone(numero)) {
      const snap = await db.ref(`whatsapp_atividade/${tenantId}/${variante}`).once('value');
      const valor = snap && typeof snap.val === 'function' ? snap.val() : null;
      if (valor && (!registro || Number(valor.ultimaMensagemEm) > Number(registro.ultimaMensagemEm))) {
        registro = valor;
      }
    }
    atividade[numero] = registro;
  }

  const plano = statusDoPlano(tenant);
  const resultados = alvos.map((numero) => {
    const usuariosDoNumero = usuarios.get(numero) || [];
    const usuarioMesmoTenant = usuariosDoNumero.find((u) => u.tenantId === tenantId) || null;
    const conflito = conflitoDoNumero(numero, tenantId, usuarios, tenants);
    const cadastrado = salvos.some((salvo) => mesmoNumero(salvo, numero));
    const autorizado = !conflito && (cadastrado || !!usuarioMesmoTenant);
    const contaPermite = verificarEstado(
      usuarioMesmoTenant ? { status: usuarioMesmoTenant.status } : null,
      tenant
    ).ok;
    const registro = atividade[numero];

    let motivo = null;
    if (conflito) motivo = 'numero_de_outra_empresa';
    else if (!autorizado) motivo = 'numero_nao_cadastrado';
    else if (!contaPermite) motivo = 'conta_bloqueada';
    else if (!plano.automacaoLiberada) motivo = plano.trialVencido ? 'trial_encerrado' : 'plano_sem_automacao';

    return {
      numero,
      formatado: formatarTelefone(numero),
      e164: e164(numero),
      cadastrado,
      usuario: usuarioMesmoTenant
        ? {
            nome: usuarioMesmoTenant.nome || '',
            email: usuarioMesmoTenant.email || '',
            status: usuarioMesmoTenant.status || 'ativo'
          }
        : null,
      autorizado,
      contaPermite,
      planoPermite: plano.automacaoLiberada,
      pronto: autorizado && contaPermite && plano.automacaoLiberada,
      motivo,
      ultimaMensagemEm: registro && Number(registro.ultimaMensagemEm) > 0
        ? Number(registro.ultimaMensagemEm)
        : null,
      ultimoStatus: (registro && registro.ultimoStatus) || null
    };
  });

  return {
    ok: true,
    tenantId,
    ...plano,
    resultados
  };
}

// ==================== VÍNCULO NÚMERO ↔ USUÁRIO ====================
// É o vínculo em `users/<email>.whatsappId` que faz o bot herdar o papel do
// usuário (admin, engenheiro, RH...). Sem ele, o número cai na allowlist da
// empresa e o bot recusa lançamentos por falta de autoridade.

function chaveEmail(email) {
  return String(email || '').trim().toLowerCase().replace(/\./g, ',');
}

function emailDeChave(chave) {
  return String(chave || '').replace(/,/g, '.');
}


/**
 * Pessoas do tenant a partir das fontes que já existem (lista do tenant,
 * passaporte global, perfil e dono). É a base da cobrança de ativação:
 * admin sem número também precisa aparecer, não só quem já vinculou.
 */
async function carregarPessoas(db, tenantId, tenant) {
  const [usersSnap, profilesSnap] = await Promise.all([
    db.ref('users').once('value'),
    db.ref('profiles').once('value')
  ]);
  const users = (usersSnap && usersSnap.val()) || {};
  const profiles = (profilesSnap && profilesSnap.val()) || {};
  const pessoas = new Map();

  const garantir = (emailBruto) => {
    const email = String(emailBruto || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return null;
    if (!pessoas.has(email)) {
      pessoas.set(email, {
        email, nome: '', role: null, status: null, numero: '', ehDono: false
      });
    }
    return pessoas.get(email);
  };
  // Prioridade de papel/status: perfil > passaporte > lista do tenant
  // (a lista pode estar velha após promoção/rebaixamento). O número
  // canônico continua sendo o do passaporte, que é o que o webhook lê.
  const mesclar = (pessoa, dados, { numeroCanonico = false, prioridade = 0 } = {}) => {
    if (!pessoa || !dados) return;
    if (!pessoa.nome) pessoa.nome = dados.nome || dados.name || '';
    if (prioridade >= (pessoa._prioridade || 0)) {
      if (dados.role) pessoa.role = dados.role;
      if (dados.status) pessoa.status = dados.status;
      pessoa._prioridade = prioridade;
    }
    const numero = normalizarTelefone(dados.whatsappId || dados.telefone);
    if (numero && (numeroCanonico || !pessoa.numero)) pessoa.numero = numero;
  };

  const listaTenant = Array.isArray(tenant && tenant.usuarios)
    ? tenant.usuarios
    : Object.values((tenant && tenant.usuarios) || {});
  for (const item of listaTenant) {
    if (item) mesclar(garantir(item.email || item.username), item, { prioridade: 1 });
  }
  for (const [chave, user] of Object.entries(users)) {
    if (!user || String(user.tenantId || '') !== tenantId) continue;
    mesclar(garantir(emailDeChave(chave)), user, { numeroCanonico: true, prioridade: 2 });
  }
  for (const perfil of Object.values(profiles)) {
    if (!perfil || String(perfil.tenantId || '') !== tenantId) continue;
    mesclar(garantir(perfil.email), perfil, { prioridade: 3 });
  }
  const dono = garantir(tenant && tenant.emailAdmin);
  if (dono) {
    dono.ehDono = true;
    dono.role = 'admin';
  }
  return pessoas;
}

function pessoaAtiva(pessoa) {
  return !['inativo', 'bloqueado', 'desativado', 'pendente']
    .includes(String((pessoa && pessoa.status) || '').toLowerCase());
}

function statusDaPessoa(pessoa, estados) {
  const registro = estados.ativacoes[chaveEmail(pessoa.email)] || null;
  const atividade = atividadeDoNumero(estados.atividades, pessoa.numero);
  return statusVinculo({ registro, atividade, numero: pessoa.numero });
}

function pessoaResposta(pessoa, estados) {
  const ativacao = statusDaPessoa(pessoa, estados);
  return {
    email: pessoa.email,
    nome: pessoa.nome || '',
    role: pessoa.role || null,
    ehDono: !!pessoa.ehDono,
    numero: pessoa.numero || '',
    formatado: pessoa.numero ? formatarTelefone(pessoa.numero) : '',
    statusAtivacao: ativacao.status,
    origemAtivacao: ativacao.origem,
    verificadoEm: ativacao.verificadoEm || null,
    codigoExpiraEm: ativacao.codigoExpiraEm || null,
    codigoExpirado: !!ativacao.codigoExpirado
  };
}

/** Admins/dono ativos: quem a ativação obrigatória cobra no banner. */
async function listarAdminsAtivacao(db, tenantId, tenant) {
  const [pessoas, estados] = await Promise.all([
    carregarPessoas(db, tenantId, tenant),
    carregarEstadosAtivacao(db, tenantId)
  ]);
  const admins = [...pessoas.values()]
    .filter((p) => pessoaAtiva(p) && (p.ehDono || p.role === 'admin'))
    .map((p) => pessoaResposta(p, estados))
    .sort((a, b) => String(a.nome || a.email).localeCompare(String(b.nome || b.email)));
  return { admins, estados, pessoas };
}

async function acaoAtivacaoStatus({ db }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);
  const plano = statusDoPlano(tenant);
  const { admins } = await listarAdminsAtivacao(db, tenantId, tenant);
  const pendencias = plano.automacaoLiberada
    ? admins.filter((a) => a.statusAtivacao !== 'verificado')
    : [];
  return {
    ok: true,
    tenantId,
    ...plano,
    admins,
    pendencias,
    completo: pendencias.length === 0
  };
}

async function acaoGerarCodigoAtivacao({ db, auth }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);
  const plano = statusDoPlano(tenant);
  if (!plano.automacaoLiberada) {
    throw erro(
      403,
      plano.trialVencido ? 'trial_encerrado' : 'plano_sem_automacao',
      plano.trialVencido
        ? 'Seu período de teste terminou. Faça upgrade para o Pro para ativar o WhatsApp.'
        : 'A automação no WhatsApp está disponível nos planos Pro e superiores.'
    );
  }
  const email = String(dados.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw erro(400, 'email_invalido', 'Informe o e-mail do usuário.');
  }
  const [pessoas, estados] = await Promise.all([
    carregarPessoas(db, tenantId, tenant),
    carregarEstadosAtivacao(db, tenantId)
  ]);
  const pessoa = pessoas.get(email);
  if (!pessoa) throw erro(404, 'usuario_nao_encontrado', 'Usuário não encontrado nesta empresa.');
  if (pessoa.role === 'super_admin' && !(chamador && chamador.ehMaster)) {
    throw erro(403, 'sem_permissao', 'Somente o administrador geral pode ativar número de uma conta super_admin.');
  }
  if (!pessoa.numero) {
    throw erro(400, 'sem_numero', 'Vincule um número de WhatsApp antes de gerar o código de ativação.');
  }
  // Número legado só no perfil/lista não existe no passaporte que o
  // webhook lê: gerar código sem criar o vínculo canônico entregaria um
  // código que o bot responde "sem vínculo". Vincular primeiro resolve.
  const chave = chaveEmail(email);
  const snapCanonico = await db.ref(`users/${chave}`).once('value');
  const canonico = (snapCanonico && snapCanonico.val()) || null;
  const numeroCanonico = normalizarTelefone(
    canonico && (canonico.whatsappId || canonico.telefone)
  );
  if (!numeroCanonico || !mesmoNumero(numeroCanonico, pessoa.numero)) {
    const vinculado = await acaoVincular(
      { db, auth }, { email, telefone: pessoa.numero }, chamador
    );
    return {
      ok: true, tenantId, email,
      numero: vinculado.numero, formatado: vinculado.formatado,
      ativacao: vinculado.ativacao
    };
  }
  const atual = statusDaPessoa(pessoa, estados);
  if (atual.status === 'verificado') {
    return {
      ok: true, tenantId, email,
      numero: pessoa.numero, formatado: formatarTelefone(pessoa.numero),
      ativacao: { status: 'verificado', origem: atual.origem, codigo: null }
    };
  }
  const gerado = await gerarCodigoAtivacao({
    db, tenantId, email, numero: pessoa.numero, respeitarCooldown: true
  });
  return {
    ok: true, tenantId, email,
    numero: pessoa.numero, formatado: formatarTelefone(pessoa.numero),
    ativacao: gerado
  };
}

async function acaoListarVinculos({ db }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  const tenant = await carregarTenant(db, tenantId);
  const [pessoas, estados] = await Promise.all([
    carregarPessoas(db, tenantId, tenant),
    carregarEstadosAtivacao(db, tenantId)
  ]);
  const vinculos = [...pessoas.values()]
    .filter((p) => p.numero)
    .map((p) => pessoaResposta(p, estados));
  return { ok: true, tenantId, vinculos };
}

async function acaoVincular({ db, auth }, dados, chamador) {
  const tenantId = tenantDoChamador(dados, chamador);
  await carregarTenant(db, tenantId);

  const email = String(dados.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw erro(400, 'email_invalido', 'Informe o e-mail do usuário.');
  }
  const chave = chaveEmail(email);
  const snap = await db.ref(`users/${chave}`).once('value');
  const user = (snap && typeof snap.val === 'function' ? snap.val() : null) || null;

  // O passaporte `users/<email>` pode não existir (contas antigas vivem só em
  // `profiles/<uid>`). Resolve o uid pelo Auth e trata o perfil como fonte.
  let uid = String((user && user.uid) || '');
  if (!uid && auth && typeof auth.getUserByEmail === 'function') {
    const registro = await auth.getUserByEmail(email).catch(() => null);
    uid = String((registro && registro.uid) || '');
  }
  if (!uid && !user) {
    throw erro(404, 'usuario_nao_encontrado', 'Usuário não encontrado no sistema de acesso.');
  }
  const perfilSnap = uid ? await db.ref(`profiles/${uid}`).once('value') : null;
  const perfil = (perfilSnap && typeof perfilSnap.val === 'function' ? perfilSnap.val() : null) || {};

  const tenantDoUsuario = String(perfil.tenantId || (user && user.tenantId) || '');
  if (tenantDoUsuario && tenantDoUsuario !== tenantId) {
    throw erro(403, 'tenant_invalido', 'Este usuário pertence a outra empresa.');
  }

  // O papel gravado no passaporte é o que o bot herda. Um admin de empresa
  // não pode vincular um número a uma conta super_admin (nem gravar esse
  // papel no passaporte dela): vínculo de super_admin é só do master.
  const papel = perfil.role || (user && user.role) || null;
  if (papel === 'super_admin' && !(chamador && chamador.ehMaster)) {
    throw erro(403, 'sem_permissao', 'Somente o administrador geral pode vincular número a uma conta super_admin.');
  }

  const numeroAnterior = normalizarTelefone(
    (user && (user.whatsappId || user.telefone)) || perfil.whatsappId || perfil.telefone
  );
  const bruto = String(dados.telefone == null ? '' : dados.telefone).trim();
  const numero = bruto ? normalizarTelefone(bruto) : '';
  if (bruto && !numero) {
    throw erro(400, 'telefone_invalido', 'Use DDD + número (ex.: 98 98526-2006).');
  }

  if (numero) {
    const { usuarios, tenants } = await carregarMapas(db);
    if (conflitoDoNumero(numero, tenantId, usuarios, tenants)) {
      throw erro(409, 'numero_de_outra_empresa', `O número ${formatarTelefone(numero)} já está vinculado a outra empresa.`);
    }
    const mesmoTenant = (usuarios.get(numero) || [])
      .find((u) => u.tenantId === tenantId && u.email !== chave);
    if (mesmoTenant) {
      throw erro(409, 'numero_em_uso', `O número ${formatarTelefone(numero)} já está vinculado a ${emailDeChave(mesmoTenant.email)}.`);
    }
  }

  // Cria/atualiza o passaporte global: é dele que o webhook lê o número e o papel.
  await db.ref(`users/${chave}`).update({
    uid: uid || null,
    tenantId,
    role: papel,
    nome: perfil.name || (user && user.nome) || '',
    // Usuário desativado no perfil não ganha acesso ao bot por um passaporte
    // recém-criado sem status (o webhook barra por `users/<email>.status`).
    ...(perfil.status ? { status: perfil.status } : {}),
    whatsappId: numero || null
  });
  if (uid) {
    try { await db.ref(`profiles/${uid}`).update({ whatsappId: numero || null }); } catch (_) { /* espelho best effort */ }
  }

  // Ativação obrigatória: número novo/trocado nasce pendente com código;
  // mesmo número já verificado (código ou atividade legada) não reseta;
  // desvincular apaga o estado para o próximo vínculo começar do zero.
  let ativacao;
  if (!numero) {
    await removerAtivacao(db, tenantId, email);
    ativacao = { status: 'sem_numero', codigo: null };
  } else if (numeroAnterior && mesmoNumero(numeroAnterior, numero)) {
    const estados = await carregarEstadosAtivacao(db, tenantId);
    const atual = statusVinculo({
      registro: estados.ativacoes[chave] || null,
      atividade: atividadeDoNumero(estados.atividades, numero),
      numero
    });
    if (atual.status === 'verificado') {
      ativacao = { status: 'verificado', origem: atual.origem, codigo: null };
    } else {
      try {
        ativacao = await gerarCodigoAtivacao({
          db, tenantId, email, numero, respeitarCooldown: true
        });
      } catch (e) {
        if (!e || e.code !== 'ativacao_cooldown') throw e;
        ativacao = {
          status: 'pendente', codigo: null,
          codigoExpiraEm: atual.codigoExpiraEm || null,
          retryAfter: e.retryAfter || null
        };
      }
    }
  } else {
    ativacao = await gerarCodigoAtivacao({ db, tenantId, email, numero });
  }

  return {
    ok: true,
    tenantId,
    email,
    numero,
    formatado: numero ? formatarTelefone(numero) : '',
    ativacao
  };
}

const acoesWhatsapp = {
  whatsapp_listar: acaoListar,
  whatsapp_salvar: acaoSalvar,
  whatsapp_testar: acaoTestar,
  whatsapp_vinculos: acaoListarVinculos,
  whatsapp_vincular: acaoVincular,
  whatsapp_ativacao_status: acaoAtivacaoStatus,
  whatsapp_ativacao_codigo: acaoGerarCodigoAtivacao
};

module.exports = {
  acoesWhatsapp,
  formatarTelefone,
  lerTelefones,
  MAX_TELEFONES
};
