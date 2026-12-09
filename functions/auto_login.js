// Login automático após o cadastro (código de uso único).
//
// O cadastro acontece em obrareal.com, mas a empresa mora em
// <slug>.obrareal.com — outra origem, e a sessão do Firebase (localStorage)
// não atravessa origens. Por isso o cadastro deslogava antes de redirecionar
// e o usuário tinha que digitar a senha de novo no login do subdomínio.
//
// Fluxo:
//   1. mintAutoLoginCode (autenticado): o cliente, ainda logado no cadastro,
//      pede um código para a própria conta. O código (256 bits) vale 2h e
//      fica em autoLoginCodes/<codigo>; um ponteiro por uid garante que só
//      o código mais recente exista.
//   2. O código viaja na URL de boas-vindas (?code=...) até o subdomínio
//      (e no loginUrl salvo em obra_last_checkout, para o retorno do Kiwify).
//   3. exchangeAutoLoginCode (não autenticado — o código É a credencial):
//      valida, cria o custom token, APAGA o código (uso único) e devolve
//      o token, com o qual o subdomínio faz signInWithCustomToken.
//
// O código nunca é lido pelo cliente no RTDB: as regras negam leitura e
// escrita nesses nós (só o Admin SDK escreve). Erros são genéricos para não
// revelar se um código existe, expirou ou nunca existiu.
const { onRequest } = require('firebase-functions/v2/https');
const { getAuth } = require('firebase-admin/auth');
const { getDatabase } = require('firebase-admin/database');
const crypto = require('crypto');
const { validarCorpo, hashIp, consumirCota } = require('./abuso');

const CODE_TTL_MS = 2 * 60 * 60 * 1000; // 2h: cobre o retorno do checkout Kiwify
const CODE_RE = /^[0-9a-f]{64}$/;

function responder(res, status, payload) {
  return res.status(status).json(payload);
}

function gerarCodigo() {
  return crypto.randomBytes(32).toString('hex');
}

async function apagarCodigo(db, code, uid) {
  // Apaga o nó do código e o ponteiro por uid — mas só o ponteiro que ainda
  // aponta para este código (um mint posterior pode já ter criado outro).
  const updates = {};
  updates[`autoLoginCodes/${code}`] = null;
  if (uid) {
    const atual = await db.ref(`autoLoginCodesByUid/${uid}`).once('value');
    if (atual.val() === code) updates[`autoLoginCodesByUid/${uid}`] = null;
  }
  await db.ref().update(updates);
}

const mintAutoLoginCode = onRequest(
  { cors: false, memory: '256MiB', timeoutSeconds: 60, maxInstances: 3 },
  async (req, res) => {
    if (req.method !== 'POST') {
      return responder(res, 405, { error: 'metodo_nao_permitido' });
    }
    try {
      validarCorpo(req);
      await consumirCota(getDatabase(), `autologin-mint:ip:${hashIp(req)}`, 10, 10 * 60 * 1000);
    } catch (e) {
      if (e.retryAfter && typeof res.set === 'function') res.set('Retry-After', String(e.retryAfter));
      return responder(res, e.status || 429, { error: e.code || 'muitas_tentativas' });
    }

    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) return responder(res, 401, { error: 'nao_autenticado' });

    let chamador;
    try {
      // Tokens revogados por bloqueio deixam de valer na hora.
      chamador = await getAuth().verifyIdToken(match[1], true);
    } catch (e) {
      return responder(res, 401, { error: 'token_invalido' });
    }

    try {
      await consumirCota(getDatabase(), `autologin-mint:uid:${chamador.uid}`, 5, 10 * 60 * 1000);

      const db = getDatabase();
      const [registro, perfilSnap] = await Promise.all([
        getAuth().getUser(chamador.uid).catch(() => null),
        db.ref(`profiles/${chamador.uid}`).once('value')
      ]);
      const perfil = perfilSnap.val() || {};
      if (!registro || registro.disabled || !perfil || perfil.status === 'bloqueado' || !perfil.tenantId) {
        return responder(res, 403, { error: 'sem_permissao' });
      }

      // Só o código mais recente vale: apaga o anterior, se houver.
      const anteriorSnap = await db.ref(`autoLoginCodesByUid/${chamador.uid}`).once('value');
      const anterior = anteriorSnap.val();
      const code = gerarCodigo();
      const agora = Date.now();
      const updates = {};
      if (anterior) updates[`autoLoginCodes/${anterior}`] = null;
      updates[`autoLoginCodes/${code}`] = {
        uid: chamador.uid,
        email: String(chamador.email || perfil.email || '').toLowerCase(),
        tenantId: perfil.tenantId,
        createdAt: agora,
        expiresAt: agora + CODE_TTL_MS
      };
      updates[`autoLoginCodesByUid/${chamador.uid}`] = code;
      await db.ref().update(updates);
      return responder(res, 200, { code });
    } catch (e) {
      if (e.status === 429) return responder(res, 429, { error: e.code || 'muitas_tentativas' });
      console.error('[AutoLogin] Falha ao emitir código:', e);
      return responder(res, 500, { error: 'erro_interno' });
    }
  }
);

const exchangeAutoLoginCode = onRequest(
  { cors: false, memory: '256MiB', timeoutSeconds: 60, maxInstances: 3 },
  async (req, res) => {
    if (req.method !== 'POST') {
      return responder(res, 405, { error: 'metodo_nao_permitido' });
    }
    try {
      validarCorpo(req);
      await consumirCota(getDatabase(), `autologin-exchange:ip:${hashIp(req)}`, 10, 60 * 1000);
    } catch (e) {
      if (e.retryAfter && typeof res.set === 'function') res.set('Retry-After', String(e.retryAfter));
      return responder(res, e.status || 429, { error: e.code || 'muitas_tentativas' });
    }

    const body = (req && req.body) || {};
    const code = String(body.code || '').trim().toLowerCase();
    // Erro genérico: não revela se o código existe, expirou ou nunca existiu.
    if (!CODE_RE.test(code)) return responder(res, 401, { error: 'codigo_invalido' });

    try {
      const db = getDatabase();
      const snap = await db.ref(`autoLoginCodes/${code}`).once('value');
      const registro = snap.val();
      if (!registro || !registro.uid) return responder(res, 401, { error: 'codigo_invalido' });
      if (Number(registro.expiresAt) <= Date.now()) {
        await apagarCodigo(db, code, registro.uid).catch(() => {});
        return responder(res, 401, { error: 'codigo_invalido' });
      }
      const [usuario, perfilSnap] = await Promise.all([
        getAuth().getUser(registro.uid).catch(() => null),
        db.ref(`profiles/${registro.uid}`).once('value')
      ]);
      const perfil = perfilSnap.val() || {};
      if (!usuario || usuario.disabled || perfil.status === 'bloqueado') {
        return responder(res, 401, { error: 'codigo_invalido' });
      }
      // Cria o token ANTES de apagar o código: se a criação falhar, o
      // código continua válido para uma nova tentativa.
      const customToken = await getAuth().createCustomToken(registro.uid);
      // Uso único: apaga depois de emitir o token, antes de responder.
      await apagarCodigo(db, code, registro.uid);
      return responder(res, 200, { customToken, email: registro.email || '' });
    } catch (e) {
      console.error('[AutoLogin] Falha ao trocar código:', e);
      return responder(res, 500, { error: 'erro_interno' });
    }
  }
);

module.exports = { mintAutoLoginCode, exchangeAutoLoginCode };
