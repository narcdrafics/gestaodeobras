// Regressão 23/12/2026: encarregado aprovou/validou medição sem o admin.
// A matriz de permissões tinha aberto três portas: decidir
// medicao_fechamento com aprovacoes+medicoes ligados, escrita direta sem
// desvio com medicoes ligado e o botão Aprovar sem trava de papel.
// Medição (fechamento e correção) é admin-only em todas as camadas.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import permissoes from '../functions/permissoes.js';
import aprovacoes from '../functions/aprovacoes.js';

const { podeDecidirAprovacao, ROLES_EDITAVEIS, MODULOS } = permissoes;
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const rules = JSON.parse(read('database.rules.json'));
const tenant = rules.rules.tenants.$tenantId;

// Config com TODOS os módulos ligados para todos os roles editáveis:
// nem assim a matriz delega validação de medição.
const TUDO_LIGADO = Object.fromEntries(ROLES_EDITAVEIS.map((role) => [
  role, Object.fromEntries(MODULOS.map((m) => [m.id, true]))
]));
const OVERRIDE_RH_TUDO = {
  funcionarios: true, presenca: true, almocos: true, tarefas: true,
  obras: true, medicao: true, estoque: true, compras: true,
  financeiro: true, orcamento: true, aprovacoes: true
};

describe('decidir medição é admin-only, mesmo com a matriz toda ligada', () => {
  it('nenhum role editável decide medicao_fechamento nem medicao_correcao', () => {
    for (const role of [...ROLES_EDITAVEIS, 'mestre', 'pendente']) {
      for (const tipo of ['medicao_fechamento', 'medicao_correcao']) {
        expect(
          podeDecidirAprovacao(role, { tipo }, { config: TUDO_LIGADO, modulosRh: OVERRIDE_RH_TUDO }),
          `${role}/${tipo}`
        ).toBe(false);
        expect(podeDecidirAprovacao(role, { tipo }, { config: null }), `${role}/${tipo} padrão`).toBe(false);
      }
    }
  });

  it('admin e super_admin continuam decidindo medição', () => {
    for (const role of ['admin', 'super_admin']) {
      expect(podeDecidirAprovacao(role, { tipo: 'medicao_fechamento' }, {})).toBe(true);
      expect(podeDecidirAprovacao(role, { tipo: 'medicao_correcao' }, {})).toBe(true);
    }
  });

  it('trigger não aplica medição decidida por encarregado/engenheiro', () => {
    const base = {
      tipo: 'medicao_fechamento', status: 'aprovado',
      solicitadoPor: 'uid-outro', payload: { item: {} },
      expiraEm: Date.now() + 86400000
    };
    for (const papel of ['encarregado', 'engenheiro', 'comprador', 'rh']) {
      const r = aprovacoes.podeAplicar(
        { ...base, decididoPor: 'uid-x', decididoPorPapel: papel },
        Date.now(), { config: TUDO_LIGADO, modulosDecisor: OVERRIDE_RH_TUDO }
      );
      expect(r.ok, papel).toBe(false);
      expect(r.motivo).toBe('decisor_sem_autoridade');
    }
  });

  it('varredura: outros tipos seguem a matriz, auto-aprovação segue barrada', () => {
    // Delegação intencional da matriz continua: aprovacoes + módulo do tipo.
    expect(podeDecidirAprovacao('encarregado', { tipo: 'financeiro_lancamento' },
      { config: TUDO_LIGADO })).toBe(true);
    // Sem o módulo do tipo, não decide.
    expect(podeDecidirAprovacao('encarregado', { tipo: 'financeiro_lancamento' },
      { config: { encarregado: { aprovacoes: true } } })).toBe(false);
    // Tipo desconhecido nunca decide.
    expect(podeDecidirAprovacao('engenheiro', { tipo: 'inventado' },
      { config: TUDO_LIGADO })).toBe(false);
  });
});

describe('rules — medição fora dos ramos editáveis e campo aprovacao travado', () => {
  it('decisão de aprovações não oferece medicao_fechamento a role editável', () => {
    const write = tenant.aprovacoes.$id['.write'];
    // Solicitar medição é permitido (criação usa newData.child); decidir
    // não: no ramo de decisão (data.child) o tipo nunca aparece com a
    // config de role editável.
    expect(write).toContain("newData.child('tipo').val() === 'medicao_fechamento'");
    expect(write).not.toContain("data.child('tipo').val() === 'medicao_fechamento'");
    expect(write).not.toContain("data.child('tipo').val() === 'medicao_correcao'");
    // Auto-aprovação continua barrada na expressão.
    expect(write).toContain("data.child('solicitadoPor').val() !== auth.uid");
  });

  it('campo aprovacao da medição só muda por admin; criação nasce Pendente', () => {
    const validate = tenant.medicao.$itemId.aprovacao['.validate'];
    expect(validate).toContain("newData.val() === 'Pendente'");
    expect(validate).toContain('newData.val() === data.val()');
    expect(validate).toContain("auth.token.role === 'admin'");
    expect(validate).toContain("auth.token.role === 'super_admin'");
  });
});

describe('cliente — desvio não cai e botão Aprovar é só do admin', () => {
  it('requerAprovacao de medicoes vale para todo não-admin, sem exceção da matriz', () => {
    const ui = read('public/js/aprovacoes_ui.js');
    const trecho = ui.slice(ui.indexOf('function requerAprovacao('), ui.indexOf('window.requerAprovacao'));
    expect(trecho).toContain("if (moduloId === 'medicoes')");
    expect(trecho.indexOf("moduloId === 'medicoes'"))
      .toBeLessThan(trecho.indexOf('gravado === true'));
  });

  it('setMedicaoAprovacao trava por papel e os botões só aparecem para admin', () => {
    const app = read('public/js/app_core.js');
    const fn = app.slice(app.indexOf('async function setMedicaoAprovacao('),
      app.indexOf('window.setMedicaoAprovacao'));
    expect(fn).toContain("papelValidacao !== 'admin'");
    expect(fn).toContain('Só o administrador pode aprovar ou rejeitar medição.');
    const botoes = app.slice(app.indexOf("setMedicaoAprovacao(${m._idx},'Aprovada')") - 400,
      app.indexOf("setMedicaoAprovacao(${m._idx},'Aprovada')"));
    expect(botoes).toContain("medicaoPapelSessao() === 'admin'");
  });

  it('espelho do cliente também trata medicao_fechamento como admin-only', () => {
    const espelho = read('public/js/permissoes_roles.js');
    expect(espelho).toContain("tipo === 'medicao_correcao' || tipo === 'medicao_fechamento'");
  });
});
