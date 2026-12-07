// Cache-busting por hash de conteúdo: mesma versão para o mesmo arquivo em
// qualquer página, nova versão quando o conteúdo muda, e nenhuma alteração em
// referências que não pediram ?v=.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const cacheBuster = require('../scripts/cache-buster.js');

describe('cache-buster', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-buster-'));
    fs.mkdirSync(path.join(dir, 'js'), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('o hash muda quando o conteúdo do arquivo muda', () => {
    const arquivo = path.join(dir, 'js', 'app.js');

    fs.writeFileSync(arquivo, 'console.log("v1");', 'utf8');
    const v1 = cacheBuster.hashFile(arquivo);
    expect(v1).toMatch(/^[0-9a-f]{8}$/);

    fs.writeFileSync(arquivo, 'console.log("v2");', 'utf8');
    const v2 = cacheBuster.hashFile(arquivo);

    expect(v2).toMatch(/^[0-9a-f]{8}$/);
    expect(v2).not.toBe(v1);
    expect(cacheBuster.hashContent('console.log("v1");')).toBe(v1);
  });

  it('o mesmo arquivo recebe o mesmo hash em páginas diferentes', () => {
    const arquivo = path.join(dir, 'js', 'app.js');
    fs.writeFileSync(arquivo, 'window.APP = true;', 'utf8');
    const esperado = cacheBuster.hashFile(arquivo);

    fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
    const paginaA = '<script src="js/app.js?v=antigo"></script>';
    const paginaB = '<script defer src="js/app.js?v=outra-versao"></script>';

    const resultadoA = cacheBuster.rewriteHtml(
      paginaA,
      path.join(dir, 'app.html'),
      { publicRoot: dir }
    );
    const resultadoB = cacheBuster.rewriteHtml(
      paginaB,
      path.join(dir, 'pages', 'dashboard.html'),
      { publicRoot: dir }
    );

    expect(resultadoA.html).toContain(`js/app.js?v=${esperado}`);
    expect(resultadoB.html).toContain(`js/app.js?v=${esperado}`);
    expect(resultadoA.refs[0].expected).toBe(resultadoB.refs[0].expected);

    const verificado = cacheBuster.verifyReferences([
      { htmlPath: path.join(dir, 'app.html'), html: resultadoA.html },
      { htmlPath: path.join(dir, 'pages', 'dashboard.html'), html: resultadoB.html }
    ], { publicRoot: dir });
    expect(verificado.errors).toEqual([]);
  });

  it('arquivo sem ?v= não é alterado', () => {
    const arquivo = path.join(dir, 'js', 'app.js');
    fs.writeFileSync(arquivo, 'window.APP = true;', 'utf8');

    const html = [
      '<script src="js/app.js"></script>',
      '<link rel="preload" href="js/app.js">'
    ].join('\n');

    const resultado = cacheBuster.rewriteHtml(
      html,
      path.join(dir, 'app.html'),
      { publicRoot: dir }
    );

    expect(resultado.changed).toBe(false);
    expect(resultado.html).toBe(html);
    expect(resultado.refs).toEqual([]);
  });

  it('reescreve ?v= em src e href, preserva outros parâmetros e ignora URLs externas', () => {
    const arquivo = path.join(dir, 'js', 'app.js');
    fs.writeFileSync(arquivo, 'window.APP = true;', 'utf8');
    const esperado = cacheBuster.hashFile(arquivo);

    const html = [
      '<script src="js/app.js?v=1&modo=defer"></script>',
      '<link rel="preload" href="js/app.js?v=2">',
      '<script src="https://cdn.example.com/app.js?v=3"></script>'
    ].join('\n');

    const resultado = cacheBuster.rewriteHtml(
      html,
      path.join(dir, 'app.html'),
      { publicRoot: dir }
    );

    expect(resultado.html).toContain(`src="js/app.js?v=${esperado}&modo=defer"`);
    expect(resultado.html).toContain(`href="js/app.js?v=${esperado}"`);
    expect(resultado.html).toContain('https://cdn.example.com/app.js?v=3');
  });

  it('run() atualiza os HTMLs e é idempotente', () => {
    fs.mkdirSync(path.join(dir, 'modals'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'js', 'app.js'), 'window.APP = true;', 'utf8');
    const pagina = path.join(dir, 'modals', 'modal.html');
    fs.writeFileSync(pagina, '<script src="js/app.js?v=00000000"></script>', 'utf8');

    const primeira = cacheBuster.run({ publicRoot: dir, logger: { log() {} } });
    expect(primeira.filesChanged).toBe(1);
    expect(primeira.refsUpdated).toBe(1);
    expect(fs.readFileSync(pagina, 'utf8'))
      .toContain(`?v=${cacheBuster.hashFile(path.join(dir, 'js', 'app.js'))}`);

    const segunda = cacheBuster.run({ publicRoot: dir, logger: { log() {} } });
    expect(segunda.filesChanged).toBe(0);
    expect(segunda.refsUpdated).toBe(0);
  });
});
