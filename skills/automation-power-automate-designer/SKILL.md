---
name: automation-power-automate-designer
description: Création de workflows avec Power Automate — flows, triggers, connectors, expressions et intégration Office 365. Se déclenche avec "Power Automate", "Microsoft Flow", "automatisation Office 365", "flow Power Automate". Also triggers on "Power Automate flow", "SharePoint automation".
---

# Power Automate Designer

## Workflow

### 1. Analyser le besoin d'automatisation

Cartographier le processus AVANT d'ouvrir Power Automate :

- **Déclencheur** : qu'est-ce qui lance le flow ? (email reçu, fichier déposé, formulaire soumis, heure planifiée, appel HTTP)
- **Données d'entrée** : quelles informations sont disponibles au déclenchement ?
- **Étapes** : quelles actions manuelles remplace-t-on ?
- **Sorties** : notifications, fichiers créés, enregistrements mis à jour, appels API

Critère go/no-go : si le processus contient des décisions subjectives ou nécessite une interface graphique legacy non automatisable par API, préférer un Business Process Flow ou un Desktop Flow.

### 2. Choisir le type de flow

| Type | Cas d'usage | Limite clé |
|---|---|---|
| **Cloud Flow automatisé** | Trigger event-driven (email, SharePoint, Teams) | Dépend de la disponibilité du connecteur |
| **Cloud Flow instantané** | Déclenché manuellement ou via bouton Teams/mobile | Nécessite une interaction humaine |
| **Cloud Flow planifié** | Batch quotidien/hebdomadaire, rapports récurrents | Pas de réactivité aux événements |
| **Desktop Flow (RPA)** | Applications sans API (ERP legacy, interfaces Windows) | Machine cible doit être active + Power Automate Desktop installé |
| **Business Process Flow** | Guidage étape par étape (onboarding, validation multi-niveaux) | Uniquement avec Dataverse |

### 3. Configurer les connecteurs

**Connecteurs standard courants** : SharePoint, Outlook, Teams, Excel Online, Forms, Planner, OneDrive, Dataverse.

**Connecteur personnalisé** (API interne ou tierce non couverte) :

```yaml
# Exemple de définition OpenAPI minimale pour connecteur custom
swagger: "2.0"   # Power Automate attend du OpenAPI 2.0 (Swagger), pas du 3.x
info:
  title: Mon API Interne
  version: "1.0"
host: api.monentreprise.com
basePath: /v1
schemes: [https]
paths:
  /orders/{id}:
    get:
      operationId: GetOrder
      parameters:
        - name: id
          in: path
          required: true
          type: string
      responses:
        200:
          description: OK
```

Importer via **Data > Custom connectors > New custom connector > Import an OpenAPI file**.

**Authentification** : préférer OAuth 2.0 ou API Key stockée dans un connecteur custom plutôt qu'un mot de passe hardcodé dans une action HTTP.

### 4. Construire la logique du flow

**Structures de contrôle essentielles** :

```
Condition          → branchement binaire (if/else)
Switch             → branchement sur valeur (évite les Condition imbriqués)
Apply to each      → itération sur tableau
Do until           → boucle conditionnelle (max 60 itérations par défaut)
Parallel branch    → actions concurrentes (gain de temps si indépendantes)
Scope              → regroupement logique + Try/Catch
```

**Déclarer les variables en tête de flow** (toutes en bloc, avant toute logique) :

```
Initialize variable — Name: varErrorMessage  Type: String   Value: ""
Initialize variable — Name: varCounter       Type: Integer  Value: 0
Initialize variable — Name: varItems         Type: Array    Value: []
```

**Conseil** : utiliser `Compose` pour stocker des expressions complexes et les réutiliser par `outputs('Compose_NomEtape')` — évite la duplication.

### 5. Maîtriser les expressions

Fonctions indispensables (syntaxe copiable) :

```
# Date/heure
formatDateTime(utcNow(), 'yyyy-MM-dd')
addDays(utcNow(), -7)
convertTimeZone(utcNow(), 'UTC', 'Romance Standard Time')

# Chaînes
concat(triggerBody()?['subject'], ' — traité')
replace(body('Get_item')?['Title'], ' ', '_')
toLower(trim(variables('varInput')))
split(body('Action')?['emails'], ';')

# Collections
first(body('Get_items')?['value'])
length(body('Get_items')?['value'])
join(variables('varItems'), ', ')
contains(body('Action')?['tags'], 'urgent')

# Conditions inline
if(equals(body('Action')?['status'], 'active'), 'Actif', 'Inactif')
coalesce(triggerBody()?['optionalField'], 'valeur_defaut')

# HTTP / JSON
json(body('HTTP_Call'))
string(variables('varCounter'))
base64(concat(variables('user'), ':', variables('password')))
```

**Accès aux propriétés dynamiques** : utiliser `?['champ']` (null-safe) plutôt que `['champ']` pour éviter les erreurs si le champ est absent.

### 6. Gérer les erreurs (pattern Try/Catch)

Structure recommandée :

```
[Scope] TRY
  ├── Action 1
  ├── Action 2
  └── Action N

[Scope] CATCH
  Configure run after: TRY → has failed / has timed out / has been skipped
  ├── Compose — ErrorDetails:
  │     (après un « Filter array » : From = result('Scope_TRY'), condition = item()?['status'] égal à Failed)
  │     concat('Erreur: ', first(body('Filter_array'))?['name'], ' — ', string(first(body('Filter_array'))?['error']))
  ├── Send email — notif à l'équipe
  └── Terminate — Status: Failed, Message: outputs('Compose_ErrorDetails')
```

