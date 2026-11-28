// Política de slug personalizado no teste grátis: prévia de 30 dias, reverte ao
// tenantId se não houver upgrade para Pro.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as backend from '../functions/plan_features.js';
import { atualizarBillingStatesJob, MS_DIA } from '../functions/billing.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const fakeWindow = {};
vm.runInNewContext(read('public/js/plan_features.js'), { window: fakeWindow });
const front = fakeWindow.OBRA_FEATURES;

const AGORA = Date.parse('2026-06-01T12:00:00.000Z');

function makeFakeDb(tenants, tenantsPublic = {}) {
  const state = {
    tenants: JSON.parse(JSON.stringify(tenants)),
    tenants_public: JSON.parse(JSON.stringify(tenantsPublic))
  };
  const written = [];

  return {
    written,
    ref(caminho = '') {
      return {
        async once() {
          const partes = caminho.split('/').filter(Boolean);
          let valor = state;
          for (const parte of partes) {
            valor = valor && valor[parte];
          }
          return { val: () => (valor == null ? null : valor), exists: () => valor != null };
        },
        async update(updates) {
          written.push(updates);
          for (const [key, value] of Object.entries(updates)) {
            const partes = key.split('/').filter(Boolean);
            let alvo = state;
            for (const parte of partes.slice(0, -1)) alvo = alvo[parte];
            const ultima = partes[partes.length - 1];
            if (value === null) delete alvo[ultima];
            else alvo[ultima] = value;
          }
        }
      };
    }
  };
}

describe('slug personalizado durante o teste grátis', () => {
  it('front e Functions continuam com a mesma matriz', () => {
    expect(JSON.stringify(front.FEATURES)).toBe(JSON.stringify(backend.FEATURES));
    expect(JSON.stringify(front.NIVEIS_PLANO)).toBe(JSON.stringify(backend.NIVEIS_PLANO));
  });

  it('o trial pode personalizar o slug só até trialExpiracao; Pro pode sempre', () => {
    const vigente = { trialExpiracao: AGORA + MS_DIA, agora: AGORA };
    const vencido = { trialExpiracao: AGORA - 1, agora: AGORA };

    expect(backend.hasFeature('subdominio', 'free_trial', vigente)).toBe(true);
    expect(front.hasFeature('subdominio', 'free_trial', vigente)).toBe(true);
    expect(backend.hasFeature('subdominio', 'free_trial', vencido)).toBe(false);
    expect(front.hasFeature('subdominio', 'free_trial', vencido)).toBe(false);
    expect(backend.hasFeature('subdominio', 'pro', vencido)).toBe(true);
    expect(front.hasFeature('subdominio', 'pro', vencido)).toBe(true);
    expect(backend.hasFeature('subdominio', 'start', vigente)).toBe(false);
  });

  it('somente_leitura e bloqueado já revogam o slug do trial', () => {
    const contexto = { trialExpiracao: AGORA + MS_DIA, agora: AGORA };
    expect(backend.hasFeature('subdominio', 'free_trial', {
      ...contexto,
      billingState: 'somente_leitura'
    })).toBe(false);
    expect(backend.hasFeature('subdominio', 'free_trial', {
      ...contexto,
      billingState: 'bloqueado'
    })).toBe(false);
  });

  it('o catálogo de planos continua exibindo subdomínio como prévia do trial', () => {
    expect(backend.featuresDoPlano('free_trial')).toContain('subdominio');
  });

  it('as rules exigem trial vigente para o free_trial alterar o slug', () => {
    const tenant = JSON.parse(read('database.rules.json')).rules.tenants.$tenantId;
    expect(tenant.subdominioSlug['.validate']).toContain(
      "data.parent().child('plano').val() === 'free_trial' && data.parent().child('trialExpiracao').val() > now"
    );
    expect(tenant.config.slug['.validate']).toContain(
      "data.parent().parent().child('plano').val() === 'free_trial' && data.parent().parent().child('trialExpiracao').val() > now"
    );
  });

  it('a UI do navegador informa trialExpiracao ao hasFeature', () => {
    expect(read('public/js/data_core.js')).toContain('trialExpiracao: DB && DB.trialExpiracao');
  });
});

describe('job diário — reversão do slug vencido', () => {
  async function setup() {
    return makeFakeDb({
      trialVencido: {
        plano: 'free_trial',
        trialExpiracao: AGORA - MS_DIA,
        billingState: 'somente_leitura',
        subdominioSlug: 'minha-obra',
        config: { slug: 'minha-obra', nomeEmpresa: 'Minha Obra' }
      },
      trialVigente: {
        plano: 'free_trial',
        trialExpiracao: AGORA + 10 * MS_DIA,
        billingState: 'ativo',
        subdominioSlug: 'outra-obra',
        config: { slug: 'outra-obra' }
      },
      proVencido: {
        plano: 'pro',
        planoVencimento: AGORA - MS_DIA,
        billingState: 'ativo',
        subdominioSlug: 'pro-obra',
        config: { slug: 'pro-obra' }
      }
    }, {
      'minha-obra': { slug: 'minha-obra', tenantId: 'trialVencido', nomeEmpresa: 'Minha Obra', esquemaCores: 'emerald' },
      trialVencido: { slug: 'trialVencido', tenantId: 'trialVencido', nomeEmpresa: 'Obra Real' }
    });
  }

  it('reverte apenas o trial vencido e recria a chave pública original', async () => {
    const db = await setup();
    const resultado = await atualizarBillingStatesJob(db, AGORA);

    expect(resultado.slugsRevertidos).toBe(1);
    expect(db.written).toHaveLength(1);

    const updates = db.written[0];
    expect(updates['tenants/trialVencido/subdominioSlug']).toBe('trialVencido');
    expect(updates['tenants/trialVencido/config/slug']).toBe('trialVencido');
    expect(updates['tenants_public/minha-obra']).toBe(null);
    expect(updates['tenants_public/trialVencido']).toMatchObject({
      slug: 'trialVencido',
      tenantId: 'trialVencido',
      nomeEmpresa: 'Minha Obra'
    });
    expect(updates['tenants/trialVigente/subdominioSlug']).toBeUndefined();
    expect(updates['tenants/proVencido/subdominioSlug']).toBeUndefined();

    const snap = await db.ref('tenants/trialVencido').once('value');
    expect(snap.val().subdominioSlug).toBe('trialVencido');
  });

  it('não reverte novamente na execução seguinte', async () => {
    const db = await setup();
    await atualizarBillingStatesJob(db, AGORA);
    const segunda = await atualizarBillingStatesJob(db, AGORA);

    expect(segunda.slugsRevertidos).toBe(0);
    expect(db.written).toHaveLength(1);
  });
});

describe('avisos de upgrade nos quatro pontos de contato', () => {
  it('onboarding, login, app e painel avisam que slug próprio exige Pro', () => {
    expect(read('public/js/slug_onboarding.js')).toContain('para mantê-lo depois, assine o plano Pro');
    expect(read('public/js/slug.js')).toContain('Endereço personalizado liberado durante os 30 dias de teste grátis');
    expect(read('public/js/app_core.js')).toContain("id = 'slug-trial-banner'");
    expect(read('public/js/data_core.js')).toContain("el('slug-trial-notice')");
    expect(read('public/pages/admin.html')).toContain('id="slug-trial-notice"');
  });

  it('os avisos de trial encerrado explicam o retorno ao endereço original', () => {
    const dataCore = read('public/js/data_core.js');
    expect(dataCore).toContain('Seu endereço personalizado voltou ao original');
  });
});
