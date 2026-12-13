// Exportação/impressão de relatório deve existir apenas na página de relatórios.
// Este arquivo impede que os botões removidos voltem a aparecer em outras telas.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const appCore = read('public/js/app_core.js');
const appHtml = read('public/app.html');
const dashboard = read('public/pages/dashboard.html');
const hoje = read('public/pages/hoje.html');
const medicao = read('public/pages/medicao.html');
const relatorios = read('public/pages/relatorios.html');

const paginas = fs.readdirSync(path.join(root, 'public/pages'))
  .filter((nome) => nome.endsWith('.html') && nome !== 'relatorios.html');

const contar = (texto, trecho) => texto.split(trecho).length - 1;

describe('exportações de relatório centralizadas em relatorios.html', () => {
  it('dashboard não oferece WhatsApp (imagem) nem PDF/imprimir, mas mantém Exportar Banco', () => {
    for (const proibido of [
      'exportarImagemDashboard',
      'window.print()',
      'WhatsApp (Img)',
      'PDF / Imprimir'
    ]) {
      expect(dashboard).not.toContain(proibido);
    }
    expect(dashboard).toContain('exportarBackup()');
    expect(dashboard).toContain('Importar');
  });

  it('Hoje e Medição não têm mais botões de exportação/impressão', () => {
    expect(hoje).not.toContain('exportHoje()');
    expect(hoje).not.toContain('window.print()');
    expect(hoje).not.toContain('data-feature="exportacao"');
    expect(medicao).not.toContain('window.print()');
    expect(medicao).not.toContain('Imprimir');
  });

  it('nenhuma outra página chama ações de relatório', () => {
    for (const nome of paginas) {
      const html = read(`public/pages/${nome}`);
      expect(html, nome).not.toContain('printAuditReport()');
      expect(html, nome).not.toContain('shareRelatorioWhatsApp()');
      expect(html, nome).not.toContain('exportHoje()');
      expect(html, nome).not.toContain('exportarImagemDashboard()');
    }
  });

  it('as funções órfãs foram removidas do app_core', () => {
    for (const proibido of [
      'window.exportHoje',
      'exportarImagemDashboard',
      'shareObraWhatsApp'
    ]) {
      expect(appCore).not.toContain(proibido);
    }
    expect(contar(appCore, 'window.print()')).toBe(1);
  });

  it('a página de relatórios continua gerando o relatório', () => {
    expect(relatorios).toContain('Gerar Relatório de Vistoria');
    expect(appCore).toContain('function generateAuditReport()');
    expect(appCore).toContain('function printAuditReport()');
  });

  it('o relatório gerado oferece Imprimir/PDF e WhatsApp no topo e no rodapé', () => {
    expect(contar(appCore, 'onclick="printAuditReport()"')).toBe(2);
    expect(contar(appCore, 'onclick="shareRelatorioWhatsApp()"')).toBe(2);
    expect(appCore).toContain('function shareRelatorioWhatsApp()');
    expect(appCore).toContain('window.shareRelatorioWhatsApp = shareRelatorioWhatsApp');
    expect(appCore).toContain('window.__relatorioAtual = report');
    expect(appCore).toContain('https://wa.me/?text=');
  });

  it('o suporte do app é somente por e-mail, sem WhatsApp de contato', () => {
    expect(appHtml).toContain('Falar com Suporte (e-mail)');
    expect(appHtml).not.toContain('Falar com Suporte (WhatsApp)');
    expect(appHtml).toContain('mailto:contato@obrareal.com');
    const dataCore = read('public/js/data_core.js');
    expect(dataCore).toContain('window.openEmailSuporte = function');
    expect(dataCore).not.toContain('window.openWhatsApp');
  });
});