`result('Scope_TRY')` liste toutes les actions du scope dans l'ordre : l'élément `[0]` est la première action, rarement celle qui a échoué, d'où le filtre.

**Politique de retry** sur chaque action HTTP/connecteur :
- **Default** : intervalles exponentiels, jusqu'à 2 retries (licences Free, Microsoft 365, Plan 1) ou 12 (Premium, Process)
- **Fixed** : utile pour les APIs avec rate-limiting strict (ex: toutes les 60 s)
- **None** : actions **non** idempotentes, où un double appel serait problématique (paiement, création, envoi)

### 7. Tester et déboguer

1. **Test manuel** : déclencher depuis le portail, vérifier chaque entrée/sortie dans l'historique d'exécution (icône "..." > Run history).
2. **Lire la définition** : "Peek code" affiche le JSON d'une action (il ne valide rien) ; pour tester une expression, la mettre dans un `Compose` et lancer le flow.
3. **Compose de debug** : ajouter temporairement un `Compose` avec `outputs()` pour inspecter un objet complet.
4. **Données de test réalistes** : inclure champs vides, caractères spéciaux (`&`, `<`, `"`), tableaux vides, valeurs null.
5. **Vérifier les [limites](https://learn.microsoft.com/en-us/power-automate/limits-and-config)** : 30 jours d'historique et de durée d'exécution (une approbation en attente expire alors), 120 s par appel HTTP synchrone. Un flow qui échoue en continu pendant 14 jours est désactivé ; un flow non déclenché pendant 90 jours peut l'être aussi (sauf licence Premium ou Process).

### 8. Déployer entre environnements

Toujours passer par les **Solutions** (pas les flows standalone) :

```
make.powerautomate.com (dans l'environnement de développement)
  └── Solutions > New solution
        ├── Add existing > Cloud flows
        ├── Add existing > Custom connectors
        └── Add existing > Connection references  ← clé pour les connexions env-spécifiques
```

Export/import entre environnements :

```bash
# Via Power Platform CLI (pac). --managed est un simple interrupteur : l'omettre = non managée
pac solution export --name MonSolution --path ./src/MonSolution.zip               # non managée, pour Git
pac solution export --name MonSolution --path ./MonSolution_managed.zip --managed # pour test et prod
pac solution create-settings --solution-zip ./MonSolution_managed.zip --settings-file ./prod.json
pac solution import --path ./MonSolution_managed.zip --environment <id-env-prod> --settings-file ./prod.json
```

Les **Connection References** permettent de pointer vers des connexions différentes par environnement sans modifier le flow.

---

## Anti-patterns / Pièges

| Piège | Impact | Correction |
|---|---|---|
| `Apply to each` imbriqués sur grands volumes | Quota d'actions épuisé, throttling ; 5 000 éléments au plus par boucle (100 000 en Premium) | Requêtes OData filtrées côté source ; traitement par batch |
| Modifier un flow directement en production | Pas de rollback possible | Solutions + pipeline ALM (GitHub Actions / Azure DevOps) |
| Stocker des credentials dans `Compose` ou des commentaires | Fuite de secrets dans l'historique | Connecteur custom avec API Key, Azure Key Vault via HTTP |
| Ignorer `Configure run after` | Échecs silencieux, données corrompues | Toujours configurer le CATCH sur chaque scope critique |
| Utiliser `Get items` sans filtre OData | 100 éléments renvoyés par défaut, le reste est ignoré sans erreur ; échec au-delà du seuil de 5 000 éléments d'une liste SharePoint | Filtre `Status eq 'Pending'` sur une colonne indexée + pagination activée |
| Trigger "When an item is created or modified" en boucle | Infinite loop si le flow modifie le même item | Trigger condition sur une colonne `FlowProcessed` ou sur `Modified by` (évaluée avant le lancement, donc sans consommer d'exécution) |

## Bonnes pratiques 2026

- **Nommer toutes les actions** (jamais laisser "Send an email (V2)") — l'historique et les expressions `outputs('NomAction')` en dépendent.
- **Politiques de données (DLP)** : à définir dans le Power Platform Admin Center pour tous les environnements. Les Managed Environments ajoutent partage limité, pipelines et solution checker, mais exigent une licence Premium pour les utilisateurs.
- **Documenter dans les descriptions** de chaque action — le champ "Note" est consultable sans ouvrir le flow.
- **Vérifier la licence avant de construire** : l'action HTTP et les connecteurs personnalisés sont eux-mêmes Premium, ils n'évitent donc pas cette licence. Avec une licence Microsoft 365 seule, rester sur les connecteurs standard (ex. « Send an HTTP request to SharePoint »).
- **Masquer les secrets** : activer *Secure inputs* et *Secure outputs* sur les actions qui manipulent un mot de passe ou un token, sinon ils sont lisibles dans l'historique.
- **Activer le journal d'audit** (Microsoft Purview) pour les flows manipulant des données sensibles.
- **Versionner les solutions** avec semantic versioning (1.0.0 → 1.1.0) avant chaque déploiement en production.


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
