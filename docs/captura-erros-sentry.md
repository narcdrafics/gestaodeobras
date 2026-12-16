# Captura de erros (Sentry) — como ativar

A captura está **ligada** no projeto Sentry do Tony (organização
`tony-fhb`, projeto `gestaodeobras`, plano gratuito): frontend e functions
usam o mesmo DSN, e a tag `origem` separa erro de site (`frontend`) de
erro de webhook (`kiwify-webhook`, `whatsapp-webhook`).

## Onde o DSN está configurado

- **Frontend:** constante `DSN_PADRAO` no topo de
  `public/js/error-capture.js` (DSN é identificador público, não senha).
  `window.OBRA_SENTRY_DSN` definido antes do script sobrescreve; vazio
  desliga.
- **Functions:** constante `DSN_PADRAO` em `functions/error-capture.js`.
  A variável de ambiente `SENTRY_DSN`, quando definida, sobrescreve o
  padrão — definida vazia, desliga. Opcional: `SENTRY_RELEASE` e
  `SENTRY_ENVIRONMENT` (padrão `production`).

Para trocar de projeto, atualizar as duas constantes (um teste garante que
elas apontam para o mesmo projeto) e rodar `node scripts/cache-buster.js`
antes do deploy.

Em ambiente de teste (`NODE_ENV=test` ou `VITEST` definido, como a suíte
roda) os dois clientes ficam inertes mesmo com DSN — erro simulado de teste
não vira alerta real no painel nem e-mail. Produção não define nenhum dos
dois sinais.

## 4. Alerta por e-mail (painel do Sentry)

No projeto: **Alerts → Create Alert → Issues**, condição
"a new issue is created" (erro novo, não cada repetição), ação
"send a notification to" **contato@obrareal.com**. Isso é configuração do
painel — não há código para isso aqui.

## O que é enviado (e o que não é)

- Enviado: tipo e mensagem do erro (com e-mail/telefone/números longos
  removidos), stack resumida (arquivo e linha), rota sem query string,
  tenant anonimizado (hash), release/build e origem
  (`frontend`, `kiwify-webhook`, `whatsapp-webhook`).
- **Não** enviado: nome, e-mail, telefone, nome de trabalhador, payload
  financeiro ou do webhook. O Sentry consta na lista de provedores da
  política de privacidade (`public/legal.html`).

## Por que sem o SDK oficial

Cliente mínimo próprio (fetch/https nativos, endpoint "store" do Sentry):
zero dependência nova, CSP continua fechada (só `connect-src` libera
`*.ingest.sentry.io`) e controle total sobre o que sai no evento. Se um
dia precisar de breadcrumbs/replay, trocar pelo SDK oficial é uma branch
própria.
