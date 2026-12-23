// Centraliza TODA alteração de cargo/tenant em código de servidor (Admin SDK).
//
// O navegador nunca escreve role/tenantId/status em profiles/<uid> nem em
// users/<email>: ele chama POST /api/admin/cargo com o Firebase ID token.
// Aqui o token é verificado e o papel do chamador é reconfirmado no banco.

const { EMAIL_MESTRA, chaveEmail, emailNormalizado, normalizarRole } = require('./claims');
const { validarCorpo, hashIp, consumirCota } = require('./abuso');
const { ACOES_DESTRUTIVAS, contextoRequisicao, registrar, reservarOperacao, liberarOperacao } = require('./auditoria');
const { acoesWhatsapp } = require('./whatsapp_config');
const {
  ROLES_EDITAVEIS, validarEntradaPermissoes, aplicarEntradaPermissoes, matrizEfetiva
} = require('./permissoes');

const ROLES_TENANT = new Set(['admin', 'rh', 'engenheiro', 'encarregado', 'comprador', 'pendente']);
const ROLES_MASTER = new Set([...ROLES_TENANT, 'super_admin', 'desativado', 'bloqueado']);

// Cargo RH: fica entre admin e engenheiro. O admin escolhe, por usuário, quais
// módulos ele pode usar e em quais obras atua. Padrão = pessoas/ponto.
const MODULOS_RH = new Set([
  'funcionarios', 'presenca', 'almocos', 'tarefas', 'obras', 'medicao',
  'estoque', 'compras', 'financeiro', 'orcamento', 'aprovacoes'
]);
const MODULOS_RH_PADRAO = { funcionarios: true, presenca: true, almocos: true };

/** Aceita apenas chaves conhecidas e valores booleanos; padrão quando ausente. */
function normalizarModulosRh(valor, cargo) {
  if (cargo !== 'rh') return null;
  const entrada = valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : null;
  if (!entrada) return { ...MODULOS_RH_PADRAO };
  const saida = {};
  MODULOS_RH.forEach(modulo => {
    if (entrada[modulo] === true) saida[modulo] = true;
  });
  return saida;
}

function erro(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

function responder(res, status, payload) {
  return res.status(status).json(payload);
}

function uidValido(valor) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(String(valor || ''));
}

/** Verifica o ID token e resolve o papel do chamador sem confiar no cliente. */
async function verificarChamador(req, { auth, db }) {
  const header = String((req.headers && req.headers.authorization) || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) throw erro(401, 'nao_autenticado', 'Informe o token de autenticação.');

  let claims;
  try {
    claims = await auth.verifyIdToken(match[1].trim(), true);
  } catch (e) {
    throw erro(401, 'token_invalido', 'Sua sessão expirou. Entre novamente.');
  }

  const uid = String(claims.uid || '');
  const email = emailNormalizado(claims.email);
  if (!uid || !email) throw erro(401, 'token_invalido', 'Token sem identidade válida.');

  const [userRecord, perfilSnap, allowSnap, passaporteSnap] = await Promise.all([
    auth.getUser(uid).catch(() => null),
    db.ref(`profiles/${uid}`).once('value').catch(() => null),
    db.ref(`super_admins/${uid}`).once('value').catch(() => null),
    db.ref(`users/${chaveEmail(email)}`).once('value').catch(() => null)
  ]);

  if (!userRecord || userRecord.disabled) {
    throw erro(403, 'conta_bloqueada', 'Esta conta está bloqueada no Firebase Auth.');
  }

  const perfil = (perfilSnap && perfilSnap.val()) || {};
  const allow = (allowSnap && allowSnap.val()) || null;
  const passaporte = (passaporteSnap && passaporteSnap.val()) || {};

  const ehMaster =
    email === EMAIL_MESTRA ||
    !!(allow && allow.ativo !== false) ||
    (claims.role === 'super_admin' && perfil.role === 'super_admin' && passaporte.role === 'super_admin');
  const ehAdmin = !ehMaster && (claims.role === 'admin' || perfil.role === 'admin');

  if (!ehMaster && !ehAdmin) throw erro(403, 'sem_permissao', 'Acesso restrito a administradores.');

  return {
    uid,
    email,
    claims,
    ehMaster,
    ehAdmin,
    tenantId: perfil.tenantId || claims.tenantId || null
  };
}

