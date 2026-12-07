// scripts/cache-buster.js
// Atualiza o cache-busting (?v=<hash8>) dos arquivos .js referenciados nos
// HTMLs de public/. O hash é os 8 primeiros caracteres hex do SHA-256 do
// conteúdo do arquivo, então a versão muda automaticamente quando o JS muda.
//
// Uso: node scripts/cache-buster.js
// Apenas referências que já têm ?v= são reescritas; arquivos sem ?v= ficam
// intactos. Não altera mais nada no HTML.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PUBLIC_ROOT = path.resolve(__dirname, '..', 'public');

// Captura src="...js?v=..." e href="...js?v=..." (aspas simples ou duplas).
// O grupo `sufixo` preserva outros parâmetros depois da versão, se existirem.
const REF_PATTERN = /(\b(?:src|href)\s*=\s*)(["'])([^"']+?\.js)\?v=([^"'&#\s]+)([^"']*)\2/gi;

function createRefRegex() {
  return new RegExp(REF_PATTERN.source, REF_PATTERN.flags);
}

/** SHA-256 do conteúdo, reduzido aos 8 primeiros caracteres hex. */
function hashContent(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
}

/** SHA-256 (8 hex) do conteúdo atual de um arquivo. */
function hashFile(filePath) {
  return hashContent(fs.readFileSync(filePath));
}

function isLocalAsset(url) {
  return Boolean(url) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url);
}

/**
 * Resolve o caminho do asset referenciado no HTML. Referências relativas são
 * procuradas a partir da pasta do HTML e, como fallback, a partir da raiz de
 * public/ (para páginas em subpastas que usam "js/...").
 */
function resolveAssetPath(assetUrl, htmlPath, publicRoot) {
  const clean = assetUrl.split('?')[0].split('#')[0];
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch (_) {
    // URL malformada: mantém o texto original e deixa a leitura falhar.
  }

  const candidates = [];
  if (decoded.startsWith('/')) {
    candidates.push(path.resolve(publicRoot, `.${decoded}`));
  } else {
    candidates.push(path.resolve(path.dirname(htmlPath), decoded));
    candidates.push(path.resolve(publicRoot, decoded));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

/** Lista as referências .js?v=... de um HTML, com a versão atual. */
function extractVersionedRefs(html) {
  const regex = createRefRegex();
  const refs = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    const [, prefix, , url, version, suffix, raw] = match;
    refs.push({
      attribute: prefix.trim().replace(/=$/, ''),
      url,
      version,
      suffix: suffix || '',
      raw
    });
  }
  return refs;
}

/**
 * Reescreve as versões de um HTML. Lança erro se uma referência local não
 * puder ser lida (asset ausente), para não publicar cache-busting inválido.
 */
function rewriteHtml(html, htmlPath, options = {}) {
  const publicRoot = options.publicRoot || DEFAULT_PUBLIC_ROOT;
  const hashCache = options.hashCache || new Map();
  const refs = [];
  const errors = [];

  const output = html.replace(createRefRegex(), (full, prefix, quote, url, version, suffix) => {
    if (!isLocalAsset(url)) return full;

    let file;
    try {
      file = resolveAssetPath(url, htmlPath, publicRoot);
      let expected = hashCache.get(file);
      if (!expected) {
        expected = hashFile(file);
        hashCache.set(file, expected);
      }
      refs.push({
        attribute: prefix.trim().replace(/=$/, ''),
        url,
        version,
        expected,
        file,
        raw: full
      });
      return `${prefix}${quote}${url}?v=${expected}${suffix || ''}${quote}`;
    } catch (error) {
      errors.push({ url, file, message: error.message });
      return full;
    }
  });

  if (errors.length) {
    const error = new Error(
      `Não foi possível calcular o hash de ${errors.length} referência(s) em ${htmlPath}`
    );
    error.errors = errors;
    throw error;
  }

  return { html: output, changed: output !== html, refs };
}

/** Verifica as versões de um HTML sem escrever nada. */
function verifyHtml(html, htmlPath, options = {}) {
  const publicRoot = options.publicRoot || DEFAULT_PUBLIC_ROOT;
  const errors = [];
  const refs = [];
  const byFile = new Map();

  for (const ref of extractVersionedRefs(html)) {
    if (!isLocalAsset(ref.url)) continue;

    let file;
    let expected;
    try {
      file = resolveAssetPath(ref.url, htmlPath, publicRoot);
      expected = hashFile(file);
    } catch (error) {
      errors.push({ type: 'missing', ...ref, file, message: error.message });
      continue;
    }

    refs.push({ ...ref, expected, file });

    if (ref.version !== expected) {
      errors.push({
        type: 'version-mismatch',
        ...ref,
        expected,
        file
      });
    }

    if (byFile.has(file) && byFile.get(file) !== ref.version) {
      errors.push({
        type: 'inconsistent-within-page',
        ...ref,
        previousVersion: byFile.get(file),
        file
      });
    } else if (!byFile.has(file)) {
      byFile.set(file, ref.version);
    }
  }

  return { ok: errors.length === 0, errors, refs };
}

/**
 * Verifica vários HTMLs, incluindo consistência entre páginas: o mesmo arquivo
 * precisa ter a mesma versão em todos os lugares.
 *
 * `entries` aceita caminhos ou objetos { htmlPath, html }.
 */
function verifyReferences(entries, options = {}) {
  const publicRoot = options.publicRoot || DEFAULT_PUBLIC_ROOT;
  const list = entries.map((entry) => (
    typeof entry === 'string' ? { htmlPath: entry } : entry
  ));

  const errors = [];
  const results = [];
  const byFile = new Map();

  for (const entry of list) {
    const html = entry.html != null
      ? entry.html
      : fs.readFileSync(entry.htmlPath, 'utf8');
    const result = verifyHtml(html, entry.htmlPath, { ...options, publicRoot });
    results.push({ ...result, htmlPath: entry.htmlPath });

    for (const error of result.errors) {
      errors.push({ ...error, htmlPath: entry.htmlPath });
    }

    for (const ref of result.refs) {
      const previous = byFile.get(ref.file);
      if (!previous) {
        byFile.set(ref.file, { version: ref.version, htmlPath: entry.htmlPath });
      } else if (previous.version !== ref.version) {
        errors.push({
          type: 'inconsistent-across-pages',
          ...ref,
          previousVersion: previous.version,
          previousHtmlPath: previous.htmlPath,
          htmlPath: entry.htmlPath
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    results,
    refs: results.flatMap((result) => result.refs)
  };
}

/** Encontra recursivamente todos os .html de public/. */
function findHtmlFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findHtmlFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      found.push(fullPath);
    }
  }
  return found.sort();
}

/** Atualiza todos os HTMLs de public/ e devolve o resumo da execução. */
function run(options = {}) {
  const publicRoot = options.publicRoot || DEFAULT_PUBLIC_ROOT;
  const logger = options.logger || console;
  const hashCache = new Map();
  const htmlFiles = findHtmlFiles(publicRoot);
  const changes = [];
  let filesChanged = 0;
  let refsUpdated = 0;

  for (const file of htmlFiles) {
    const before = fs.readFileSync(file, 'utf8');
    const result = rewriteHtml(before, file, { publicRoot, hashCache });
    const updatedRefs = result.refs.filter((ref) => ref.version !== ref.expected);

    if (result.changed) {
      fs.writeFileSync(file, result.html, 'utf8');
      filesChanged += 1;
      refsUpdated += updatedRefs.length;
      changes.push({
        file: path.relative(process.cwd(), file),
        refs: updatedRefs.map((ref) => ({
          url: ref.url,
          from: ref.version,
          to: ref.expected
        }))
      });
    }
  }

  logger.log(
    `cache-buster: ${htmlFiles.length} HTML(s) verificado(s), ` +
    `${filesChanged} arquivo(s) atualizado(s), ${refsUpdated} referência(s) reescrita(s).`
  );
  for (const change of changes) {
    logger.log(`  ${change.file}`);
    for (const ref of change.refs) {
      logger.log(`    ${ref.url}: ${ref.from} -> ${ref.to}`);
    }
  }

  return {
    publicRoot,
    htmlFiles,
    filesChanged,
    refsUpdated,
    changes
  };
}

module.exports = {
  DEFAULT_PUBLIC_ROOT,
  extractVersionedRefs,
  findHtmlFiles,
  hashContent,
  hashFile,
  isLocalAsset,
  resolveAssetPath,
  rewriteHtml,
  run,
  verifyHtml,
  verifyReferences
};

if (require.main === module) {
  try {
    run();
  } catch (error) {
    console.error(`cache-buster: ${error.message}`);
    if (error.errors) {
      for (const detail of error.errors) {
        console.error(`  ${detail.url}: ${detail.message}`);
      }
    }
    process.exitCode = 1;
  }
}
