# Resposta a incidente de segurança / vazamento de dados

Procedimento interno do Obra Real. Curto de propósito: na hora do problema,
o que importa é conter, entender o alcance e comunicar — nesta ordem.

Responsável: Tony (encarregado de dados). Canal oficial com titulares e
clientes: contato@obrareal.com (assunto "Dados pessoais").

## 1. Detecção e registro

- Anotar data/hora da descoberta, como foi detectado (alerta, relato de
  cliente, log) e quem está cuidando.
- Preservar evidências: logs das functions, registros de auditoria
  (`functions/auditoria.js`) e capturas relevantes. Não apagar nada antes
  de entender o que aconteceu.

## 2. Contenção

- Fechar a porta de entrada: revogar tokens/chaves comprometidas
  (OpenAI, Meta, Kiwify, Firebase), desativar conta ou regra explorada,
  corrigir a falha. Se a correção exigir deploy, fazer o deploy mínimo e
  registrar o commit.
- Se houver risco ativo para os clientes, considerar pausar o acesso
  afetado (somente leitura/bloqueio) até a contenção estar confirmada.

## 3. Avaliação de alcance e risco

Responder, com base nos registros:

- Quais dados foram acessados, alterados ou expostos? (cadastro, dados de
  trabalhadores, financeiro, áudios, fotos)
- De quantas empresas (tenants) e quantas pessoas?
- O dado era sensível ou capaz de causar dano (CPF, chave Pix, senha,
  áudio)? Houve acesso de terceiro não autorizado ou só falha interna?
- O incidente ainda está acontecendo ou já foi contido?

Se não houve acesso a dado pessoal (ex.: indisponibilidade sem exposição),
registrar a conclusão e encerrar aqui, sem comunicação externa.

## 4. Comunicação

Quando o incidente puder causar risco ou dano relevante aos titulares:

- **ANPD**: comunicar pelo canal oficial da Autoridade Nacional de
  Proteção de Dados, em prazo razoável a partir do conhecimento do fato
  (a regulamentação da ANPD trabalha com até 3 dias úteis da ciência).
  Informar: natureza dos dados afetados, titulares envolvidos, medidas
  de contenção e mitigação adotadas e contato do encarregado.
- **Titulares e clientes**: avisar as empresas afetadas por e-mail
  (contato@obrareal.com) e, quando cabível, pelo WhatsApp de suporte,
  em linguagem clara: o que aconteceu, quais dados, o que já foi feito e
  o que a pessoa pode fazer (ex.: trocar a senha). Dados de trabalhadores
  são comunicados via empresa controladora, que avisa seus funcionários.
- Não minimizar nem especular: comunicar só o que foi confirmado e
  atualizar se o alcance mudar.

## 5. Correção e prevenção

- Corrigir a causa raiz com branch própria e teste de regressão, como no
  fluxo normal de correções.
- Revisar se o mesmo padrão existe em outro lugar (rules, functions,
  frontend) antes de considerar o incidente encerrado.
- Registrar o fechamento: causa, alcance final, comunicações feitas e
  medidas preventivas. Guardar o registro junto à documentação do projeto.

## Contatos e acessos úteis

- Firebase Console (projeto `controle-obras-c889d`): Auth, RTDB, Storage,
  Functions e logs.
- Segredos do servidor: `defineSecret` nas functions (OpenAI, Meta,
  Kiwify) — rotacionar no painel de cada provedor e redeployar.
- Kiwify: painel do produtor para cobrança/assinaturas.
- Meta: app "Obra Real" e número do WhatsApp do bot.