async function resolverAlvo(db, auth, dados) {
  let uid = String(dados.uid || '').trim();
  let email = emailNormalizado(dados.email);
  if (uid && !uidValido(uid)) throw erro(400, 'uid_invalido', 'UID inválido.');
  if (email.length > 254) throw erro(400, 'email_invalido', 'E-mail inválido.');

  if (!uid && email) {
    const snap = await db.ref('profiles').orderByChild('email').equalTo(email).once('value');
    const encontrados = (snap && snap.val()) || {};
    uid = Object.keys(encontrados)[0] || '';
    if (!uid) {
      const passaporteUid = await db.ref(`users/${chaveEmail(email)}/uid`).once('value');
      uid = (passaporteUid && passaporteUid.val()) || '';
    }
  }

  if (!uid && email && auth.getUserByEmail) {
    try {
      const registro = await auth.getUserByEmail(email);
      uid = registro.uid;
    } catch (e) {
      if (!e || !/user-not-found/.test(e.code || '')) throw e;
    }
  }

  if (uid && !email) {
    const snap = await db.ref(`profiles/${uid}`).once('value');
    const perfil = (snap && snap.val()) || {};
    email = emailNormalizado(perfil.email);
    if (!email && auth.getUser) {
      const registro = await auth.getUser(uid).catch(() => null);
      email = emailNormalizado(registro && registro.email);
    }
  }

  if (!uid || !email) throw erro(404, 'alvo_nao_encontrado', 'Usuário de destino não encontrado.');
  return { uid, email };
}

async function lerPerfil(db, uid) {
  const snap = await db.ref(`profiles/${uid}`).once('value');
  return (snap && snap.val()) || {};
}

async function lerPassaporte(db, email) {
  const snap = await db.ref(`users/${chaveEmail(email)}`).once('value');
  return (snap && snap.val()) || null;
}

/**
 * F5 — o e-mail administrador do tenant é o dono da empresa. As rules dão
 * poder de admin a ele pelo e-mail, independente do cargo do perfil: um
 * segundo admin que rebaixe o dono não tira os poderes dele, só quebra o
 * cadastro (o perfil passa a dizer 'rh' e as rules continuam tratando o
 * dono como admin). Por isso NINGUÉM altera ou remove o dono por
 * definir_cargo/remover_usuario — nem o master. A única via para trocar
 * o dono é a transferência de titularidade (acaoTransferirTitularidade),
 * que troca o emailAdmin no tenant antes de qualquer rebaixamento.
 * A API é a única via que escreve o cargo de outro usuário (as rules já
 * negam escrita direta em profiles/<uid>/role e users/<email>/role para
 * não-super-admin); o bloqueio aqui fecha o vetor real.
 */
async function ehEmailAdminDoTenant(db, tenantId, email) {
  if (!db || !tenantId || tenantId === 'MASTER_SYSTEM' || !email) return false;
  const snap = await db.ref(`tenants/${tenantId}/emailAdmin`).once('value').catch(() => null);
  const emailAdmin = emailNormalizado(snap && snap.val());
  return !!emailAdmin && emailAdmin === emailNormalizado(email);
}

async function registrarAuditoria(db, ator, acao, alvo, sucesso, detalhes, contexto, obrigatoria = false) {
  // ator null: token inválido/escalada negada também deixam rastro.
  return registrar(db, { ator, acao, alvo, sucesso, detalhes, contexto, obrigatoria });
}

