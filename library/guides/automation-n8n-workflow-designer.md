---
name: automation-n8n-workflow-designer
description: Workflows d'automatisation avec n8n — nodes, triggers, credentials, déploiement self-hosted, intégrations SaaS et bonnes pratiques de fiabilité. Se déclenche avec "n8n", "workflow n8n", "automatisation open-source", "n8n self-hosted". Also triggers on "n8n workflow", "self-hosted automation", "n8n nodes".
---

# n8n Workflow Designer

> Version visée : **n8n 3** (stable depuis le 26/11/2026, 3.4.1). Auto-hébergé, il ne s'installe plus que par Docker (ni `npm`, ni `npx n8n`). Pour passer de la 2 à la 3 : sauvegarder la base, lire **Settings → Migration Report**, puis les [changements incompatibles](https://docs.n8n.io/changelog/v30-breaking-changes.md).

## Workflow en étapes

### 1. Choisir et déployer le mode d'exécution

**Critères de décision :**

| Contexte | Mode recommandé |
|---|---|
| Prototype / dev local | Docker simple (un seul conteneur, SQLite) |
| Prod mono-serveur | Docker + PostgreSQL + reverse proxy |
| Prod haute dispo | n8n Queue Mode (Redis + workers) |
| Zéro ops | n8n Cloud |

**Docker Compose minimal pour la prod :**

```yaml
services:
  n8n:
    image: docker.n8n.io/n8nio/n8n:3.8.5   # version figée, la même pour n8n-runner
    restart: always
    environment:
      - N8N_ENCRYPTION_KEY=<clé-aléatoire-32-chars>   # à sauvegarder : sans elle, credentials illisibles
      - DB_TYPE=postgresdb
      - DB_POSTGRESDB_HOST=postgres
      - DB_POSTGRESDB_DATABASE=n8n
      - DB_POSTGRESDB_USER=n8n
      - DB_POSTGRESDB_PASSWORD=<mot-de-passe>
      - WEBHOOK_URL=https://n8n.mondomaine.com/
      - N8N_RUNNERS_MODE=external
      - N8N_RUNNERS_BROKER_LISTEN_ADDRESS=0.0.0.0
      - N8N_RUNNERS_AUTH_TOKEN=<secret-partagé>
      - EXECUTIONS_DATA_PRUNE=true
      - EXECUTIONS_DATA_MAX_AGE=168   # 7 jours
    volumes:
      - n8n_data:/home/node/.n8n
    ports:
      - "127.0.0.1:5678:5678"   # accessible au reverse proxy local seulement
    depends_on:
      - postgres
  n8n-runner:                   # exécute le code des nœuds Code (obligatoire pour Python)
    image: n8nio/runners:3.8.5
    restart: always
    environment:
      - N8N_RUNNERS_TASK_BROKER_URI=http://n8n:5679
      - N8N_RUNNERS_AUTH_TOKEN=<secret-partagé>
    depends_on:
      - n8n
  postgres:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_DB: n8n
      POSTGRES_USER: n8n
      POSTGRES_PASSWORD: <mot-de-passe>
    volumes:
      - postgres_data:/var/lib/postgresql/data
volumes:
  n8n_data:
  postgres_data:
```

> Ne jamais exposer le port 5678 directement sur Internet — passer par Nginx/Caddy avec TLS. Un `5678:5678` sans `127.0.0.1` l'ouvre à tous, même derrière `ufw` : Docker écrit ses propres règles.
>
> Les variables `N8N_BASIC_AUTH_*` n'ont plus aucun effet depuis n8n 1.0. L'accès passe par les comptes utilisateurs : créer le compte propriétaire tout de suite après le premier démarrage, avant d'ouvrir l'instance, et activer la double authentification.

---

### 2. Concevoir l'architecture du workflow

Avant de cliquer dans l'éditeur, répondre à ces questions :

- **Trigger** : Webhook (push), Schedule Trigger (pull périodique ; le nœud Cron est retiré), ou événement applicatif (ex. n8n trigger interne) ?
- **Volume** : traitement unitaire ou batch ? Si > 100 items → prévoir `Loop Over Items (Split in Batches)`.
- **Idempotence** : que se passe-t-il si le workflow tourne deux fois avec les mêmes données ? Ajouter une vérification de doublon si nécessaire.
- **Branchements** : IF (2 branches), Switch (n branches), Merge (rejoindre des branches parallèles).

