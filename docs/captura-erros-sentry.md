# Captura de erros (Sentry) — como ativar

A captura já está no código, mas **desligada**: sem DSN, nenhum erro é
enviado e nada muda para o usuário. São dois projetos no Sentry (um para o
site, um para as functions), ambos no plano gratuito.

## 1. Criar os projetos no Sentry (Tony, ~5 min)

1. Criar conta em sentry.io (plano Developer, gratuito).
2. Criar projeto **JavaScript** chamado `obrareal-web` → copiar o DSN.
3. Criar projeto **Node.js** chamado `obrareal-functions` → copiar o DSN.
   (Pode ser o mesmo projeto para os dois, mas separado facilita filtrar
   erro de site vs. erro de webhook.)

## 2. Ligar o frontend

Colar o DSN do projeto JavaScript na constante `DSN_PADRAO`, no topo de
`public/js/error-capture.js`, e rodar `node scripts/cache-buster.js`
antes do deploy. Alternativa sem tocar no arquivo: definir
`window.OBRA_SENTRY_DSN` num script antes do `error-capture.js` nos HTMLs.

## 3. Ligar as functions

Definir a variável de ambiente `SENTRY_DSN` com o DSN do projeto Node.js
no ambiente das Cloud Functions — arquivo `functions/.env` (fora do git)
ou parâmetro do deploy. Opcional: `SENTRY_RELEASE` com a versão deployada.
Sem a variável, `functions/error-capture.js` é no-op.

## 4. Alerta por e-mail (painel do Sentry)

Em cada projeto: **Alerts → Create Alert → Issues**, condição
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