/** CMD: define o cargo de outro usuário. Nunca permite autoalteração. */
async function acaoDefinirCargo({ db, auth }, dados, chamador) {
  const alvo = await resolverAlvo(db, auth, dados);
  if (alvo.uid === chamador.uid || alvo.email === chamador.email) {
    throw erro(400, 'auto_alteracao', 'Você não pode alterar seu próprio cargo por aqui.');
  }

  // role ausente NÃO pode virar 'admin' por padrão: isso promoveria o alvo
  // silenciosamente quando o campo é omitido por engano ou por ataque.
  const cargoBruto = String(dados.role == null ? '' : dados.role).trim();
  if (!cargoBruto) throw erro(400, 'cargo_obrigatorio', 'Informe o cargo desejado.');
  const cargo = normalizarRole(cargoBruto);
  // A negativa de privilégio vem antes da whitelist: promover a super_admin
  // é sempre 403 para não-master, nunca um mero "cargo inválido".
  if (cargo === 'super_admin' && !chamador.ehMaster) {
    throw erro(403, 'sem_permissao', 'Somente Super Admin pode conceder acesso master.');
  }
  const permitidas = chamador.ehMaster ? ROLES_MASTER : ROLES_TENANT;
  if (!permitidas.has(cargo)) throw erro(400, 'cargo_invalido', 'Cargo não reconhecido.');

  const [perfil, passaporte] = await Promise.all([
    lerPerfil(db, alvo.uid),
    lerPassaporte(db, alvo.email)
  ]);

  let tenantId;
  if (cargo === 'super_admin') {
    tenantId = 'MASTER_SYSTEM';
  } else if (chamador.ehMaster) {
    tenantId = String(dados.tenantId || perfil.tenantId || (passaporte && passaporte.tenantId) || '');
    if (tenantId === 'MASTER_SYSTEM') tenantId = '';
  } else {
    if (!chamador.tenantId) throw erro(403, 'sem_tenant', 'Chamador sem tenant válido.');
    const passaporteTenant = passaporte && passaporte.tenantId;
    // Perfil sem tenant NÃO é "livre para adoção": um admin não pode mirar
    // uma conta Auth qualquer e incorporá-la à sua empresa.
    if (!perfil.tenantId && !passaporteTenant) {
      throw erro(403, 'sem_tenant', 'Este usuário ainda não pertence a uma empresa.');
    }
    if ((perfil.tenantId && perfil.tenantId !== chamador.tenantId) ||
        (passaporteTenant && passaporteTenant !== chamador.tenantId)) {
      throw erro(403, 'tenant_invalido', 'Este usuário pertence a outra empresa.');
    }
    if (dados.tenantId && dados.tenantId !== chamador.tenantId) {
      throw erro(403, 'tenant_invalido', 'Não é possível mover usuário entre empresas.');
    }
    tenantId = chamador.tenantId;
  }

  // F5 (extensão): o dono não pode ter o cargo alterado por NINGUÉM via
  // este endpoint — nem pelo master. Rebaixar o dono sem trocar o
  // emailAdmin deixava o poder de admin dele intacto via rules. Para
  // trocar o dono, use transferir_titularidade; depois o antigo dono
  // vira um admin comum e pode ser rebaixado normalmente. O dono altera
  // os próprios dados pessoais pelo update próprio do perfil.
  if (await ehEmailAdminDoTenant(db, tenantId, alvo.email)) {
    throw erro(403, 'use_transferencia', chamador.ehMaster
      ? 'O dono da empresa não pode ter o cargo alterado por aqui. Use a transferência de titularidade para trocar o dono e depois altere o cargo do antigo dono, se necessário.'
      : 'O dono da empresa não pode ter o cargo alterado por aqui. Peça ao Super Admin para transferir a titularidade.');
  }

  const status = cargo === 'desativado' || cargo === 'bloqueado' ? 'bloqueado' : 'ativo';
  // Carimbo sempre do servidor: o cliente não pode forjar cargoAtualizadoEm.
  const agora = Date.now();
  const perfilUpdates = {
    role: cargo,
    tenantId: tenantId || null,
    status,
    cargoAtualizadoEm: agora,
    cargoAtualizadoPor: chamador.email
  };
  const nome = String(dados.nome || '').trim();
  if (nome) perfilUpdates.name = nome;

  // Calcula ANTES de gravar: alguns adaptadores de DB devolvem a mesma referência
  // do estado no snapshot, e o update abaixo sobrescreveria o "antes".
  // Ajustar só nome/obra não altera role/tenant/status, então não revoga token.
  const perfilAnterior = perfil || {};
  const alterouAcesso =
    normalizarRole(perfilAnterior.role || 'admin') !== cargo ||
    (perfilAnterior.tenantId || null) !== (tenantId || null) ||
    (perfilAnterior.status || 'ativo') !== status;

  // Permissões granulares e escopo de obras são opcionais e só valem para RH.
  // O admin define no modal; o servidor normaliza para não aceitar chaves
  // arbitrárias nem promover o usuário a admin disfarçado.
  const modulos = normalizarModulosRh(dados.modulosPermitidos, cargo);
  if (modulos) perfilUpdates.modulosPermitidos = modulos;
  else if (cargo !== 'rh') perfilUpdates.modulosPermitidos = null;

  const obras = Array.isArray(dados.obrasPermitidas)
    ? dados.obrasPermitidas.map(o => String(o || '').trim()).filter(Boolean).slice(0, 500)
    : null;
  // Escopo de obras vale para todo role editável (engenheiro, encarregado,
  // comprador e RH): o modal já coletava para qualquer não-admin, mas só o
  // RH persistia no perfil — os demais perdiam o escopo no servidor/bot.
  const temEscopo = ROLES_EDITAVEIS.includes(cargo);
  if (temEscopo) {
    perfilUpdates.acessoObras = dados.acessoObras === 'especificas' ? 'especificas' : 'todas';
    perfilUpdates.obrasPermitidas = perfilUpdates.acessoObras === 'especificas' && obras && obras.length
      ? obras : null;
  } else {
    perfilUpdates.acessoObras = null;
    perfilUpdates.obrasPermitidas = null;
  }

  await db.ref(`profiles/${alvo.uid}`).update(perfilUpdates);

  // Passaporte global e convite são espelhos do perfil; nunca a origem da autoridade.
  const espelho = {
    role: cargo,
    tenantId: tenantId || null,
    modulosPermitidos: modulos || null,
    acessoObras: temEscopo ? (perfilUpdates.acessoObras || 'todas') : null,
    obrasPermitidas: temEscopo ? (perfilUpdates.obrasPermitidas || null) : null
  };
  if (passaporte) {
    await db.ref(`users/${chaveEmail(alvo.email)}`).update(espelho);
  }
  const inviteSnap = await db.ref(`invites/${chaveEmail(alvo.email)}`).once('value');
  if (inviteSnap && inviteSnap.val()) {
    await db.ref(`invites/${chaveEmail(alvo.email)}`).update(espelho);
  }

  // Allowlist gravada somente pelo Admin SDK. Ao remover o cargo, a entrada
  // desaparece junto — o syncCustomClaims derruba as claims na hora.
  await db.ref(`super_admins/${alvo.uid}`).set(
    cargo === 'super_admin'
      ? { uid: alvo.uid, email: alvo.email, role: 'super_admin', concedidoPor: chamador.email, concedidoEm: agora }
      : null
  );

  // Só revoga tokens quando o acesso realmente mudou; revogar por uma mudança
  // de nome/obra derrubava a sessão do usuário sem motivo.
  if (alterouAcesso) {
    // Revoga tokens antigos: as novas claims só entram no próximo ID token.
    try {
      await auth.revokeRefreshTokens(alvo.uid);
    } catch (e) {
      console.warn('[Cargos] Falha ao revogar tokens:', e.message || e);
    }
  }

  return {
    uid: alvo.uid, email: alvo.email, role: cargo, tenantId: tenantId || null, status,
    modulosPermitidos: modulos,
    acessoObras: temEscopo ? (perfilUpdates.acessoObras || 'todas') : null,
    obrasPermitidas: temEscopo ? (perfilUpdates.obrasPermitidas || null) : null
  };
}

