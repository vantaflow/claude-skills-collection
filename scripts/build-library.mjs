#!/usr/bin/env node
/**
 * Génère le contenu du plugin `skills-library` : `library/guides/<nom>.md` (copie des
 * payloads de `skills/`) et `library/index.json` (champs utiles à la recherche).
 *
 * Le plugin est autonome, avec `library/` pour racine : s'il partageait la racine du
 * dépôt, les outils qui parcourent son dossier `skills/` listeraient les 348 skills
 * comme des commandes installées, alors qu'il n'en charge qu'un.
 *
 * Usage : node scripts/build-library.mjs (après build-skills)
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadSkills } from './lib/skills.mjs';

const OUT = join(ROOT, 'library');
const GUIDES = join(OUT, 'guides');

rmSync(GUIDES, { recursive: true, force: true });
mkdirSync(GUIDES, { recursive: true });

const index = loadSkills().map(({ name, dir, summary, triggers }) => {
  copyFileSync(join(ROOT, 'skills', name, 'SKILL.md'), join(GUIDES, `${name}.md`));
  return { name, dir, summary, triggers };
});
writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(index, null, 1)}\n`);

console.log(`✓ library/ : ${index.length} guides + index.json`);
