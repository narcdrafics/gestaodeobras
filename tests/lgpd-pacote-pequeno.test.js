// tests/lgpd-pacote-pequeno.test.js
// Pacote pequeno de conformidade LGPD/CDC (12/12/2026):
// aceite registrado no cadastro, política de privacidade verdadeira,
// renovação automática explícita, canal de denúncia e promessas honestas.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const loginHtml = read('public/login.html');
const authCore = read('public/js/auth_core.js');
const legal = read('public/legal.html');
const landing = read('public/index.html');
const adminPage = read('public/pages/admin.html');
const incidente = read('docs/resposta-incidente.md');

describe('cadastro — checkbox de aceite de termos e privacidade', () => {
  it('checkbox existe, não vem pré-marcado e linka termos e privacidade', () => {
    expect(loginHtml).toContain('id="field-aceite"');
    expect(loginHtml).toContain('id="auth-aceite-termos" type="checkbox"');
    expect(loginHtml).not.toMatch(/id="auth-aceite-termos"[^>]*checked/);
    expect(loginHtml).toContain('href="/legal#termos"');
    expect(loginHtml).toContain('href="/legal#privacidade"');
  });

  it('bloco do aceite só aparece no modo cadastro', () => {
    expect(loginHtml).toContain("if (fieldAceite) fieldAceite.style.display = 'none';");
    expect(loginHtml).toContain("if (fieldAceite) fieldAceite.style.display = 'block';");
  });

  it('login não promete criptografia de ponta a ponta', () => {
    expect(loginHtml).not.toContain('criptografia de ponta a ponta');
    expect(loginHtml).toContain('Conexão segura (HTTPS)');
  });
});

describe('cadastro — trava e registro do aceite (comportamento)', () => {
  let createUser;
  let signInPopup;

  function montarAuth() {
    document.body.innerHTML = `
      <div id="login-error" style="display:none"></div>
      <input id="auth-name" value="Maria Silva">
      <input id="auth-email" value="Maria@Empresa.com">
      <input id="auth-pass" value="senha123">
      <input id="auth-aceite-termos" type="checkbox">
    `;
    createUser = vi.fn(() => Promise.resolve({
      user: { uid: 'uid1', email: 'maria@empresa.com', updateProfile: () => new Promise(() => {}) },
    }));
    signInPopup = vi.fn(() => Promise.resolve({
      user: { uid: 'uid1', email: 'maria@empresa.com' },
      additionalUserInfo: { isNewUser: true },
    }));
    window.firebase = {
      apps: [],
      auth: Object.assign(
        () => ({ createUserWithEmailAndPassword: createUser, signInWithPopup: signInPopup }),
        { GoogleAuthProvider: function GoogleAuthProvider() {} },
      ),
      database: Object.assign(() => ({}), { ServerValue: { TIMESTAMP: { '.sv': 'timestamp' } } }),
    };
    window.isSignupProcess = true;
    window.eval(`${authCore}\nwindow.doEmailSignup = doEmailSignup;\nwindow.doGoogleLogin = doGoogleLogin;`);
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '/login?mode=signup');
    montarAuth();
  });

  it('sem marcar o aceite, o cadastro por e-mail não cria a conta e avisa', () => {
    window.doEmailSignup();
    expect(createUser).not.toHaveBeenCalled();
    const erro = document.getElementById('login-error');
    expect(erro.style.display).toBe('block');
    expect(erro.textContent).toContain('Termos de Uso');
    expect(window._aceiteTermosPendente).toBeFalsy();
  });

  it('sem marcar o aceite, o cadastro pelo Google também é bloqueado', () => {
    window.doGoogleLogin();
    expect(signInPopup).not.toHaveBeenCalled();
    expect(document.getElementById('login-error').textContent).toContain('Política de Privacidade');
  });

  it('com o aceite marcado, cria a conta e deixa o aceite pendente com a versão', () => {
    document.getElementById('auth-aceite-termos').checked = true;
    window.doEmailSignup();
    expect(createUser).toHaveBeenCalledWith('Maria@Empresa.com', 'senha123');
    expect(window._aceiteTermosPendente).toEqual({ versao: window.TERMOS_VERSAO });
    expect(window.TERMOS_VERSAO).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('registro do aceite carrega quem, versão e timestamp do servidor', () => {
    document.getElementById('auth-aceite-termos').checked = true;
    window.doEmailSignup();
    const registro = window.montarRegistroAceite('maria@empresa.com', 'uid1');
    expect(registro.versao).toBe(window.TERMOS_VERSAO);
    expect(registro.email).toBe('maria@empresa.com');
    expect(registro.uid).toBe('uid1');
    expect(registro.aceitoEm).toEqual({ '.sv': 'timestamp' });
  });

  it('sem aceite pendente, montarRegistroAceite não inventa registro', () => {
    window._aceiteTermosPendente = null;
    expect(window.montarRegistroAceite('a@b.com', 'uid2')).toBeNull();
  });
});