/** CMD: desvincula o usuário do tenant sem apagar a conta do Firebase Auth. */
async function acaoRemoverUsuario({ db, auth }, dados, chamador) {
  const alvo = await resolverAlvo(db, auth, dados);
  if (alvo.uid === chamador.uid || alvo.email === chamador.email) {
    throw erro(400, 'auto_alteracao', 'Você não pode remover seu próprio acesso.');
  }

  const perfil = await lerPerfil(db, alvo.uid);
  const tenantId = String(dados.tenantId || perfil.tenantId || '');

  if (!chamador.ehMaster) {
    if (!chamador.tenantId || (tenantId && tenantId !== chamador.tenantId)) {
      throw erro(403, 'tenant_invalido', 'Este usuário pertence a outra empresa.');
    }
  }

  // F5 (extensão): nem o master remove o dono por aqui. A remoção
  // desabilitaria o Auth, mas o emailAdmin continuaria no tenant — e
  // um novo dono precisaria ser definido de qualquer forma. Para tirar
  // o dono, transfira a titularidade primeiro e remova-o depois.
  if (await ehEmailAdminDoTenant(db, tenantId, alvo.email)) {
    throw erro(403, 'use_transferencia', chamador.ehMaster
      ? 'O dono da empresa não pode ser removido por aqui. Transfira a titularidade para outro administrador e depois remova o antigo dono, se necessário.'
      : 'O dono da empresa não pode ser removido por aqui. Peça ao Super Admin para transferir a titularidade.');
  }

  // Carimbo sempre do servidor: o cliente não pode forjar cargoAtualizadoEm.
  const agora = Date.now();
  await db.ref(`profiles/${alvo.uid}`).update({
    role: 'desativado',
    tenantId: null,
    status: 'bloqueado',
    cargoAtualizadoEm: agora,
    cargoAtualizadoPor: chamador.email
  });

  if (await lerPassaporte(db, alvo.email)) {
    await db.ref(`users/${chaveEmail(alvo.email)}`).update({ role: 'desativado', tenantId: null });
  }
  await db.ref(`invites/${chaveEmail(alvo.email)}`).set(null);
  await db.ref(`super_admins/${alvo.uid}`).set(null);

  if (tenantId && tenantId !== 'MASTER_SYSTEM') {
    try {
      const snap = await db.ref(`tenants/${tenantId}/usuarios`).once('value');
      const usuarios = (snap && snap.val()) || null;
      if (Array.isArray(usuarios)) {
        const filtrados = usuarios.filter((u) => {
          const emailUsuario = emailNormalizado(u && (u.email || u.username));
          return emailUsuario !== alvo.email && u.uid !== alvo.uid;
        });
        if (filtrados.length !== usuarios.length) {
          await db.ref(`tenants/${tenantId}/usuarios`).set(filtrados);
        }
      }
    } catch (e) {
      console.warn('[Cargos] Falha ao limpar lista do tenant:', e.message || e);
    }
  }

  try {
    await auth.revokeRefreshTokens(alvo.uid);
    await auth.updateUser(alvo.uid, { disabled: true });
  } catch (e) {
    console.warn('[Cargos] Falha ao bloquear credencial:', e.message || e);
  }

  return { uid: alvo.uid, email: alvo.email, removido: true, tenantId };
}

