---
name: devops-github-actions-expert
description: Maîtrise de GitHub Actions — workflows CI/CD, actions custom, matrix builds, secrets, environments et reusable workflows. Se déclenche avec "GitHub Actions", "workflow GitHub", "actions", "CI/CD GitHub", ".github/workflows". Also triggers on "GitHub Actions workflow", "CI on GitHub".
---

# GitHub Actions Expert

## Workflow

1. **Analyser le pipeline requis** — Identifier les étapes (build, test, lint, SAST, déploiement), les triggers adaptés et les branches concernées.

   | Trigger | Quand l'utiliser |
   |---------|-----------------|
   | `push` sur `main` | CI post-merge, déploiement continu |
   | `pull_request` | Validation avant merge, checks obligatoires |
   | `schedule` | Jobs de maintenance, audit de sécurité nocturne |
   | `workflow_dispatch` | Déploiement manuel avec paramètres |
   | `release` (published) | Publication de packages, binaires |

2. **Structurer le YAML** — Organiser les jobs avec dépendances explicites et conditions.

   ```yaml
   name: CI
   on:
     push:
       branches: [main]
     pull_request:
       branches: [main]
   permissions:           # Principe du moindre privilège global
     contents: read
   jobs:
     build:
       runs-on: ubuntu-latest
       permissions:
         contents: read
       steps:
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1
         - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce  # v7.2.0
           with:
             node-version: '24'
             cache: 'npm'
         - run: npm ci
         - run: npm run build
     test:
       needs: build
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1
         - run: npm ci && npm test
   ```

3. **Configurer les matrix builds** — Tester plusieurs environnements sans duplication.

   ```yaml
   strategy:
     fail-fast: false        # Ne pas annuler les autres axes si un échoue
     matrix:
       node: ['22', '24']
       os: [ubuntu-latest, windows-latest]
       include:
         - node: '24'
           os: ubuntu-latest
           coverage: true     # Variable custom pour un axe précis
       exclude:
         - node: '22'
           os: windows-latest
   runs-on: ${{ matrix.os }}
   steps:
     - if: matrix.coverage
       run: npm run test:coverage
   ```

4. **Gérer les secrets et variables** — À nom égal, le niveau le plus précis l'emporte : Environment, puis Repository, puis Organization.

   ```yaml
   env:
     API_BASE_URL: ${{ vars.API_BASE_URL }}      # Variable non-sensible (jamais une URL avec mot de passe)
   steps:
     - name: Deploy
       env:
         API_KEY: ${{ secrets.PROD_API_KEY }}    # Secret injecté en env, jamais en arg CLI
       run: ./deploy.sh
   ```

   **OIDC (recommandé sur AWS/Azure/GCP)** — supprime les secrets statiques cloud :
   ```yaml
   permissions:
     id-token: write
     contents: read
   steps:
     - uses: aws-actions/configure-aws-credentials@789683517d297d8e6dae7a179e3ab5483a61a739  # v6.3.3
       with:
         role-to-assume: arn:aws:iam::123456789012:role/GitHubActions
         aws-region: eu-west-1
   ```

5. **Cacher les dépendances** — Impact direct sur la durée du pipeline.

   ```yaml
   - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce  # v7.2.0
     with:
       node-version: '24'
       cache: 'npm'           # Gère le cache automatiquement (préférer cette option)
   # Ou cache manuel pour des cas custom :
   - uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9  # v6.1.0
     with:
       path: ~/.m2/repository
       key: ${{ runner.os }}-maven-${{ hashFiles('**/pom.xml') }}
       restore-keys: |
         ${{ runner.os }}-maven-
   ```