**Squelette type :**

```
[Trigger] → [Valider/Filtrer] → [Transformer] → [Action principale]
                                                      ↓ (error path)
                                              [Notifier erreur]
```

---

### 3. Configurer les credentials

Toujours passer par le gestionnaire de **Credentials** — jamais en dur dans un nœud Code.

```
# Tester une API Key manuellement avant de la sauvegarder :
curl -H "Authorization: Bearer <TOKEN>" https://api.exemple.com/me
```

Pour OAuth2 : renseigner `N8N_EDITOR_BASE_URL` correctement, sinon le callback échoue.

---

### 4. Assembler les nœuds

**Nœuds clés et leurs usages :**

| Nœud | Usage typique |
|---|---|
| `HTTP Request` | Appel REST/GraphQL externe |
| `Code` (JS ou Python) | Transformation complexe, logique métier |
| `Edit Fields (Set)` | Renommer, ajouter, supprimer des champs |
| `IF` / `Switch` | Routage conditionnel |
| `Loop Over Items (Split in Batches)` | Traitement paginé / rate-limit safe |
| `Merge` | Réunir deux branches (Inner Join, Left Join, etc.) |
| `Execute Sub-workflow` | Appeler un sous-workflow réutilisable |
| `Wait` | Pause temporelle ou attente de webhook de confirmation |

**Expressions courantes :**

```js
// Accéder au champ d'un item courant
{{ $json.email }}

// Accéder à la sortie d'un nœud précis (item lié à l'item courant)
{{ $('HTTP Request').item.json.data.id }}

// Timestamp ISO courant
{{ new Date().toISOString() }}

// Variable d'environnement : bloquée par défaut depuis n8n 2 (N8N_BLOCK_ENV_ACCESS_IN_NODE=true)
// Garder ce réglage : $env donnerait à tout éditeur les secrets du serveur. Secret → credential.
{{ $env.MY_VAR }}
```

---

### 5. Transformer les données avec le nœud Code

```js
// Exemple : enrichir chaque item avec un champ calculé
for (const item of $input.all()) {
  item.json.fullName = `${item.json.firstName} ${item.json.lastName}`;
  item.json.processedAt = new Date().toISOString();
}
return $input.all();
```

Même logique en Python natif (n8n 2 et 3, mode « Run Once for All Items ») :

```text
for item in _items:
    item["json"]["fullName"] = f"{item['json']['firstName']} {item['json']['lastName']}"
return _items
```

- Seules variables disponibles : `_items` (tous les items) ou `_item` (mode « Run Once for Each Item »). `_input`, `_json` et la notation pointée (`item.json`) venaient de Pyodide, supprimé dans n8n 2.
- Exige le conteneur `n8nio/runners`. Les imports sont interdits par défaut : les autoriser dans l'image des runners (`N8N_RUNNERS_STDLIB_ALLOW`, `N8N_RUNNERS_EXTERNAL_ALLOW`) ; impossible sur n8n Cloud.
- Durée maximale d'une tâche, JS ou Python : 60 s par défaut dans n8n 3 (`N8N_RUNNERS_TASK_TIMEOUT`).

> Limiter le nœud Code aux transformations sans effets de bord. Les appels HTTP → nœud `HTTP Request`.

---

### 6. Gérer les erreurs et la fiabilité

**Pattern recommandé :**

1. Créer un workflow qui commence par **Error Trigger** → envoie un message Slack/email avec `{{ $json.execution.url }}`, puis le choisir comme **Error Workflow** dans les réglages de chaque workflow à surveiller : sans ce choix, il ne se déclenche jamais.
2. Sur les nœuds critiques (HTTP Request, DB) : activer **Retry On Fail** (2 à 5 tentatives, attente fixe de 5 s au plus). Pas sur une action non idempotente (paiement, envoi). Pour un délai plus long : boucle avec `Wait`.
3. Utiliser **Stop and Error** pour valider les préconditions :

