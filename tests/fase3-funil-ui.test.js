import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const landingCss = read('public/css/landing.css');
const onboarding = read('public/js/slug_onboarding.js');
const obrigado = read('public/obrigado.html');
const legal = read('public/legal.html');
const admin = read('public/pages/admin.html');

describe('fase 3 — tema claro e confiança no funil', () => {
  it('define tokens claros reutilizáveis na landing', () => {
    for (const trecho of ['--lp-paper: #F6F5F2', '--lp-safety: #F26B1D', '--lp-display:']) {
      expect(landingCss, trecho).toContain(trecho);
    }
  });

  it('onboarding usa os tokens claros mantendo os fallbacks', () => {
    for (const trecho of ['var(--lp-card,', 'var(--lp-ink,', 'var(--lp-safety,']) {
      expect(onboarding, trecho).toContain(trecho);
    }
  });

  it('obrigado adota o modo claro e a tipografia da landing', () => {
    expect(obrigado).toContain('<body class="light-mode">');
    expect(obrigado).toContain("font-family: 'Inter'");
    expect(obrigado).not.toContain('DM Serif Display');
    expect(obrigado).toContain('#D9560C');
  });

  it('legal usa paleta clara e marca uniforme', () => {
    expect(legal).toContain('--bg:#F6F5F2');
    expect(legal).not.toContain('DM Serif Display');
    expect(legal).not.toContain('ObraReal');
  });

  it('admin usa ícone de imagem no campo de logo', () => {
    expect(admin).toContain('photo_camera</span> Logo da Empresa (Horizontal)');
  });
});
