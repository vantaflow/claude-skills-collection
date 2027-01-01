---
name: automation-make-scenario-builder
description: Scénarios d'automatisation avec Make (ex-Integromat) — modules, routers, iterators, webhooks, data stores et orchestration visuelle. Se déclenche avec "Make", "Integromat", "scénario Make", "automatisation Make". Also triggers on "Make scenario", "Integromat automation", "Make webhook".
---

# Make Scenario Builder

## Étape 1 — Cadrage du scénario

**Questions à poser avant de toucher l'éditeur :**

| Question | Décision |
|---|---|
| Délai acceptable entre événement et action ? | < 1 min → webhook instant ; sinon polling |
| Volume mensuel de crédits estimé ? | ≤ 1 000 → Free (2 scénarios actifs, 15 min d'intervalle) ; au-delà → plan payant (Core, Pro, Teams), au palier de crédits voulu ; les plans diffèrent par les fonctions, pas par le volume |
| Les deux apps sont-elles dans le catalogue Make ? | Oui → module natif ; Non → HTTP / Webhook générique |
| Données à stocker entre exécutions ? | Oui → Data Store ; Non → traitement stateless |

**Estimation rapide des crédits** (en général 1 action de module = 1 crédit ; les modules IA et Make Code en coûtent plus ; Router et gestionnaires d'erreurs, 0) :
```
crédits = nb_exécutions × nb_modules_actifs × taille_collection_moyenne
Exemple : 500 leads/jour × 6 modules × 1 = 3 000 crédits/jour → ~90 k/mois
```
Le prix de base des plans payants couvre 10 000 crédits par mois : pour 90 k, chiffrer le palier correspondant (au 01/01/2027 — à revérifier sur [make.com/en/pricing](https://www.make.com/en/pricing)). Un scénario s'arrête quand les crédits sont épuisés.

---

## Étape 2 — Trigger

### Polling (Watch)
- Intervalle minimum : 1 min (plan payant), 15 min (Free).
- Configurer **Max results** : commencer à 10, augmenter en production.
- Régler **Cycles per run** (réglages du scénario) au-dessus de 1 pour traiter plusieurs lots par exécution et rattraper un retard.

### Webhook instant
```
URL générée : https://hook.eu2.make.com/xxxxxxxxxxxx
Header recommandé : X-Secret-Token: <votre_token>
```
- L'URL est publique : vérifier ce token par un filtre juste après le webhook, sinon n'importe qui peut lancer le scénario.
- Cliquer **Redéfinir la structure de données** après le premier appel test pour inférer automatiquement le schéma.
- Sans module **Webhook Response**, Make répond tout de suite `200 Accepted`. N'ajouter ce module que si l'appelant attend une réponse précise (statut, corps JSON, challenge).
- Un scénario à déclencheur instantané est désactivé **dès la première erreur** : poser des gestionnaires d'erreurs et activer les exécutions incomplètes (étape 7).

```json
{ "status": "ok", "received": true }
```

---

## Étape 3 — Mapping et transformations

Fonctions utiles copiables dans le panneau de mapping :

```
# Date ISO → format lisible
{{formatDate(1.created_at; "DD/MM/YYYY HH:mm"; "UTC")}}

# Valeur par défaut si vide
{{ifempty(1.email; "no-reply@example.com")}}

# Extraction de domaine email
{{replace(1.email; "/^.*@/"; "")}}

# Parsing JSON embarqué
{{parseJSON(1.metadata)}}

# Troncature de texte
{{substring(1.description; 0; 255)}}
```

**Règle :** mapper à partir des sorties du module précédent (panneau gauche) plutôt que taper en dur — les valeurs hardcodées cassent silencieusement si le schéma source change.

---

## Étape 4 — Routers et filtres

Structure type à 3 routes :

```
[Trigger]
    └─ [Router]
         ├── Route A  (filtre : 1.status = "new")       → créer dans CRM
         ├── Route B  (filtre : 1.status = "updated")   → mettre à jour CRM
         └── Route C  (fallback — aucun filtre)          → log dans Slack #alertes
```

- **Ordre des routes** : la plus restrictive en premier, fallback en dernier (clic droit sur le Router → **Order routes**).
- **Opérateurs disponibles** : Equal, Contains, Matches pattern (regex), Exists.
- Le Router exécute, l'une après l'autre, **toutes** les routes dont le filtre est vrai ; il n'y a pas d'option « arrêter à la première ». Pour des routes exclusives, écrire des filtres qui s'excluent.

---

## Étape 5 — Iterator / Aggregator

Pattern standard pour traiter un tableau :

```
[Module qui renvoie un tableau]
    → [Iterator]          ← décompose chaque élément
        → [Traitement par élément]
            → [Array Aggregator]   ← reconstruit le tableau
                → [Suite du scénario]
```

Configuration Array Aggregator :
- **Source module** : pointer sur l'Iterator (pas sur le module de traitement).
- **Aggregated fields** : sélectionner uniquement les champs nécessaires.
- Résultat disponible comme `{{n.array}}` dans le module suivant.

**Attention :** chaque itération consomme autant d'opérations que de modules dans la boucle.

---

## Étape 6 — Data Stores

Cas d'usage : mémoriser un état entre exécutions (IDs déjà traités, compteurs, cache).

```
# Schéma minimal pour déduplication
Champ : record_id  (Text, clé unique)
Champ : processed_at  (Date)

# Logique dans le scénario
[Search a record] → existe ?
    Oui → skip (Router vers rien)
    Non → [traitement] → [Add/Replace a record]
```

Quota : stockage total de 1 MB par tranche de 1 000 crédits mensuels, chaque Data Store occupant au moins 1 MB : un seul sur Free, 10 pour 10 000 crédits (au 01/01/2027 — à revérifier sur [make.com/en/pricing](https://www.make.com/en/pricing)). Un Data Store appartient à l'équipe et peut servir à plusieurs scénarios.

---

## Étape 7 — Gestion des erreurs

| Handler | Comportement | Quand l'utiliser |
|---|---|---|
| **Ignore** | Continue malgré l'erreur | Données non critiques |
| **Resume** | Continue avec valeur de remplacement | Champ optionnel manquant |
| **Break** | Met en file d'attente pour retry | API tierce instable |
| **Rollback** | Annule toute l'exécution | Transaction multi-apps |
| **Commit** | Valide les opérations précédentes puis arrête | Étape partielle acceptable |

**Notification d'erreur standard (Slack) :**
```
Message : ⚠️ Scénario [Scenario name] — erreur
Détail : [message d'erreur, à mapper depuis la route du gestionnaire d'erreurs]
Lien : [Scenario URL]
```
`Scenario name`, `Scenario URL` et `Operations left` s'insèrent depuis l'onglet **Custom and system variables** du panneau de mapping.

Activer **Store incomplete executions** dans les paramètres du scénario → les exécutions échouées sont rejouables manuellement depuis l'onglet dédié.

---

## Étape 8 — Déploiement et monitoring

**Checklist avant activation :**
- [ ] Run once testé avec données réelles
- [ ] Chaque module validé individuellement (icône verte)
- [ ] Error handler posé sur chaque module HTTP / API externe
- [ ] Scénario nommé : `[Domaine] — [Source] → [Destination] — [env]`
- [ ] Notes ajoutées sur les modules complexes (clic droit → Add note)
- [ ] Connexions nommées explicitement (pas "Ma connexion 1")

**Surveillance opérations :**
```
Dashboard → Organization → Usage
Alerte recommandée : poser un scénario de monitoring qui envoie un email
si la variable système Operations left < 20% du quota mensuel.
```

---

## Anti-patterns et pièges fréquents

| Piège | Conséquence | Correction |
|---|---|---|
| Filtrer tard dans le flux | Consommation d'ops inutile | Filtrer dès le module Trigger ou juste après |
| Aucun Error Handler sur HTTP | Scénario bloqué silencieusement | Handler Break + Incomplete executions activé |
| Mapping hardcodé (texte fixe) | Régression si schéma change | Toujours mapper depuis les sorties de module |
| Iterator sans Aggregator | Modules suivants reçoivent un seul élément | Toujours clore la boucle avec un Aggregator |
| Webhook Response placé au milieu | Une erreur survenue après ne désactive pas le scénario et n'est pas notifiée | Le mettre en dernier ; traitement long → pas de module (réponse `200` immédiate) |
| Aucune déduplication | L'appelant retente → doublons | Mémoriser l'ID de l'événement dans un Data Store (étape 6) |
| Clé d'API en clair dans un champ texte | Fuite de secret | Utiliser les Connections ou le Keychain de Make ; jamais un Data Store, lisible par toute l'équipe |
| Scénario actif sans nom clair | Impossible à maintenir en équipe | Convention de nommage systématique |

---

## Bonnes pratiques 2026

- **Blueprints** : exporter chaque scénario en JSON (trois points → Export Blueprint) et le versionner dans git — l'historique de Make (**Version history**) ne garde les versions enregistrées que 60 jours.
- **Environnements** : utiliser des équipes séparées (ou des connexions nommées `prod` / `staging`) pour isoler les environnements.
- **Rate limiting API** : ajouter un module **Sleep** (Tools → Sleep, 1-2 s) dans les boucles qui appellent des API avec quotas stricts.
- **Sous-scénarios** : découper les scénarios > 20 modules en sous-scénarios appelés via **Run a scenario** — gain en lisibilité et réutilisabilité.
- **MCP / AI modules** : Make expose désormais des modules OpenAI, Anthropic et HuggingFace natifs — préférer ces modules aux appels HTTP bruts pour les intégrations IA.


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