6. **Créer des reusable workflows** — Extraire les patterns communs dès qu'ils se répètent.

   ```yaml
   # .github/workflows/reusable-deploy.yml
   on:
     workflow_call:
       inputs:
         environment:
           required: true
           type: string
       secrets:
         DEPLOY_TOKEN:
           required: true
   jobs:
     deploy:
       runs-on: ubuntu-latest
       environment: ${{ inputs.environment }}
       steps:
         - run: echo "Deploying to ${{ inputs.environment }}"
   ```

   Appel depuis un autre workflow :
   ```yaml
   jobs:
     deploy-prod:
       uses: my-org/.github/.github/workflows/reusable-deploy.yml@main
       with:
         environment: production
       secrets:
         DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}
   ```

7. **Sécuriser le pipeline** — Checklist obligatoire.

   ```yaml
   jobs:
     build:
       runs-on: ubuntu-latest
       permissions:            # Nécessaires pour attester la provenance du build
         contents: read
         id-token: write
         attestations: write
       steps:
         # Épingler sur SHA (jamais sur tag mutable)
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1
         - run: ./build.sh     # produit dist/app.tar.gz
         - uses: actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6  # v4.2.2
           with:
             subject-path: dist/app.tar.gz
   ```

8. **Optimiser les temps d'exécution** — Techniques d'accélération.

   ```yaml
   # Skip jobs si les fichiers concernés n'ont pas changé
   - uses: dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d  # v4.0.3
     id: changes
     with:
       filters: |
         backend:
           - 'src/**'
   - if: steps.changes.outputs.backend == 'true'
     run: npm run test:backend

   # Partager des artifacts entre jobs
   - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9  # v7.0.2
     with:
       name: dist
       path: dist/
       retention-days: 1
   ```

## Anti-patterns et pièges

| Anti-pattern | Risque | Correction |
|---|---|---|
| `uses: actions/checkout@v7` (tag mutable) | Supply chain attack | Épingler sur le SHA du commit |
| `permissions: write-all` global | Élévation de privilèges | Déclarer seulement les permissions nécessaires par job |
| Secrets affichés dans les `run` | Fuite dans les logs | Injecter via `env:` jamais via `${{ secrets.X }}` dans les commandes shell |
| `continue-on-error: true` sans logging | Masquer des défaillances silencieuses | Utiliser avec un step de reporting explicite |
| Pas de `timeout-minutes` | Job bloqué indéfiniment = facture | Toujours fixer un timeout (par défaut GitHub : 6h) |
| Stocker des credentials dans les variables (vars) | Exposition accidentelle | Vars = config publique, secrets = credentials |
| Concurrence non gérée sur déploiements | Double déploiement | Utiliser `concurrency` avec `cancel-in-progress: false` (un déploiement interrompu laisse un état partiel ; `true` convient à la CI) |

```yaml
# Gestion de la concurrence pour les déploiements
concurrency:
  group: deploy-production       # un seul déploiement à la fois, quelle que soit la branche
  cancel-in-progress: false      # laisser finir celui en cours
```

## Bonnes pratiques 2026

- **Dependabot pour les actions** — Ajouter `.github/dependabot.yml` pour maintenir les SHA à jour automatiquement :
  ```yaml
  version: 2
  updates:
    - package-ecosystem: "github-actions"
      directory: "/"
      schedule:
        interval: "weekly"
  ```
- **Required status checks** — Protéger `main` : activer les branch protection rules avec au moins un check CI obligatoire et `Require branches to be up to date`.
- **Environments de déploiement** — Toujours utiliser un Environment GitHub (`Settings > Environments`) avec reviewers pour la production ; les secrets d'environnement écrasent les secrets repo.
- **Self-hosted runners** — Isoler dans des VMs éphémères (ou containers) ; ne pas les utiliser sur des repos publics : n'importe qui peut ouvrir une PR depuis un fork, et une condition `if` dans le workflow ne protège pas, la PR peut la retirer.
- **Audit des logs** — Activer `ACTIONS_STEP_DEBUG` et `ACTIONS_RUNNER_DEBUG` en secrets (valeur `true`) pour le debugging ; les désactiver en production.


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
