// Tela de admin: lista de usuários vazia não é erro de carregamento.
// O cadastro não cria a lista `usuarios` e o admin da conta nunca entra
// nela, então toda conta nova (e a demo) caía no texto "Erro ao carregar
// usuários.". Com a lista vazia, a tabela mostra o usuário da sessão
// (somente leitura) ou um estado vazio honesto.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appCore = read('public/js/app_core.js');

function slice(src, start, end) {
  const i = src.indexOf(start);
  const j = end ? src.indexOf(end, i) : src.length;
  if (i < 0 || j <= i) throw new Error(`trecho não encontrado: ${start}`);
  return src.slice(i, j);
}

function montarRenderAdmin({ usuarios, sessao }) {
  const inner = {};
  const DB = { config: {}, usuarios };
  const sessionStorageMock = {
    getItem: (k) => (k === 'gestaoUser' && sessao ? JSON.stringify(sessao) : null),
  };
  const helper = slice(appCore, 'function htmlUsuariosVazio()', 'function renderAdmin()');
  const renderSrc = slice(appCore, 'function renderAdmin()', '// ==================== FOTOS');
  const factory = new Function(
    'DB', 'document', 'window', 'sessionStorage',
    'safeSetInner', 'safeSetValue', 'safeSetStyle',
    `${helper}\n${renderSrc}\nreturn renderAdmin;`
  );
  const renderAdmin = factory(
    DB,
    { getElementById: () => null, querySelector: () => null },
    {},
    sessionStorageMock,
    (id, html) => { inner[id] = html; },
    () => {},
    () => {}
  );
  renderAdmin();
  return inner['usuarios-tbody'];
}

describe('admin: lista de usuários', () => {
  it('lista com usuários renderiza as linhas com Editar/Excluir', () => {
    const html = montarRenderAdmin({
      usuarios: [{ email: 'ana@obra.com', name: 'Ana', role: 'rh' }],
      sessao: { email: 'dono@obra.com', name: 'Dono', role: 'admin' },
    });
    expect(html).toContain('ana@obra.com');
    expect(html).toContain('Ana');
    expect(html).toContain('RH');
    expect(html).toContain('editUsuario(0)');
    expect(html).toContain('deleteUsuario(0)');
    expect(html).not.toContain('Erro ao carregar usuários');
  });

  it('lista vazia com sessão mostra o usuário da sessão somente leitura', () => {
    const html = montarRenderAdmin({
      usuarios: [],
      sessao: { email: 'demo@obrareal.com', name: 'Demonstração', role: 'admin' },
    });
    expect(html).toContain('demo@obrareal.com');
    expect(html).toContain('Demonstração');
    expect(html).toContain('ADMIN');
    expect(html).toContain('Sessão atual');
    expect(html).not.toContain('Erro ao carregar usuários');
    expect(html).not.toContain('Nenhum usuário cadastrado');
    expect(html).not.toContain('editUsuario');
    expect(html).not.toContain('deleteUsuario');
  });

  it('lista vazia com sessão sem nome não imprime undefined', () => {
    const html = montarRenderAdmin({
      usuarios: [],
      sessao: { email: 'eng@obra.com', role: 'engenheiro' },
    });
    expect(html).toContain('eng@obra.com');
    expect(html).toContain('ENGENHEIRO');
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('Erro ao carregar usuários');
  });

  it('lista vazia sem sessão mostra estado vazio honesto', () => {
    const html = montarRenderAdmin({ usuarios: [], sessao: null });
    expect(html).toContain('Nenhum usuário cadastrado.');
    expect(html).not.toContain('Erro ao carregar usuários');
  });

  it('o texto de erro não existe mais no app', () => {
    expect(appCore).not.toContain('Erro ao carregar usuários');
  });
});
