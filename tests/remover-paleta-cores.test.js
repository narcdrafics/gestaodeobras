// Paleta de cores da empresa aposentada (decisão do Tony, 13/12/2026):
// "definir apenas claro e escuro é suficiente". A cor é a da marca
// (--brand #F26B1D, --accent aponta para ela); o que varia é só o tema
// claro/escuro (padrão da empresa + escolha por usuário na sidebar).
// Valor antigo salvo (esquemaCores: 'emerald' etc.) é ignorado e nunca
// regravado — sem migração de dado.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
import '../public/js/slug.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const slice = (src, inicio, fim) => src.slice(src.indexOf(inicio), src.indexOf(fim));

const admin = read('public/pages/admin.html');
const css = read('public/css/app.css');
const appHtml = read('public/app.html');
const data = read('public/js/data_core.js');
const app = read('public/js/app_core.js');

describe('campo de paleta removido da Identidade Visual', () => {
  it('admin não tem seletor de paleta, mas mantém o resto da identidade', () => {
    expect(admin).not.toContain('Paleta de Cores');
    expect(admin).not.toContain('cfg-esquema');
    expect(admin).not.toContain('Verde Construtora');
    // Mantidos: nome, slug, logo + prévia, marca d'água, tema padrão, salvar.
    for (const trecho of [
      'id="cfg-empresa"', 'id="cfg-slug"', 'id="cfg-logo-file"',
      'id="cfg-logo-preview"', 'id="cfg-marca-app"', 'id="cfg-marca-relatorios"',
      'id="cfg-tema"', '<option value="dark">Escuro (Padrão)</option>',
      '<option value="light">Claro (Corporativo)</option>',
      'onclick="saveConfig()"', 'Salvar Identidade'
    ]) {
      expect(admin, trecho).toContain(trecho);
    }
  });

  it('nenhum código de produto lê ou grava paleta', () => {
    for (const [nome, src] of [['app.html', appHtml], ['data_core', data], ['app_core', app]]) {
      expect(src, nome).not.toContain('cfg-esquema');
      expect(src, nome).not.toContain('setAppTheme');
    }
    expect(appHtml).not.toContain('obra_real_app_theme');
    // Escrita de paleta (config/nó público) não existe mais em lugar nenhum.
    for (const rel of [
      'public/js/data_core.js', 'public/js/app_core.js', 'public/js/slug.js',
      'functions/billing.js', 'scripts/seed-demo.js',
      'scripts/seed-demo-client.js', 'scripts/migrar-tenants-public.js'
    ]) {
      expect(read(rel), rel).not.toMatch(/esquemaCores:\s*['"`]/);
      expect(read(rel), rel).not.toMatch(/\.esquemaCores\s*=[^=]/);
    }
  });
});

describe('--accent é sempre a marca', () => {
  it('CSS sem regras de paleta; --accent/hover derivados de --brand', () => {
    expect(css).toContain('--brand: #F26B1D;');
    expect(css).toContain('--accent: var(--brand);');
    expect(css).toContain('--accent-hover: var(--brand-dark);');
    expect(css).not.toContain('[data-theme=');
    expect(css).not.toContain('[data-schema=');
    expect(css).not.toContain('.theme-btn');
    expect(css).not.toContain('.theme-switcher-app');
    // Claro/escuro continua: casca clara via body.light-mode.
    expect(css).toContain('body.light-mode {');
  });

  it('botão flutuante de suporte usa --accent (marca), sem tingimento verde', () => {
    expect(appHtml).toContain('class="suporte-float"');
    expect(appHtml).toContain('background: var(--accent, #F26B1D)');
  });
});

describe('valor salvo antigo é ignorado', () => {
  function makeLoadTheme() {
    const src = slice(data, 'function loadTheme(', "// Marca d'água: texto = nome da empresa");
    const attrs = new Map([['data-theme', 'emerald']]); // resíduo de versão antiga
    const documentMock = {
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null)
      },
      querySelectorAll: () => [],
      getElementById: () => null
    };
    const aplicarTemaEfetivo = vi.fn();
    const factory = new Function(
      'document', 'DB', '_ouvirTemaSistema', 'aplicarTemaEfetivo',
      'resolverTemaEfetivo', 'temaPreferidoUsuario', 'aplicarMarcaDagua',
      `${src}\nreturn loadTheme;`
    );
    const loadTheme = factory(
      documentMock, { config: {} }, vi.fn(), aplicarTemaEfetivo,
      (pref) => pref, () => null, vi.fn()
    );
    return { loadTheme, attrs, aplicarTemaEfetivo };
  }

  it('loadTheme com esquemaCores salvo não tinge e limpa data-theme', () => {
    const ctx = makeLoadTheme();
    ctx.loadTheme({ nomeEmpresa: 'Verde Construtora', esquemaCores: 'emerald', tema: 'light' });
    expect(ctx.attrs.has('data-theme')).toBe(false);
    // Tema padrão da empresa continua valendo (claro/escuro intacto).
    expect(ctx.aplicarTemaEfetivo).toHaveBeenCalledWith(null, 'light');
  });

  it('ensureSchema descarta esquemaCores (carga/persistência não regravam)', () => {
    const src = slice(data, 'function ensureSchema(', '// Limites efetivos do plano');
    const factory = new Function('staticDB', 'window', `${src}\nreturn ensureSchema;`);
    const ensureSchema = factory({ config: { nomeEmpresa: 'ObraReal' } }, {});
    const db = ensureSchema({ config: { nomeEmpresa: 'Alfa', esquemaCores: 'indigo', tema: 'dark' } });
    expect(db.config).toEqual({ nomeEmpresa: 'Alfa', tema: 'dark' });
    expect(ensureSchema({}).config).not.toHaveProperty('esquemaCores');
    expect(data).not.toContain("esquemaCores: 'emerald'");
  });
});