```js
// Dans un nœud IF ou Code — arrêt explicite si données manquantes
if (!$json.orderId) {
  throw new Error('orderId manquant — exécution annulée');
}
```

4. Réglage **On Error** du nœud : garder **Stop Workflow** par défaut ; **Continue (using error output)** uniquement quand on veut traiter les erreurs item par item (boucle avec gestion locale).

---

### 7. Tester et itérer

- Utiliser **Pin Data** sur un nœud pour fixer des données de test sans ré-exécuter le trigger.
- Inspecter chaque nœud dans le panneau Output — vérifier la structure JSON exacte avant de câbler le nœud suivant.
- Tester les cas limites : liste vide, champ null, rate limit déclenché.
- Valider le comportement du Error Trigger en forçant une erreur volontaire (`throw new Error('test')`).

---

### 8. Versionner et déployer

**Export/import CLI :**

```bash
# Avec Docker, préfixer par : docker compose exec -u node n8n
# Exporter tous les workflows, un fichier JSON chacun
n8n export:workflow --all --separate --output=./workflows/

# Importer depuis un fichier (écrase le workflow de même ID ; importé désactivé)
n8n import:workflow --input=./workflows/mon-workflow.json

# Mettre en production (remplace update:workflow depuis n8n 2)
n8n publish:workflow --id="<ID>"
```

Depuis n8n 2, enregistrer un workflow publié ne change pas la production : il faut cliquer sur **Publish**.

**Intégration Git (recommandé) :**
- **Source Control** pour push/pull natif vers Git : plans Business et Enterprise en auto-hébergé, Enterprise sur n8n Cloud. Sinon, committer l'export CLI ci-dessus.
- Committer chaque modification significative avec un message descriptif.
- Séparer les branches `dev` / `prod` et valider en staging avant merge.

**Mise à jour n8n :**

```bash
# 1. Lire les changements : https://docs.n8n.io/changelog/
# 2. Sauvegarder la base (les migrations ne reviennent pas en arrière)
docker compose exec -T postgres pg_dump -U n8n n8n > "n8n_$(date +%F).sql"
# 3. Changer le numéro de version de n8n ET de n8n-runner dans le fichier compose, puis :
docker compose pull && docker compose up -d
```

---

## Garde-fous / Anti-patterns

| Anti-pattern | Risque | Alternative |
|---|---|---|
| Credentials codés en dur dans Code | Fuite de secrets dans les logs et exports JSON | Gestionnaire de credentials n8n |
| Workflow monolithique > 50 nœuds | Impossible à debugger, pas réutilisable | Découper en sous-workflows (`Execute Sub-workflow`) |
| Pas de gestion d'erreur | Échecs silencieux, données perdues | Error Trigger global + retry |
| SQLite en production | Corruption sous charge concurrente | PostgreSQL |
| Traiter 10 000 items sans batch | Timeout, consommation mémoire | `Loop Over Items` (taille 50-200) |
| WEBHOOK_URL mal configuré | OAuth callbacks cassés, webhooks non reçus | Vérifier `WEBHOOK_URL` = URL publique exacte |
| Pas de pruning des exécutions | Disque plein en quelques semaines | `EXECUTIONS_DATA_PRUNE=true` + `MAX_AGE` |
| Mise à jour sans lire les release notes, ou image `latest` | Breaking changes, nœuds retirés | Version figée ; lire les notes avant `docker pull` |

---

## Bonnes pratiques 2026

- **Queue Mode** pour la scalabilité : ajouter des workers n8n indépendants derrière Redis — les webhooks et les exécutions sont découplés.
- **Valeurs qui changent entre envs** (URLs, timeouts) : les regrouper dans un seul nœud Edit Fields en tête de workflow, ou dans les variables n8n (`$vars`, selon le plan) — pas de valeurs en dur dispersées.
- **Sous-workflows réutilisables** : extraire la logique commune (authentification, formatage de date, notification d'erreur) en workflows partagés appelés par `Execute Sub-workflow`.
- **Monitoring** : brancher les logs n8n sur un agrégateur (Loki, Datadog) et alerter sur les exécutions en statut `error` ou `crashed`.
- **Limiter les permissions des credentials** : utiliser des tokens API avec scope minimal (lecture seule si possible).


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
