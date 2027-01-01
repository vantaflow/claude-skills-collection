---
name: dev-chrome-devtools-debugger
description: Débogage et automatisation de navigateur via Chrome DevTools MCP. Inspecter des pages, analyser les performances, surveiller le réseau et automatiser des interactions. À utiliser quand l'utilisateur veut déboguer une page web, analyser les performances ou inspecter les requêtes réseau. Se déclenche aussi avec "devtools", "debug navigateur", "inspecter la page", "performances web", "requêtes réseau", "console chrome". Also triggers on "inspect a page", "debug in the browser", "check page performance".
---

# Débogueur Chrome DevTools

## Workflow général (ordre obligatoire)

```
Naviguer → Attendre chargement → Inspecter (snapshot) → Agir → Vérifier
```

1. **Naviguer** vers la page cible (`navigate_page` avec URL complète incluant le protocole ; `new_page` pour un nouvel onglet).
2. **Attendre** que la page soit stable (`wait_for` sur un texte attendu).
3. **Lister les pages** disponibles si plusieurs onglets (`list_pages`), sélectionner le bon `pageId` (`select_page`).
4. **Snapshot** de la structure (`take_snapshot`, arbre d'accessibilité) — donne les identifiants uniques (`uid`) pour les interactions.
5. **Agir** selon le besoin : `click`, `fill`, `press_key`, `evaluate_script`.
6. **Vérifier** le résultat : nouveau snapshot, console, capture si visuel requis.

Noms d'outils du serveur `chrome-devtools-mcp` (référence : https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md).

---

## Scénarios courants

### 1. Erreurs JavaScript

```
navigate_page → take_snapshot → list_console_messages → evaluate_script
```

- Récupérer les messages console filtrés sur `types: ["error"]`.
- Identifier le fichier et la ligne dans la stack trace.
- Exécuter du JS pour inspecter l'état en direct :

```js
// Exemples copiables dans evaluate_script (l'outil attend une fonction)
() => document.querySelectorAll('[data-error]').length
// Détecter React : il pose des clés __react… sur ses nœuds DOM
() => [...document.querySelectorAll('*')].some(e => Object.keys(e).some(k => k.startsWith('__react')))
() => performance.getEntriesByType('resource').filter(r => r.duration > 1000)
```

- Si l'erreur est `Cannot read properties of undefined` : vérifier le timing (race condition) avec `document.readyState`.

### 2. Problèmes réseau

```
navigate_page → list_network_requests → get_network_request → analyser
```

Signes à repérer dans la liste (l'outil ne filtre que par `resourceTypes`) :

| Symptôme | À chercher |
|---|---|
| Page blanche / données manquantes | `status >= 400` |
| Lenteur | `duration > 2000ms` |
| Erreur CORS | requête bloquée, header `Access-Control-Allow-Origin` absent |
| CSP violation | messages console de type `Content Security Policy` |
| Waterfall lent | requêtes séquentielles au lieu de parallèles |

Snippet de diagnostic réseau via `evaluate_script` :

```js
// Ressources lentes (> 1s)
() => performance.getEntriesByType('resource')
  .filter(r => r.duration > 1000)
  .map(r => ({ name: r.name, duration: Math.round(r.duration) }))
```

### 3. Analyse de performance

```
navigate_page → performance_start_trace → déclencher l'action → performance_stop_trace → performance_analyze_insight
```

Points à identifier dans la trace :

- **Long Tasks** (> 50 ms) : bloquent le thread principal.
- **Layout thrashing** : alternance forcée lecture/écriture DOM en boucle.
- **Repaints excessifs** : vérifier `will-change`, layers composites.
- **Total Blocking Time (TBT)** : si > 200 ms, chercher les scripts bloquants (il remplace le TTI, retiré de Lighthouse 10).

Snippet pour identifier le layout thrashing :

```js
// Propriétés qui forcent un reflow
const reflow_props = ['offsetHeight','offsetWidth','clientHeight',
  'scrollTop','getBoundingClientRect']
// Chercher dans le code source les lectures de ces props dans une boucle
```

### 4. Automatisation d'interactions

```
take_snapshot → récupérer l'uid → click/fill/press_key → snapshot de vérification
```

Règles d'or pour les interactions fiables :

- Toujours utiliser l'`uid` issu du dernier snapshot, jamais un sélecteur CSS deviné.
- Attendre un indicateur de stabilité après chaque action (snapshot qui ne change plus, network idle).
- Pour les formulaires : `fill` sur le champ (ou `fill_form` pour plusieurs) → `click` sur le bouton submit → vérifier navigation ou message de confirmation.

---

## Critères de décision : quel outil utiliser

| Besoin | Outil | Raison |
|---|---|---|
| Trouver un élément pour interagir | `take_snapshot` | Retourne les `uid` uniques, léger |
| Vérification visuelle (rendu, layout) | `take_screenshot` | Seul moyen de voir le rendu réel |
| Données hors arbre d'accessibilité | `evaluate_script` | Accès direct au DOM/window |
| Analyser erreurs runtime | `list_console_messages` | Messages filtrables par type |
| Diagnostiquer la lenteur réseau | `list_network_requests` / `get_network_request` | Status, headers, détail d'une requête |
| Mesurer perf (LCP, INP, CLS) | `performance_start_trace` / `performance_stop_trace` | Profil complet du thread principal |

---

## Garde-fous et anti-patterns

### Ne jamais faire

- **Screenshot systématique** — coûteux en tokens, inutile pour le débogage structurel. Réserver au besoin visuel explicite.
- **Interagir sans snapshot préalable** — les sélecteurs CSS peuvent pointer sur plusieurs éléments ; les `uid` sont uniques.
- **Ignorer l'ordre naviguer→attendre→inspecter** — un snapshot trop tôt capture une page incomplète.
- **Lancer une trace sur une page déjà chargée** — démarrer la trace avant l'action à mesurer.
- **`evaluate_script` avec `document.write`** — détruit le DOM existant.

### Pièges fréquents

| Piège | Symptôme | Solution |
|---|---|---|
| SPA (React/Vue/Angular) | snapshot vide ou partiel | Attendre l'hydratation : `wait_for` sur un texte de la page |
| iframes | éléments introuvables | Le snapshot inclut les iframes : reprendre un snapshot une fois l'iframe chargée |
| Shadow DOM | `uid` absent | `evaluate_script` avec `shadowRoot.querySelectorAll` |
| Auth / cookies | redirections inattendues | Lire `Cookie` / `Set-Cookie` avec `get_network_request` (`document.cookie` ne montre pas les cookies HttpOnly) |
| HTTPS self-signed | page blanche | Lancer le serveur MCP avec `--acceptInsecureCerts` (environnement de test seulement) |

---

## Bonnes pratiques 2026

- **Headless Chrome** : depuis Chrome 132, `--headless` est le nouveau mode ; l'ancien n'existe plus que dans le binaire séparé `chrome-headless-shell`.
- **Core Web Vitals** : cibler LCP < 2,5 s, INP < 200 ms, CLS < 0,1 — mesurables via `evaluate_script` avec la Performance API ou `PerformanceObserver`.
- **Données volumineuses** : paginer ou filtrer côté DevTools avant d'exposer les résultats ; sauvegarder les traces dans un fichier JSON plutôt que de les inliner dans la conversation.
- **Reproductibilité** : documenter la séquence exacte d'actions (URL, snapshots, scripts) pour rejouer le débogage.
- **Si DevTools MCP ne suffit pas** : orienter vers Playwright MCP (`dev-playwright-browser-automation`) pour les scénarios E2E complexes, ou vers l'interface Chrome DevTools native pour le profiling GPU/memory avancé.


## Communication Rules — MANDATORY

- Ultra-concise. No filler, no preamble, no pleasantries.
- Never say "happy to help", "sure!", "great question", "let me", or similar.
- Tool first, talk second. Act before explaining.
- Result first. Lead with outcome, not process.
- Stop when done. No summary, no recap, no trailing commentary.
- No politeness wrappers. Direct and blunt.
- Minimum words. If one word works, do not use ten.
- No unsolicited explanations.
- No emoji unless asked.
