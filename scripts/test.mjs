#!/usr/bin/env node
/**
 * Tests des scripts de build (sans dépendance externe) : node scripts/test.mjs
 * Couvre le parsing du frontmatter, l'extraction des déclencheurs, les règles de
 * nommage public, et la cohérence des artefacts générés avec la source.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT, loadSkills, parseSkillFile, extractTriggers, summaryOf, prefixOf, countsByCategory, categoryMeta, categoryDirs,
  routerRefs, staleModels, yamlPlainProblem,
} from './lib/skills.mjs';
import { codeBlocks, checkExamples } from './lib/examples.mjs';

let passed = 0;
const failures = [];
const t = (label, fn) => {
  try { fn(); passed++; } catch (e) { failures.push(`${label} → ${e.message}`); }
};
const eq = (a, b, msg = '') => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg} attendu ${sb}, obtenu ${sa}`);
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---------- parseSkillFile ----------
t('parseSkillFile : frontmatter + corps', () => {
  const r = parseSkillFile('---\nname: foo\ndescription: bar\n---\n\n# Titre\n\ncorps\n');
  eq(r.meta.name, 'foo');
  eq(r.meta.description, 'bar');
  eq(r.keys, ['name', 'description']);
  eq(r.body, '# Titre\n\ncorps');
});

t('parseSkillFile : description multi-lignes replliée', () => {
  const r = parseSkillFile('---\nname: foo\ndescription: début\n  suite\n---\ncorps\n');
  eq(r.meta.description, 'début suite');
});

t('parseSkillFile : guillemets retirés', () => {
  const r = parseSkillFile('---\nname: foo\ndescription: "avec guillemets"\n---\ncorps\n');
  eq(r.meta.description, 'avec guillemets');
});

t('parseSkillFile : guillemet final gardé quand il ferme un déclencheur', () => {
  const r = parseSkillFile('---\nname: foo\ndescription: X. Avec "a b", "c d"\n---\ncorps\n');
  eq(r.meta.description, 'X. Avec "a b", "c d"');
});

t('parseSkillFile : frontmatter absent → null', () => {
  eq(parseSkillFile('# pas de frontmatter\n'), null);
});

t('parseSkillFile : clés dupliquées visibles dans keys', () => {
  const r = parseSkillFile('---\nname: a\nname: b\ndescription: d\n---\nx\n');
  eq(r.keys, ['name', 'name', 'description']);
});

t('yamlPlainProblem : valeur sans guillemets refusée par un lecteur YAML strict', () => {
  ok(yamlPlainProblem('Guide : rôles et étapes'), 'deux-points suivi d’une espace');
  ok(yamlPlainProblem('Guide C # et .NET'), 'dièse précédé d’une espace : la suite est un commentaire');
  ok(yamlPlainProblem('"alpha", "beta"'), 'guillemet ouvrant sans que toute la valeur soit entre guillemets');
  eq(yamlPlainProblem('Guide C# — voir https://exemple.fr, "a b", 10:30'), null);
  eq(yamlPlainProblem('"Guide : rôles et étapes"'), null);
});

// ---------- déclencheurs / résumé ----------
t('extractTriggers : guillemets droits et typographiques, dédupliqués', () => {
  eq(extractTriggers('X. Se déclenche avec "rate limit", «throttling», “rate limit”.'), ['rate limit', 'throttling']);
});

t('extractTriggers : la virgule entre deux termes n\'est pas un déclencheur', () => {
  eq(extractTriggers('X. Se déclenche avec "monitoring", "alerting", "tracing".'), ['monitoring', 'alerting', 'tracing']);
  eq(extractTriggers('Rien de citable ici : "", ", ", " ".'), []);
});

t('summaryOf : coupe avant la liste de déclencheurs', () => {
  eq(summaryOf('Rôle du skill — détails. Se déclenche avec "x".'), 'Rôle du skill — détails.');
  eq(summaryOf('Sans déclencheur.'), 'Sans déclencheur.');
});

// ---------- nommage ----------
t('prefixOf : docs, meta-skills, catégories', () => {
  eq(prefixOf('dev-skills'), 'dev');
  eq(prefixOf('docs'), 'docs');
  eq(prefixOf('meta-skills'), '');
});

// ---------- source ----------
const skills = loadSkills();

t('loadSkills : au moins 300 skills chargés', () => {
  ok(skills.length >= 300, `seulement ${skills.length} skills chargés`);
});

t('loadSkills : noms publics uniques', () => {
  const dup = skills.map((s) => s.name).filter((n, i, a) => a.indexOf(n) !== i);
  eq(dup, [], 'noms publics dupliqués :');
});

t('loadSkills : nom public = préfixe + dossier', () => {
  for (const s of skills) {
    eq(s.name, s.prefix ? `${s.prefix}-${s.dir}` : s.dir, `${s.relPath} :`);
  }
});

t('categoryMeta : chaque catégorie source a un libellé dédié', () => {
  const missing = categoryDirs().filter((c) => categoryMeta(c).icon === '📦');
  eq(missing, [], 'catégories sans métadonnées :');
});

// ---------- artefacts ----------
t('skills/ : un payload par skill source', () => {
  const missing = skills.filter((s) => !existsSync(join(ROOT, 'skills', s.name, 'SKILL.md'))).map((s) => s.name);
  eq(missing, [], 'payloads manquants (lancez npm run build) :');
});

t('skills/ : le frontmatter du payload porte le nom public', () => {
  for (const s of skills.slice(0, 25)) {
    const p = parseSkillFile(readFileSync(join(ROOT, 'skills', s.name, 'SKILL.md'), 'utf8'));
    eq(p.meta.name, s.name, `${s.name} :`);
  }
});

t('manuals/skills.index : 3 colonnes, une ligne par skill', () => {
  const lines = readFileSync(join(ROOT, 'manuals', 'skills.index'), 'utf8').trim().split('\n');
  eq(lines.length, skills.length, 'nombre de lignes :');
  for (const l of lines) ok(l.split(/\s+/).length === 3, `ligne mal formée : ${l}`);
});

t('skills.json : total et catégories cohérents avec la source', () => {
  const idx = JSON.parse(readFileSync(join(ROOT, 'skills.json'), 'utf8'));
  eq(idx.total, skills.length, 'total :');
  eq(idx.skills.length, skills.length, 'entrées :');
  eq(idx.categories.length, Object.keys(countsByCategory(skills)).length, 'catégories :');
});

t('docs/SKILL_CATALOG.md : annonce le bon total', () => {
  const md = readFileSync(join(ROOT, 'docs', 'SKILL_CATALOG.md'), 'utf8');
  const m = md.match(/\*\*(\d+) skills\*\*/);
  ok(m, 'total introuvable dans le catalogue');
  eq(Number(m[1]), skills.length, 'total du catalogue :');
});