/**
 * CMD: transfere a titularidade do tenant para outro administrador.
 * Só o master (Super Admin). O novo dono precisa JÁ ser membro do
 * tenant com cargo 'admin' — não há promoção implícita: quem não é
 * admin deve ser promovido primeiro pelo fluxo normal de cargos.
 *
 * Efeito: troca apenas tenants/<tid>/emailAdmin (uma escrita atômica).
 * O antigo dono mantém o cargo que tinha no perfil (se era 'admin',
 * continua um admin comum); depois da transferência ele pode ser
 * rebaixado/removido normalmente, porque o emailAdmin já não é ele.
 * Tokens do antigo dono só são revogados se o cargo dele no perfil NÃO
 * é 'admin' — nesse caso o acesso dele vinha só do emailAdmin e a
 * transferência o retira (estado legado inconsistente da F5).
 */
async function acaoTransferirTitularidade({ db, auth }, dados, chamador) {
  if (!chamador.ehMaster) {
    throw erro(403, 'sem_permissao', 'Somente o Super Admin pode transferir a titularidade de uma empresa.');
  }

  const tenantId = String(dados.tenantId || '').trim();
  if (!tenantId || tenantId === 'MASTER_SYSTEM') {
    throw erro(400, 'tenant_obrigatorio', 'Informe a empresa (tenantId) da transferência.');
  }

  const novo = await resolverAlvo(db, auth, dados);

  const tenantSnap = await db.ref(`tenants/${tenantId}`).once('value');
  const tenant = (tenantSnap && tenantSnap.val()) || null;
  if (!tenant) throw erro(404, 'tenant_nao_encontrado', 'Empresa não encontrada.');

  const emailAtual = emailNormalizado(tenant.emailAdmin);
  if (emailAtual && emailAtual === novo.email) {
    throw erro(400, 'mesmo_dono', 'O novo dono já é o dono atual da empresa.');
  }

  const [perfilNovo, passaporteNovo] = await Promise.all([
    lerPerfil(db, novo.uid),
    lerPassaporte(db, novo.email)
  ]);
  const membro = (perfilNovo.tenantId || (passaporteNovo && passaporteNovo.tenantId) || null) === tenantId;
  if (!membro) {
    throw erro(403, 'novo_dono_nao_membro', 'O novo dono precisa ser um usuário da empresa.');
  }
  const cargoNovo = perfilNovo.role || (passaporteNovo && passaporteNovo.role) || '';
  if (cargoNovo !== 'admin') {
    throw erro(403, 'novo_dono_nao_admin', 'O novo dono precisa ter cargo de administrador. Promova-o primeiro pelo fluxo normal de cargos.');
  }

  await db.ref(`tenants/${tenantId}`).update({ emailAdmin: novo.email });

  // O antigo dono perde o poder que vinha do emailAdmin. Se o perfil
  // dele já é 'admin', nada muda no acesso (sem revogação à toa); se
  // não é, o acesso dele acaba aqui e os tokens são revogados.
  if (emailAtual) {
    try {
      const antigo = await resolverAlvo(db, auth, { email: emailAtual });
      const perfilAntigo = await lerPerfil(db, antigo.uid);
      if ((perfilAntigo.role || '') !== 'admin') {
        try {
          await auth.revokeRefreshTokens(antigo.uid);
        } catch (e) {
          console.warn('[Cargos] Falha ao revogar tokens do antigo dono:', e.message || e);
        }
      }
    } catch (e) {
      // Sem conta/perfil para o antigo dono: nada a revogar.
      if (!e || e.code !== 'alvo_nao_encontrado') throw e;
    }
  }

  return { uid: novo.uid, email: novo.email, tenantId, emailAdmin: novo.email, anterior: emailAtual || null };
}

