// URLs limpas: /app, /login, /legal e /admin-login sem o sufixo .html.
// O Firebase Hosting remove .html; o servidor local e os redirects acompanham.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const hosting = JSON.parse(read('firebase.json')).hosting;
const servidor = read('server.js');
const auth = read('public/js/auth_core.js');
const slug = read('public/js/slug.js');
const paginas = [
  'public/index.html',
  'public/login.html',
  'public/admin-login.html',
  'public/legal.html',
  'public/obrigado.html',
  'public/app.html'
];

describe('URLs limpas', () => {
  it('Firebase e servidor local servem HTML sem sufixo', () => {
    expect(hosting.cleanUrls).toBe(true);
    expect(servidor).toContain("extensions: ['html']");
  });

  it('links, canonical e redirects das páginas não usam .html', () => {
    for (const rel of paginas) {
      const html = read(rel);
      expect(html.match(/href="[^"]*\.html/g) || [], `[href] ${rel}`).toEqual([]);
      expect(html.match(/location\.href\s*=\s*['"][^'"]*\.html/g) || [], `[redirect] ${rel}`).toEqual([]);
    }

    expect(read('public/legal.html')).toContain('href="https://obrareal.com/legal"');
    const landing = read('public/index.html');
    expect(landing).toContain('href="login?mode=signup"');
    expect(landing).toContain('href="legal#termos"');
    expect(landing).toContain('href="login"');
    expect(read('public/login.html')).toContain('href="/"');
  });

  it('auth_core redireciona para rotas limpas, mas reconhece bookmarks antigos', () => {
    for (const trecho of [
      // O retorno automático do /login para o /app usa replace() para não
      // empilhar outra entrada no histórico (senão o Voltar pinga login↔app).
      "window.location.replace('app')",
      "window.location.href = 'login';",
      "redirectUrl = 'admin-login';",
      "buildTenantUrl(newTenantSlug, window.location, 'app')",
      "const isApp = /\\/app(?:\\.html)?$/i.test(currPath);",
      "const isIndex = /\\/index(?:\\.html)?$/i.test(currPath) || /\\/$/i.test(currPath);",
      "const isLoginPage = /\\/login(?:\\.html)?$/i.test(currPath);",
      "const isAdminLoginPage = /\\/admin-login(?:\\.html)?$/i.test(currPath);",
      "if (/\\/login(?:\\.html)?$/i.test(cp) || /\\/admin-login(?:\\.html)?$/i.test(cp)) return;"
    ]) {
      expect(auth, trecho).toContain(trecho);
    }

    for (const proibido of [
      "window.location.href = 'app.html'",
      "window.location.href = 'login.html'",
      "redirectUrl = 'admin-login.html'",
      "buildTenantUrl(newTenantSlug, window.location, 'app.html')"
    ]) {
      expect(auth, proibido).not.toContain(proibido);
    }
  });

  it('slug normaliza caminhos .html legados para URLs limpas', () => {
    expect(slug).toContain("path = String(path || 'app').replace(/\\.html$/i, '');");
    expect(slug).toContain("buildTenantUrl(slug, loc, 'login',");
  });
});