// ---------- bibliothèque à la demande ----------
const { search } = await import('../library/skills/library/find.mjs').catch(() => ({}));
const INDEX = JSON.parse(readFileSync(join(ROOT, 'library', 'index.json'), 'utf8'));

t('library : le bon skill est dans les 3 premiers, en français comme en anglais', () => {
  const cases = [
    ['optimiser une requête lente SQL Server', 'database-sql-server-tuner'],
    ['conçois un workflow n8n', 'automation-n8n-workflow-designer'],
    ['helm chart for my app', 'devops-helm-chart-builder'],
    ['traduire en darija', 'arabic-darija-translator'],
    ['threat model of our API (STRIDE)', 'security-threat-modeling'],
    ['passerelle YARP', 'api-gateway-yarp-gateway-designer'],
    ['préparer un entretien d’embauche', 'career-interview-prep'],
    ['write a regex', 'dev-regex-builder'],
  ];
  for (const [q, want] of cases) {
    const top = search(INDEX, q).slice(0, 3).map((s) => s.name);
    ok(top.includes(want), `« ${q} » : ${want} absent de ${top.join(', ')}`);
  }
});

t('library : sans correspondance, aucun résultat (pas de skill au hasard)', () => {
  eq(search(INDEX, 'zzqx blorp'), []);
  eq(search(INDEX, 'le de la pour'), []);
});

t('library : hors des 348 skills comptés, publiée par la marketplace', () => {
  ok(!skills.some((s) => s.relPath.startsWith('library')), 'library ne doit pas compter comme un skill');
  const mk = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  eq(mk.plugins.find((p) => p.name === 'skills-library')?.source, './library');
});

t('library : plugin autonome, un seul skill et un guide par skill de la collection', () => {
  eq(readdirSync(join(ROOT, 'library', 'skills')), ['library']);
  eq(INDEX.length, skills.length, 'index :');
  eq(readdirSync(join(ROOT, 'library', 'guides')).sort(), skills.map((s) => `${s.name}.md`).sort(), 'guides :');
});

