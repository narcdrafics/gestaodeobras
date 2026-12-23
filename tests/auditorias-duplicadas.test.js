// Auditorias do painel master (13/12/2026): leitura nao audita, evento
// pendente reentregue nao duplica registro e resultado legivel no tema claro.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'crypto';
import { handleKiwifyWebhook } from '../functions/kiwify.js';

const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const SECRET = 'kiwify_webhook_secret';

function criarDb() {
  const dados = {};
  const ler = (c) => (Object.prototype.hasOwnProperty.call(dados, c) ? dados[c] : null);
  const gravar = (c, v) => { if (v == null) delete dados[c]; else dados[c] = v; };
  function ref(caminho = '') {
    return {
      once: async () => { const v = ler(caminho); return { exists: () => v != null, val: () => v }; },
      set: async (v) => gravar(caminho, v),
      update: async (v) => {
        if (caminho) { gravar(caminho, { ...(ler(caminho) || {}), ...v }); return; }
        for (const [k, valor] of Object.entries(v)) gravar(k, valor);
      },
      remove: async () => gravar(caminho, null),
      push: (v) => {
        const key = `k${Math.random().toString(36).slice(2)}`;
        if (v !== undefined) gravar(`${caminho}/${key}`, v);
        return { key, set: async (valor) => gravar(`${caminho}/${key}`, valor) };
      },
      transaction: async (fn) => {
        const anterior = ler(caminho);
        const proximo = fn(anterior);
        if (proximo !== undefined) gravar(caminho, proximo);
        return { committed: proximo !== undefined, snapshot: { val: () => (proximo === undefined ? anterior : proximo) } };
      }
    };
  }
  return { ref, dados };
}

function reqKiwify(body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const assinatura = crypto.createHmac('sha1', SECRET).update(raw).digest('hex');
  return { method: 'POST', rawBody: raw, body, query: { signature: assinatura }, headers: {} };
}

function resMock() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(b) { this.body = b; return this; }
  };
}

describe('auditorias sem duplicacao', () => {
  it('reentrega identica de evento pendente (sem tenant) nao grava outro webhook_debug', async () => {
    const db = criarDb();
    const body = {
      order_id: 'ORD_ABANDONADO',
      webhook_event_type: 'order_abandoned',
      order_status: 'abandoned',
      Customer: { email: 'comprador@exemplo.com' },
      Product: { product_name: 'Plano Pro' }
    };
    const res1 = resMock();
    await handleKiwifyWebhook(reqKiwify(body), res1, { secret: SECRET, db });
    expect(res1.statusCode).toBe(202);

    const res2 = resMock();
    await handleKiwifyWebhook(reqKiwify(body), res2, { secret: SECRET, db });
    expect(res2.statusCode).toBe(202);
    expect(res2.body.idempotente).toBe(true);

    const debug = Object.keys(db.dados).filter((k) => k.startsWith('webhook_debug/'));
    expect(debug).toHaveLength(1);
  });

  it('leituras do painel nao auditam sucesso (whatsapp_vinculos/listar e GET kiwify)', () => {
    const cargos = read('functions/cargos.js');
    expect(cargos).toContain("const ACOES_LEITURA = new Set(['whatsapp_listar', 'whatsapp_vinculos', 'whatsapp_ativacao_status'])");
    expect(cargos).toContain('if (!ACOES_LEITURA.has(acao))');
    const superAdmin = read('functions/super_admin.js');
    const trechoGet = superAdmin.slice(superAdmin.indexOf('catalogoLocal') - 400, superAdmin.indexOf('catalogoLocal'));
    expect(trechoGet).not.toContain('registrarAuditoria');
  });

  it('acoes reais continuam auditadas', () => {
    const cargos = read('functions/cargos.js');
    // whatsapp_vincular/salvar e cargos nao estao na lista de leitura.
    expect(cargos).not.toContain("'whatsapp_vincular'");
    expect(read('functions/super_admin.js')).toContain('registrarAuditoria(db, ator, acaoAudit, alvoAudit, true');
  });

  it('webhooks: timestamp real do evento pendente e resultado legivel nos dois temas', () => {
    const core = read('public/js/app_core.js');
    expect(core).toContain('ev.processedAt || ev.claimedAt || ev.updatedAt');
    expect(core).not.toContain('ev.receivedAt || Date.now()');
    expect(core).toContain("let resColor = 'var(--ux-ink)'");
    expect(core).toContain("resColor = 'var(--ux-green)'");
    expect(core).toContain("resColor = 'var(--ux-amber)'");
    expect(core).toContain('aguardando criação de conta (pending_tenant)');
  });
});