/** Tenant alvo da matriz: admin só o próprio; master informa o tenant. */
async function resolverTenantPermissoes(db, dados, chamador) {
  let tenantId;
  if (chamador.ehMaster) {
    tenantId = String(dados.tenantId || chamador.tenantId || '').trim();
    if (!tenantId || tenantId === 'MASTER_SYSTEM') {
      throw erro(400, 'tenant_obrigatorio', 'Informe a empresa (tenantId) das permissões.');
    }
  } else {
    if (!chamador.tenantId) throw erro(403, 'sem_tenant', 'Chamador sem tenant válido.');
    if (dados.tenantId && dados.tenantId !== chamador.tenantId) {
      throw erro(403, 'tenant_invalido', 'Você só altera as permissões da sua empresa.');
    }
    tenantId = chamador.tenantId;
  }
  const snap = await db.ref(`tenants/${tenantId}`).once('value');
  const tenant = (snap && snap.val()) || null;
  if (!tenant) throw erro(404, 'tenant_nao_encontrado', 'Empresa não encontrada.');
  if (!chamador.ehMaster
      && (tenant.billingState === 'somente_leitura' || tenant.billingState === 'bloqueado')) {
    throw erro(403, 'plano_bloqueado', 'A empresa está com o plano bloqueado para alterações.');
  }
  return { tenantId, tenant };
}

function diffTexto(diff) {
  return diff.map(d => `${d.modulo}:${d.de ? 1 : 0}>${d.para ? 1 : 0}`).join(',');
}

/**
 * CMD: define módulos de um role editável na matriz da empresa.
 * Grava só os desvios do padrão em config/permissoesRoles/<role> e o
 * carimbo em config/permissoesRolesMeta/<role> (quem/quando/diff); a
 * auditoria obrigatória do handler registra o mesmo diff. Admin e
 * super_admin nunca são editáveis (lockout impossível pela matriz).
 */