describe('identidade salva sem paleta', () => {
  it('saveConfig grava nome/tema/slug/logo/marca e apaga paleta antiga', () => {
    const src = slice(app, 'function saveConfig()', '// ---- Acesso por obra (modal de usuário)');
    const DB = { config: { nomeEmpresa: 'Antiga', esquemaCores: 'emerald' } };
    const els = {
      'cfg-empresa': { value: 'Nova Empresa' },
      'cfg-tema': { value: 'light' },
      'cfg-slug': { value: ' Minha Obra ' },
      'cfg-logo-url': { value: 'https://exemplo/logo.png' },
      'cfg-marca-app': { checked: true },
      'cfg-marca-relatorios': { checked: true }
      // sem cfg-esquema: o campo não existe mais
    };
    const persistDB = vi.fn();
    const factory = new Function('DB', 'document', 'window', 'loadTheme', 'persistDB', 'toast',
      `${src}\nreturn saveConfig;`);
    const saveConfig = factory(
      DB,
      { getElementById: (id) => els[id] || null },
      { requireFeature: () => true },
      vi.fn(), persistDB, vi.fn()
    );
    saveConfig();
    expect(DB.config).not.toHaveProperty('esquemaCores');
    expect(DB.config.nomeEmpresa).toBe('Nova Empresa');
    expect(DB.config.tema).toBe('light');
    expect(DB.config.slug).toBe('minha obra');
    expect(DB.config.logoUrl).toBe('https://exemplo/logo.png');
    expect(DB.config.marcaDaguaApp).toBe(true);
    expect(DB.config.marcaDaguaRelatorios).toBe(true);
    expect(persistDB).toHaveBeenCalledOnce();
  });

  it('cadastro de empresa não semeia paleta (config nem nó público)', () => {
    const { updates } = window.ObraSlug.buildAccountUpdates({
      slug: 'silva', nomeEmpresa: 'Silva Engenharia', email: 'a@b.com',
      uid: 'u1', nome: 'Ana', now: 1_700_000_000_000
    });
    expect(updates['tenants/silva'].config).not.toHaveProperty('esquemaCores');
    expect(updates['tenants_public/silva']).not.toHaveProperty('esquemaCores');
    expect(updates['tenants_public/silva']).toMatchObject({ slug: 'silva', tenantId: 'silva' });
  });
});
