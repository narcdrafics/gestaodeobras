// Áudio ditado no webhook do WhatsApp — URL do Storage
//
// Problema (log ao vivo 2026-12-10 15:30 -03): a mensagem de voz era baixada
// e enviada ao Storage, mas `bucket.file(...).getDownloadURL()` não existe
// no Firebase Admin SDK (é método do SDK web/cliente). O erro
// `TypeError: bucket.file(...).getDownloadURL is not a function` era lançado
// ANTES da transcrição do Whisper, o áudio nunca era transcrito e o bot
// respondia "Erro no servidor.".
//
// A correção usa o equivalente do Admin SDK: `file.getSignedUrl()` com
// `action: 'read'`. Este teste trava a correção: o método inexistente não
// pode voltar ao fluxo de áudio, e a URL assinada precisa continuar sendo
// gerada com leitura e prazo de expiração.
//
// O caminho de áudio vive dentro de processarMensagem (functions/index.js),
// que não é exportado e depende de Admin SDK + OpenAI + RTDB — por isso a
// trava é por varredura do código-fonte, no mesmo padrão do teste C4
// (tests/security/critico-c4-superadmin-email.test.js).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

describe('WhatsApp — áudio ditado gera URL do Storage via Admin SDK', () => {
  it('não usa getDownloadURL (inexistente no Admin SDK)', () => {
    expect(indexJs).not.toContain('getDownloadURL');
  });

  it('gera URL assinada de leitura para o áudio enviado ao Storage', () => {
    expect(indexJs).toContain("bucket.file(nomeAudio).getSignedUrl({");
    expect(indexJs).toContain("action: 'read'");
    expect(indexJs).toContain('expires: Date.now() + 7 * 24 * 60 * 60 * 1000');
  });
});