async function acaoPermissoesDefinir({ db }, dados, chamador) {
  const { role, modulos } = validarEntradaPermissoes(dados.role, dados.modulos);
  const { tenantId, tenant } = await resolverTenantPermissoes(db, dados, chamador);
  const configAtual = (tenant.config && tenant.config.permissoesRoles) || null;
  const { gravado, efetivo, diff } = aplicarEntradaPermissoes(configAtual, role, modulos);
  const agora = Date.now();
  const meta = { por: chamador.email, em: agora, diff: diffTexto(diff) || 'sem_mudanca' };
  await db.ref().update({
    [`tenants/${tenantId}/config/permissoesRoles/${role}`]: gravado,
    [`tenants/${tenantId}/config/permissoesRolesMeta/${role}`]: meta,
    [`tenants/${tenantId}/config/permissoesRolesMeta/geral`]: meta
  });
  return {
    tenantId, role, modulos: efetivo, diff, meta,
    detalhesAuditoria: `${role} @ ${tenantId} ${meta.diff}`
  };
}

/**
 * CMD: reset da matriz — um role (volta ao padrão) ou total (sem role,
 * apaga config/permissoesRoles inteiro). Meta e auditoria registram.
 */
async function acaoPermissoesReset({ db }, dados, chamador) {
  const { tenantId, tenant } = await resolverTenantPermissoes(db, dados, chamador);
  const configAtual = (tenant.config && tenant.config.permissoesRoles) || null;
  const agora = Date.now();
  if (dados.role != null && String(dados.role).trim() !== '') {
    const { role } = validarEntradaPermissoes(dados.role, { obras: true });
    const antes = matrizEfetiva(role, configAtual);
    const depois = matrizEfetiva(role, null);
    const diff = Object.keys(depois)
      .filter(modulo => antes[modulo] !== depois[modulo])
      .map(modulo => ({ modulo, de: antes[modulo], para: depois[modulo] }));
    const meta = { por: chamador.email, em: agora, diff: diffTexto(diff) || 'sem_mudanca' };
    await db.ref().update({
      [`tenants/${tenantId}/config/permissoesRoles/${role}`]: null,
      [`tenants/${tenantId}/config/permissoesRolesMeta/${role}`]: meta,
      [`tenants/${tenantId}/config/permissoesRolesMeta/geral`]: meta
    });
    return {
      tenantId, role, modulos: depois, diff, meta, reset: 'role',
      detalhesAuditoria: `reset ${role} @ ${tenantId} ${meta.diff}`
    };
  }
  const diff = ROLES_EDITAVEIS.flatMap(role => {
    const antes = matrizEfetiva(role, configAtual);
    const depois = matrizEfetiva(role, null);
    return Object.keys(depois)
      .filter(modulo => antes[modulo] !== depois[modulo])
      .map(modulo => ({ role, modulo, de: antes[modulo], para: depois[modulo] }));
  });
  const meta = {
    por: chamador.email, em: agora,
    diff: diff.map(d => `${d.role}.${d.modulo}:${d.de ? 1 : 0}>${d.para ? 1 : 0}`).join(',') || 'sem_mudanca'
  };
  await db.ref().update({
    [`tenants/${tenantId}/config/permissoesRoles`]: null,
    [`tenants/${tenantId}/config/permissoesRolesMeta/geral`]: meta
  });
  return {
    tenantId, diff, meta, reset: 'total',
    detalhesAuditoria: `reset total @ ${tenantId} ${meta.diff}`.slice(0, 300)
  };
}

// Leituras puras: a tela chama a cada render (renderWhatsappAdmin ->
// carregarVinculos), entao auditar sucesso enchia a trilha de linhas
// whatsapp_vinculos repetidas. Falhas continuam auditadas (seguranca).
const ACOES_LEITURA = new Set(['whatsapp_listar', 'whatsapp_vinculos', 'whatsapp_ativacao_status']);

const ACOES = {
  permissoes_definir: acaoPermissoesDefinir,
  permissoes_reset: acaoPermissoesReset,
  definir_cargo: acaoDefinirCargo,
  remover_usuario: acaoRemoverUsuario,
  transferir_titularidade: acaoTransferirTitularidade,
  // Cadastro self-service dos números de WhatsApp (mesma autenticação admin).
  ...acoesWhatsapp
};