describe('cadastro — aceite gravado na criação do perfil (fonte)', () => {
  it('os três caminhos de criação de perfil gravam aceiteTermos', () => {
    const ocorrencias = authCore.match(/aceiteTermos: aceite(Cadastro|Convite|Restaurado)/g) || [];
    expect(ocorrencias.length).toBeGreaterThanOrEqual(3);
  });

  it('usuário existente sem aceite não é bloqueado: só completa o registro', () => {
    expect(authCore).toContain('!(snapshot.val() || {}).aceiteTermos');
    expect(authCore).toContain('window._aceiteTermosPendente = null;');
  });
});

describe('legal — política de privacidade verdadeira', () => {
  it('lista os subprocessadores reais com finalidade', () => {
    for (const nome of ['Firebase / Google Cloud', 'Kiwify', 'Meta (WhatsApp Cloud API)',
      'OpenAI', 'Google Tag Manager e Google Analytics', 'Hostinger', 'api.qrserver.com', 'cdnjs']) {
      expect(legal).toContain(nome);
    }
  });

  it('conta do áudio gravado, da transcrição e da interpretação por IA', () => {
    expect(legal).toContain('WhatsApp e áudios');
    expect(legal).toContain('gravado e armazenado');
    expect(legal).toContain('transcrição');
    expect(legal).toContain('sem autorizar o uso dos seus dados para treinar modelos de IA');
  });

  it('separa controlador (empresa cliente) de operador (Obra Real) nos dados de trabalhadores', () => {
    expect(legal).toContain('Dados de trabalhadores e terceiros');
    expect(legal).toContain('controladora');
    expect(legal).toContain('operador');
    expect(legal).toContain('CPF');
  });

  it('cadastro não lista telefone como dado coletado por padrão', () => {
    expect(legal).not.toContain('nome, e-mail, telefone, empresa');
    expect(legal).toContain('Telefone só é coletado se você o informar');
  });

  it('compromete comunicação de incidente à ANPD e aos titulares', () => {
    expect(legal).toContain('incidente de segurança relevante');
    expect(legal).toContain('Autoridade Nacional de Proteção de Dados (ANPD)');
  });

  it('canal do encarregado e canal de denúncia publicados', () => {
    expect(legal).toContain('canal do encarregado de dados');
    expect(legal).toContain('contato@obrareal.com');
    expect(legal).toContain('id="denuncias"');
    expect(legal).toContain('href="#denuncias"');
  });

  it('marcador de preenchimento do CNPJ existe sem placeholder visível novo', () => {
    expect(legal).toContain('PREENCHER (Tony): razão social, CNPJ e endereço');
    expect(legal).not.toContain('[CNPJ');
  });

  it('data de atualização acompanha a versão dos termos do cadastro', () => {
    expect(legal).toContain('Última atualização: 12 de dezembro de 2026.');
    expect(authCore).toContain("const TERMOS_VERSAO = '2026-12-12';");
  });
});

describe('renovação automática explícita', () => {
  it('legal, landing e tela de planos dizem renovação automática mensal', () => {
    expect(legal).toContain('assinatura com renovação automática mensal');
    expect(landing).toContain('assinatura com renovação automática mensal via Kiwify');
    expect(adminPage).toContain('renovação automática mensal');
  });

  it('cancelamento descrito sem prometer um clique dentro do app', () => {
    expect(legal).toContain('Gerenciar assinatura');
    expect(legal).toContain('acesso é mantido até o fim do ciclo já pago');
    expect(landing).toContain('cancele quando quiser, sem multa, com acesso até o fim do ciclo pago');
  });
});

describe('landing — promessas honestas', () => {
  it('mock do dashboard rotulado como ilustração', () => {
    expect(landing).toContain('Tela ilustrativa com dados de exemplo');
  });

  it('trial descrito pelo nível real (Pro), sem "acesso completo"', () => {
    expect(landing).not.toContain('Acesso completo durante o período de avaliação');
    expect(landing).toContain('Recursos do plano Pro liberados durante o teste');
  });

  it('segurança descrita pelo que é verdade, sem "criptografados" genérico', () => {
    expect(landing).not.toContain('seguros e criptografados');
    expect(landing).toContain('dados isolados, acesso por login e conexão HTTPS');
  });
});

describe('documento de resposta a incidente', () => {
  it('cobre contenção, avaliação, ANPD, titulares e prevenção', () => {
    for (const trecho of ['Contenção', 'Avaliação de alcance', 'ANPD', 'Titulares e clientes',
      'Correção e prevenção', 'contato@obrareal.com']) {
      expect(incidente).toContain(trecho);
    }
  });
});
