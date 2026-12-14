// tests/contato-somente-email.test.js
// Contato/suporte somente por e-mail (decisão do Tony, 12/12/2026):
// nenhum canal de contato leva ao WhatsApp do negócio. O bot de WhatsApp
// como funcionalidade do produto (automação, vínculo, compartilhar
// relatório) continua existindo — só não é canal de contato.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function arquivosPublicos(dir = 'public') {
  const saida = [];
  for (const nome of fs.readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, nome);
    if (fs.statSync(path.join(root, rel)).isDirectory()) {
      saida.push(...arquivosPublicos(rel));
    } else if (/\.(html|js|css)$/.test(nome)) {
      saida.push(rel);
    }
  }
  return saida;
}

describe('contato somente por e-mail', () => {
  it('nenhuma página/script usa o WhatsApp do negócio como contato', () => {
    for (const rel of arquivosPublicos()) {
      const src = read(rel);
      expect(src, rel).not.toContain('openWhatsApp');
      expect(src, rel).not.toMatch(/APP_WHATSAPP(?!_BOT)/);
      expect(src, rel).not.toContain('98526-2006');
      expect(src, rel).not.toContain('api.whatsapp.com');
      expect(src, rel).not.toMatch(/wa\.me\/55/);
    }
  });

  it('os únicos wa.me restantes são do produto: compartilhar relatório e link do bot', () => {
    const permitidos = ['https://wa.me/?text=', "'https://wa.me/' + numero", '(wa.me sem número)'];
    for (const rel of arquivosPublicos()) {
      for (const linha of read(rel).split('\n')) {
        if (!linha.includes('wa.me')) continue;
        expect(
          permitidos.some((trecho) => linha.includes(trecho)),
          `${rel}: ${linha.trim()}`
        ).toBe(true);
      }
    }
    // O link do bot usa a constante do produto, não um canal de contato.
    expect(read('public/js/whatsapp_admin.js')).toContain('window.APP_WHATSAPP_BOT');
    expect(read('public/js/data_core.js')).toContain('window.APP_WHATSAPP_BOT');
  });

  it('o helper central de contato abre e-mail com assunto e corpo', () => {
    const dataCore = read('public/js/data_core.js');
    expect(dataCore).toContain("window.APP_EMAIL_SUPORTE = 'contato@obrareal.com'");
    expect(dataCore).toContain('window.openEmailSuporte = function(assunto, corpo)');
    expect(dataCore).toContain("'mailto:' + window.APP_EMAIL_SUPORTE");
  });

  it('cancelamento, retenção e downgrade falam com o suporte por e-mail', () => {
    const dataCore = read('public/js/data_core.js');
    expect(dataCore).toContain("openEmailSuporte('Gerenciar ou cancelar minha assinatura'");
    expect(dataCore).toContain("openEmailSuporte('Downgrade de plano', msg)");
    expect(dataCore).toContain("openEmailSuporte('Cancelar minha assinatura'");
    expect(dataCore).toContain('o suporte faz a troca com você por e-mail');
    expect(dataCore).toContain('Pedir cancelamento ao suporte');
    expect(dataCore).not.toContain('pelo WhatsApp');
    // Botão final do cancelamento: e-mail do cliente, não dashboard Kiwify.
    expect(dataCore).toContain('https://mail.google.com/mail/u/0/#search/');
    expect(dataCore).toContain('Abrir meu e-mail para cancelar');
    expect(dataCore).not.toContain('dashboard.kiwify.com.br');
  });

  it('checkout sem link cai para e-mail, não para WhatsApp', () => {
    const plans = read('public/js/plans.js');
    expect(plans).toContain('fallbackEmail: true');
    expect(plans).toContain('function abrirEmailSuporte(assunto, mensagem)');
    expect(plans).not.toContain('fallbackWhatsapp');
    // Cadastro não vai ao checkout (trial de 30 dias antes de cobrar);
    // o fallback por e-mail vale para o checkout dentro do app.
    expect(read('public/js/auth_core.js')).not.toContain('buildKiwifyCheckoutUrl');
  });

  it('app, landing e legal publicam contato@obrareal.com como canal', () => {
    const appHtml = read('public/app.html');
    expect(appHtml).toContain('Falar com Suporte (e-mail)');
    expect(appHtml).toContain('class="suporte-float"');
    expect(appHtml).toContain('mailto:contato@obrareal.com');
    expect(appHtml).not.toContain('#25d366');

    const index = read('public/index.html');
    expect(index).toContain('suporte por e-mail');
    expect(index).toContain('Suporte técnico em português por e-mail');
    expect(index).toContain('mailto:contato@obrareal.com');
    expect(index).not.toContain('suporte via WhatsApp');
    expect(index).not.toContain('Suporte técnico em português pelo WhatsApp');

    const legal = read('public/legal.html');
    expect(legal).toContain('Atendimento por e-mail: <a href="mailto:contato@obrareal.com">');
    expect(legal).not.toContain('Atendimento pelo WhatsApp');
  });

  it('a automação de WhatsApp do produto continua descrita e configurável', () => {
    const index = read('public/index.html');
    expect(index).toContain('Automação WhatsApp Business');
    const admin = read('public/pages/admin.html');
    expect(admin).toContain('Automação no WhatsApp');
    expect(admin).toContain('Abrir WhatsApp do bot');
  });
});