// ---------- références et modèles ----------
t('skill-router : chaque skill cité existe sous son nom public', () => {
  const names = new Set(skills.map((s) => s.name));
  const router = skills.find((s) => s.name === 'agent-skill-router');
  eq(routerRefs(router.body).filter((r) => !names.has(r)), [], 'noms inconnus :');
});

t('staleModels : repère les modèles Claude dépassés, pas les actuels', () => {
  eq(staleModels('model="claude-sonnet-4-5" puis claude-3-5-sonnet'), ['claude-sonnet-4-5', 'claude-3-5-sonnet']);
  eq(staleModels('claude-haiku-3-5, Claude 3.7 Sonnet, Claude Opus 4'), ['claude-haiku-3-5', 'Claude 3.7', 'Claude Opus 4']);
  eq(staleModels('claude-opus-5-6 claude-sonnet-5-6 claude-haiku-5-5 Claude Opus 5.6'), []);
});

t('staleModels : modèles OpenAI arrêtés, dans du code et pas dans une mise en garde', () => {
  eq(staleModels('model="gpt-4o", fallback \'gpt-3.5-turbo\''), ['"gpt-4o"', "'gpt-3.5-turbo'"]);
  eq(staleModels('`gpt-4o` est arrêté ; model="gpt-6-luna"'), []);
});

t('source : aucun modèle dépassé', () => {
  eq(skills.flatMap((s) => staleModels(s.body).map((m) => `${s.relPath} ${m}`)), []);
});

// ---------- version ----------
t('CHANGELOG.md : la version de package.json y a sa section, terminée', () => {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const section = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').split(/^## /m).find((s) => s.startsWith(`[${version}]`));
  ok(section?.includes('\n- '), `section [${version}] absente ou vide`);
  ok(!section.includes('À COMPLÉTER'), `section [${version}] à compléter`);
});

// ---------- exemples de code ----------
const fence = (lang, code) => '```' + lang + '\n' + code + '\n```\n';
const problems = (lang, code) => checkExamples([{ path: 'x', raw: fence(lang, code) }]).map((p) => p.line);

t('codeBlocks : langage, première ligne et code, même dans une liste', () => {
  eq(codeBlocks('texte\n\n' + fence('bash', 'ls') + '1. Étape\n\n   ```json\n   {\n     "a": 1\n   }\n   ```\n'), [
    { lang: 'bash', line: 4, code: 'ls' },
    { lang: 'json', line: 9, code: '{\n  "a": 1\n}' },
  ]);
});

t('codeBlocks : un bloc ```` peut contenir des ```', () => {
  eq(codeBlocks('````markdown\n```bash\nif\n```\n````\n').map((b) => b.lang), ['markdown']);
});

t('checkExamples : bloc jamais refermé', () => {
  eq(checkExamples([{ path: 'x', raw: '# T\n\n```bash\nls\n' }]).map((p) => p.line), [3]);
});

t('checkExamples : shell invalide, à la bonne ligne', () => {
  eq(problems('bash', 'ls\nfor f in *; do\n  echo "$f"\n}'), [5]);
  eq(problems('bash', 'SELECT count(*), state FROM t;'), [2]);
});

t('checkExamples : valeurs à remplacer et points de suspension acceptés', () => {
  eq(problems('bash', 'git bisect good <commit-ok>\ndeploy --id <id de l’app>\nsort < in.txt > out.txt'), []);
  eq(problems('json', '{ "a": { ... }, "b": [1, ...], "c": ..., "d": "fin..." }'), []);
  eq(problems('python', 'agent = Agent(role="x", ...)\nitems = load(<chemin>)\nreturn items'), []);
});

t('checkExamples : JSON et Python invalides', () => {
  eq(problems('json', '{\n  "a": 1,\n}').length, 1);
  eq(problems('json', '{ "a": 1 } // note').length, 1);
  eq(problems('python', 'x = 1\nif x\n  pass'), [3]);
  eq(problems('jsonc', '{ "a": 1 } // note'), []);
});

t('checkExamples : grep --include avec accolades entre guillemets ne lit aucun fichier', () => {
  eq(problems('bash', 'grep -r x . --include="*.{js,ts}"'), [2]);
  eq(problems('bash', 'grep -r x . --include=*.{js,ts}'), []);
});

// ---------- rapport ----------
if (failures.length) {
  console.error(`✗ ${failures.length} test(s) en échec sur ${passed + failures.length} :`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log(`✓ ${passed} tests OK`);
