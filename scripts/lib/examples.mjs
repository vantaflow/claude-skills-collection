/**
 * Contrôle des exemples de code des guides : un exemple qui ne s'analyse pas est
 * recopié tel quel par Claude chez l'utilisateur.
 *
 * Seulement la syntaxe, et seulement les langages dont l'analyseur est déjà là :
 * bash (`bash -n`, rien n'est exécuté), python (`ast.parse`) et json.
 */
import { spawnSync } from 'node:child_process';

/** Blocs ``` d'un fichier Markdown : langage, numéro de la première ligne de code, code sans l'indentation de la liste. */
export function codeBlocks(raw) {
  const blocks = [];
  let open = null;
  raw.split(/\r?\n/).forEach((text, i) => {
    const mark = text.match(/^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/);
    if (!open) {
      if (mark) open = { lang: mark[3].toLowerCase(), line: i + 2, indent: mark[1].length, mark: mark[2], code: [] };
      return;
    }
    const closes = mark && !text.trim().replaceAll(open.mark[0], '') && mark[2].length >= open.mark.length;
    if (!closes) {
      open.code.push(text.slice(Math.min(open.indent, text.length - text.trimStart().length)));
      return;
    }
    blocks.push({ lang: open.lang, line: open.line, code: open.code.join('\n') });
    open = null;
  });
  if (open) blocks.push({ lang: open.lang, line: open.line, code: open.code.join('\n'), unclosed: true });
  return blocks;
}

// « <votre-id> » : une valeur à remplacer, pas une redirection (« < entrée > sortie » garde ses espaces).
const fillPlaceholders = (code) => code.replace(/<[\p{L}_](?:[^<>\n]*[^<>\s])?>/gu, 'X');

/** Points de suspension hors des chaînes : « { ... } », « [1, ...] », « "a": ... ». */
function dropEllipses(json) {
  const tokens = json.match(/"(?:\\.|[^"\\\n])*"|\.{3}|…|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  if (!tokens.some((x) => x === '...' || x === '…')) return json;
  const out = [];
  for (const x of tokens) {
    if (x === '...' || x === '…') {
      if (out.at(-1) === ':') out.push('null');
      continue;
    }
    const prev = out.at(-1);
    if (x === ',' && (prev === ',' || prev === '{' || prev === '[')) continue;
    if ((x === '}' || x === ']') && prev === ',') out.pop();
    out.push(x);
  }
  return out.join(' ');
}

function jsonProblem({ code }) {
  try {
    JSON.parse(dropEllipses(code));
  } catch (e) {
    return { offset: 0, message: `JSON invalide : ${e.message.split('\n')[0]}` };
  }
}

function bashProblem({ code }) {
  const glob = code.split('\n').findIndex((l) => /--(?:include|exclude)=(?:"[^"{]*|'[^'{]*)\{/.test(l));
  if (glob >= 0) {
    return { offset: glob, message: 'grep : entre guillemets, « *.{a,b} » ne correspond à aucun fichier — une option par extension' };
  }
  const r = spawnSync('bash', ['-n'], { input: `${fillPlaceholders(code)}\n`, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  if (r.status === 0) return;
  const m = r.stderr.match(/line (\d+): (.*)/);
  return { offset: m ? Number(m[1]) - 1 : 0, message: `shell invalide : ${m?.[2] ?? r.stderr.trim()}` };
}

// Un seul processus Python pour tous les blocs. `ast.parse` admet « return » et « await » hors d'une fonction.
const PY = String.raw`
import ast, json, re, sys, textwrap, warnings
warnings.simplefilter("ignore")
out = []
for code in json.load(sys.stdin):
    try:
        ast.parse(re.sub(r",\s*\.\.\.\s*(?=[)\]}])", "", textwrap.dedent(code)))
        out.append(None)
    except SyntaxError as e:
        out.append([(e.lineno or 1) - 1, e.msg])
json.dump(out, sys.stdout)
`;

function pythonProblems(blocks) {
  if (!blocks.length) return [];
  const r = spawnSync('python3', ['-I', '-c', PY], { input: JSON.stringify(blocks.map((b) => fillPlaceholders(b.code))), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`python3 : ${r.stderr.trim()}`);
  return JSON.parse(r.stdout).map((p) => p && { offset: p[0], message: `Python invalide : ${p[1]}` });
}

const isBash = (b) => ['bash', 'sh', 'shell'].includes(b.lang);
const isPython = (b) => ['python', 'py'].includes(b.lang);
const available = (cmd) => spawnSync(cmd, ['--version']).status === 0;

/** Analyseurs absents de la machine : leurs blocs ne sont pas contrôlés. */
export const missingTools = () => ['bash', 'python3'].filter((cmd) => !available(cmd));

/**
 * @param {Array<{path: string, raw: string}>} files
 * @returns {Array<{path: string, line: number, message: string}>} problèmes, triés par fichier et par ligne
 */
export function checkExamples(files, skip = []) {
  const blocks = files.flatMap(({ path, raw }) => codeBlocks(raw).map((b) => ({ ...b, path })));
  const found = [];
  const report = (b, problem) => {
    if (problem) found.push({ path: b.path, line: b.line + problem.offset, message: problem.message });
  };
  for (const b of blocks) {
    if (b.unclosed) report(b, { offset: -1, message: 'bloc de code jamais refermé' });
    else if (b.lang === 'json') report(b, jsonProblem(b));
    else if (isBash(b) && !skip.includes('bash')) report(b, bashProblem(b));
  }
  if (!skip.includes('python3')) {
    const python = blocks.filter((b) => isPython(b) && !b.unclosed);
    pythonProblems(python).forEach((p, i) => report(python[i], p));
  }
  return found.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}
