#!/usr/bin/env node
/**
 * Vérifie la syntaxe des exemples bash, json et python des skills SOURCE.
 * Rien n'est exécuté. Usage : node scripts/check-examples.mjs
 *
 * Accepté : `<valeur-à-remplacer>` et `...`. Un bloc qui mélange plusieurs
 * langages se découpe ; du JSON commenté s'étiquette `jsonc`.
 */
import { loadSkills } from './lib/skills.mjs';
import { checkExamples, codeBlocks, missingTools } from './lib/examples.mjs';

const files = loadSkills().map((s) => ({ path: `${s.relPath}/SKILL.md`, raw: s.raw }));
const missing = missingTools();
if (missing.length) {
  console.log(`⚠ ${missing.join(', ')} introuvable : ces exemples ne sont pas contrôlés ici.`);
  // En CI, un contrôle qui saute en silence passerait pour un contrôle réussi.
  if (process.env.CI) process.exit(1);
}

const problems = checkExamples(files, missing);
console.log(`Exemples : ${files.reduce((n, f) => n + codeBlocks(f.raw).length, 0)} blocs de code dans ${files.length} skills.`);
if (problems.length) {
  console.error(`\n✗ ${problems.length} exemple(s) à corriger :`);
  for (const p of problems) console.error(`  - ${p.path}:${p.line} — ${p.message}`);
  process.exit(1);
}
console.log('\n✓ Exemples bash, json et python : syntaxe correcte.');
