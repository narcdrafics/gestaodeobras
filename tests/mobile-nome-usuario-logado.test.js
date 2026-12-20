// Nome de quem esta logado visivel no smartphone (observacao do Tony,
// 20/12/2026): o badge do header existia, mas duas regras mobile o
// escondiam com display:none. Agora o mobile mostra icone + nome truncado
// (papel so no desktop/title), sem overflow e sem "undefined".
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const authJs = read('public/js/auth_core.js');

describe('nome do usuario logado no mobile', () => {
  it('nenhuma regra esconde o badge do usuario', () => {
    expect(css).not.toMatch(/#active-user-badge\s*\{[^}]*display:\s*none/);
    expect(css).not.toMatch(/\.active-user-badge\s*\{[^}]*display:\s*none/);
  });

  it('mobile mostra o badge compacto, com nome truncado e sem papel', () => {
    expect(css).toContain('#active-user-badge {\n    display: inline-flex !important;');
    expect(css).toContain('max-width: 32vw;');
    expect(css).toContain('#active-user-badge .active-user-name {');
    expect(css).toContain('text-overflow: ellipsis;');
    expect(css).toContain('#active-user-badge .active-user-role { display: none; }');
    expect(css).toContain('.app-shell-ux .active-user-badge {\n    display: inline-flex !important;');
  });

  it('badge monta nome e papel em spans proprios, via textContent', () => {
    expect(authJs).toContain("nomeSpan.className = 'active-user-name';");
    expect(authJs).toContain('nomeSpan.textContent = nomeUsuario;');
    expect(authJs).toContain("papelSpan.className = 'active-user-role';");
    expect(authJs).toContain('userNameSpan.append(iconeUsuario, nomeSpan, papelSpan);');
    // nome nunca entra por innerHTML (sem HTML injetado a partir do perfil)
    expect(authJs).not.toContain('${user.name}');
  });

  it('sem nome cadastrado usa fallback sensato, nunca undefined', () => {
    expect(authJs).toContain(
      "const nomeUsuario = String(user.name || user.email || user.username || '').trim() || 'Usuário';"
    );
    expect(authJs).toContain('userNameSpan.title = `${nomeUsuario} (${papelUsuario})`;');
  });
});