async function handleCargoRequest(req, res, options) {
  const inicio = Date.now();
  const contexto = contextoRequisicao(req, inicio, 'admin:cargo');
  let chamador = null;
  let acao = 'desconhecida';
  let alvo = '';
  let reserva = null;
  let efeitoAplicado = false;
  try {
    // Barreiras baratas primeiro: flood não deve virar várias leituras RTDB.
    if (req.method !== 'POST') throw erro(405, 'metodo_nao_permitido', 'Método não permitido.');
    const dados = validarCorpo(req);
    await consumirCota(options.db, `cargo:ip:${hashIp(req)}`, 60, 60 * 1000);

    chamador = await verificarChamador(req, options);
    await consumirCota(options.db, `cargo:uid:${chamador.uid}`, 60, 60 * 1000);

    acao = String(dados.acao || '').slice(0, 64);
    alvo = String(
      dados.email || dados.uid || dados.telefone ||
      (Array.isArray(dados.telefones) ? dados.telefones.join(',') : '') ||
      (acao.startsWith('permissoes_')
        ? `${dados.tenantId || chamador.tenantId || ''}/${dados.role || 'total'}`
        : '')
    ).slice(0, 300);
    if (!Object.prototype.hasOwnProperty.call(ACOES, acao)) {
      throw erro(400, 'acao_invalida', 'Ação não reconhecida.');
    }

    if (ACOES_DESTRUTIVAS.has(acao)) {
      reserva = await reservarOperacao(options.db, contexto.requestId, {
        acao, alvo, atorUid: chamador.uid
      });
      if (!reserva.committed) {
        return responder(res, 200, { ok: true, idempotente: true, requestId: contexto.requestId });
      }
    }

    const resultado = await ACOES[acao](options, dados, chamador);
    efeitoAplicado = true;
    const detalhes = resultado.detalhesAuditoria
      ? String(resultado.detalhesAuditoria).slice(0, 300)
      : acao === 'definir_cargo'
        ? `${resultado.role} @ ${resultado.tenantId || 'sem tenant'}`
        : acao === 'transferir_titularidade'
          ? `${resultado.anterior || 'sem dono'} -> ${resultado.emailAdmin} @ ${resultado.tenantId}`
          : String(resultado.tenantId || '');
    if (!ACOES_LEITURA.has(acao)) {
      await registrarAuditoria(options.db, chamador, acao, alvo, true, detalhes, contexto, true);
    }
    return responder(res, 200, { ok: true, ...resultado, requestId: contexto.requestId });
  } catch (err) {
    const status = Number(err.status) || 500;
    if (status >= 500) console.error('[Cargos] Erro na API:', err);
    if (err.retryAfter && res && typeof res.set === 'function') {
      res.set('Retry-After', String(err.retryAfter));
    }
    // Se o efeito já foi aplicado, manter a reserva é o que impede uma reentrega
    // de reaplicar a ação. O cliente recebe o requestId para repetir com segurança.
    if (reserva && reserva.committed && !efeitoAplicado) {
      await liberarOperacao(options.db, contexto.requestId);
    }

    contexto.duracaoMs = Math.max(0, Date.now() - inicio);
    // Tentativas sem token/papel também são registradas (ator null).
    let auditoriaFalhou = false;
    try {
      await registrarAuditoria(options.db, chamador, acao, alvo, false, err.code || err.message, contexto);
    } catch (e) {
      auditoriaFalhou = true;
      console.error('[Cargos] Falha na auditoria obrigatória:', e && e.message);
    }
    const statusFinal = auditoriaFalhou ? 503 : status;
    return responder(res, statusFinal, {
      ok: false,
      erro: auditoriaFalhou ? 'auditoria_falhou' : (err.code || 'erro_interno'),
      mensagem: statusFinal >= 500 ? 'Erro interno no servidor.' : (err.message || 'Falha na operação.'),
      requestId: contexto.requestId,
      idempotente: efeitoAplicado
    });
  }
}

module.exports = {
  handleCargoRequest,
  verificarChamador,
  ACOES,
  ROLES_TENANT,
  ROLES_MASTER,
  MODULOS_RH,
  MODULOS_RH_PADRAO,
  normalizarModulosRh
};
