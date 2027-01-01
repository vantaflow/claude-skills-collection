#!/usr/bin/env node
/**
 * Cherche dans les 348 skills de la collection sans les charger dans le contexte.
 * Usage : node find.mjs <mots de la demande>
 */
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(import.meta.dirname, '..', '..');
const MAX_RESULTS = 5;
// Un résultat très en dessous du premier est du bruit, pas une alternative.
const MIN_RATIO = 0.35;
const WEIGHT = { name: 4, trigger: 3, summary: 1, phrase: 6, fullName: 8 };

const STOP = new Set(
  ('le la les un une des de du au aux et ou en dans sur pour par avec sans est sont ce cette ces mon ma mes ton ta tes son sa ses ' +
    'notre nos votre vos je tu il elle on nous vous ils elles me te se que qui quoi quel quelle quels quelles comment pourquoi ' +
    'faire fait fais veux dois peux besoin aide utiliser skill skills the an of to for in on with and or is are my our your this that ' +
    'how what which do does use using need want help me can should').split(' '),
);

const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Mots utiles d'un texte, au singulier : « requêtes » et « requête » se valent. */
const words = (text) =>
  (normalize(text).match(/[a-z0-9]+(?:[+#]+)?/g) ?? [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w));

/** Fiche de recherche d'un skill : ses mots, avec le poids du meilleur champ où chacun apparaît. */
function indexSkill(skill) {
  const weights = new Map();
  const add = (text, weight) => {
    for (const w of words(text)) weights.set(w, Math.max(weight, weights.get(w) ?? 0));
  };
  add(skill.summary, WEIGHT.summary);
  add(skill.triggers.join(' '), WEIGHT.trigger);
  add(skill.dir, WEIGHT.name);
  return { skill, weights, nameWords: words(skill.dir), phrases: skill.triggers.map((t) => words(t).join(' ')).filter(Boolean) };
}

/** Skills classés par pertinence. Un mot rare (« yarp ») compte plus qu'un mot courant (« api »). */
export function search(skills, query) {
  const wanted = [...new Set(words(query))];
  if (!wanted.length) return [];
  const indexed = skills.map(indexSkill);
  const rarity = new Map(
    wanted.map((w) => [w, Math.log(1 + skills.length / (1 + indexed.filter((d) => d.weights.has(w)).length))]),
  );
  const sentence = ` ${words(query).join(' ')} `;

  const ranked = indexed
    .map(({ skill, weights, nameWords, phrases }) => {
      let score = 0;
      for (const w of wanted) score += (weights.get(w) ?? 0) * rarity.get(w);
      // Nom presque entièrement cité (« SQL Server » → sql-server-tuner) : plus précis qu'un guide général.
      score += WEIGHT.fullName * (nameWords.filter((w) => wanted.includes(w)).length / nameWords.length);
      // Déclencheur présent tel quel dans la demande : signal fort.
      if (score && phrases.some((p) => sentence.includes(` ${p} `))) score += WEIGHT.phrase;
      return { ...skill, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return ranked.filter((s) => s.score >= ranked[0].score * MIN_RATIO).slice(0, MAX_RESULTS);
}

function main() {
  const query = process.argv.slice(2).join(' ').trim();
  if (!query) {
    console.error('Usage : node find.mjs <mots de la demande>');
    process.exit(1);
  }
  const skills = JSON.parse(readFileSync(join(ROOT, 'index.json'), 'utf8'));
  const found = search(skills, query);
  if (!found.length) console.log(`Aucun skill pour « ${query} ».`);
  for (const s of found) console.log(`${s.name}\n  ${s.summary}\n  ${join(ROOT, 'guides', `${s.name}.md`)}`);
}

// realpath : lancé par un lien symbolique, argv[1] ne vaut pas le chemin réel du module.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
