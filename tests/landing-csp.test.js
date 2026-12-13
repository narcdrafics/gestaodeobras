// Regressão dos bloqueios de CSP reportados no console da landing e do login.
// Nenhum CSS/JS de CDN externo e nenhuma imagem do export do UX Pilot.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const paginas = {
  landing: read('public/index.html'),
  login: read('public/login.html')
};
const css = read('public/css/landing.css');

describe('landing e login — recursos compatíveis com a CSP', () => {
  it('usa CSS local em vez de Tailwind CDN e Font Awesome', () => {
    const proibidos = [
      'cdn.tailwindcss.com',
      'tailwind.config',
      'font-awesome',
      'cdnjs.cloudflare.com/ajax/libs/font-awesome',
      'cdnjs.cloudflare.com/ajax/libs/fontawesome'
    ];
    for (const [nome, html] of Object.entries(paginas)) {
      expect(html, nome).toContain('css/landing.css?v=');
      for (const trecho of proibidos) {
        expect(html, `[${nome}] ${trecho}`).not.toContain(trecho);
      }
    }
    expect(css).not.toMatch(/@import|https?:\/\/|cdn\./);
  });

  it('não carrega imagens do UX Pilot nem mantém ícones Font Awesome', () => {
    const proibidos = [
      'storage.googleapis.com/uxpilot-auth',
      'uxpilot-auth.appspot.com',
      'gen_5a925c6735',
      'gen_d940b28d90',
      'gen_d163ecea12',
      'gen_78d6aa6747',
      '<i class="fa-',
      'fa-solid',
      'fa-regular',
      'fa-brands'
    ];
    for (const [nome, html] of Object.entries(paginas)) {
      for (const trecho of proibidos) {
        expect(html, `[${nome}] ${trecho}`).not.toContain(trecho);
      }
    }
    expect(paginas.landing).toContain('evidence-tile');
    expect(paginas.login).toContain('brand-panel-texture');
    // Sem depoimento inventado no login (pacote 1 da auditoria de UX).
    expect(paginas.login).not.toContain('avatar-iniciais');
  });

  it('mantém as fontes e o Firebase permitidos pela CSP', () => {
    for (const html of Object.values(paginas)) {
      expect(html).toContain('fonts.googleapis.com');
      expect(html).toContain('Material+Symbols+Outlined');
    }
    expect(paginas.login).toContain('https://www.gstatic.com/firebasejs/8.10.1/firebase-app.js');
    expect(paginas.login).toContain('https://www.gstatic.com/firebasejs/8.10.1/firebase-auth.js');
  });

  it('login continua alternando o ícone de senha com Material Symbols', () => {
    const html = paginas.login;
    expect(html).toContain('id="toggle-pass-icon" class="material-symbols-outlined');
    expect(html).toContain("icon.textContent = 'visibility_off'");
    expect(html).toContain("icon.textContent = 'visibility'");
    expect(html).toContain('onclick="togglePasswordVisibility()"');
    expect(html).toContain('onsubmit="event.preventDefault(); handleAuthAction();"');
  });

  it('landing preserva os contratos de slug e checkout', () => {
    const html = paginas.landing;
    for (const trecho of [
      'id="slug"', 'id="slug-status"', "js/plans.js",
      "startKiwifyCheckout('start')", "startKiwifyCheckout('pro')",
      "startKiwifyCheckout('ilimitado')", 'R$ 299,90',
      'material-symbols-outlined mr-1">info',
      'material-symbols-outlined mr-1">cancel',
      'material-symbols-outlined mr-1">check_circle'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('CSS local tem regras para as classes usadas', () => {
    for (const trecho of [
      'a { color: inherit; text-decoration: none; }',
      '[class~="hover:underline"]:hover { text-decoration-line: underline; }',
      '.material-symbols-outlined {',
      '.evidence-tile {',
      '.brand-panel-texture {',
      '[class~="bg-[#005C4B]"]',
      '[class~="h-11"]',
      '[class~="w-11"]',
      '[class~="hover:underline"]:hover',
      '[class~="selection:bg-safety-500"]::selection'
    ]) {
      expect(css, trecho).toContain(trecho);
    }
    const abertas = (css.match(/\{/g) || []).length;
    const fechadas = (css.match(/\}/g) || []).length;
    expect(abertas).toBe(fechadas);
  });
  it('CSP permite o pixel de remarketing (ga-audiences) em www.google.com.br', () => {
    const csp = JSON.parse(read('firebase.json')).hosting.headers
      .find((h) => h.source === '**').headers
      .find((h) => h.key === 'Content-Security-Policy').value;
    const diretiva = (nome) => csp.split(';').map((d) => d.trim())
      .find((d) => d.startsWith(nome + ' '));
    expect(diretiva('img-src')).toContain('https://www.google.com.br');
    expect(diretiva('connect-src')).toContain('https://www.google.com.br');
  });

});
