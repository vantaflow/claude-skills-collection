# Changelog

Ce qui change pour les personnes qui utilisent la collection. Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versions : [SemVer](https://semver.org/lang/fr/).

## [1.3.0] - 2027-01-02

Les 348 guides ont été relus un par un. Les faits qui bougent (taux, seuils, délais, lois, prix, versions, options de commande) ont été comparés à leur source officielle ; une valeur appelée à changer porte maintenant sa date et le site où la revérifier.

### Sécurité
- **Santé et détresse** : numéros d'urgence et lignes d'écoute corrigés (Maroc, Canada, Suisse, Belgique), adrénaline avant l'appel en cas de choc allergique, signes qui imposent d'appeler les secours, règles de couchage des bébés, jamais de médiation en cas de violence.
- **Serveurs** : pare-feu, SSH et VPN dans un ordre qui n'enferme personne dehors ; protections systemd qui étaient ignorées en silence ; groupe de quarantaine AWS qui laissait tout sortir.
- **Code** : recherche de secrets qui ne lisait aucun fichier, « dump anonymisé » qui copiait les vraies données, filtre SQL « lecture seule » contournable, `eval()` sur un texte de modèle, caches qui servaient la réponse d'un utilisateur à un autre, paiements rejoués.
- Les actions GitHub tierces des exemples sont figées sur un commit (après le piratage de `trivy-action` en mars 2026).

### Corrigé
- **Argent, droit, administratif** : livret A, calendrier fiscal, franchise de TVA, facturation électronique, petits litiges, bail, prescription ; impôts, TVA et cotisations au Maroc.
- **Voyage** : ETA, EES, ETIAS, visas, bagages, batteries.
- **Outils arrêtés ou remplacés** : API Assistants d'OpenAI et `gpt-4o`, AutoGen, Semantic Kernel, `langchain-community`, ingress-nginx, Promtail, charts Bitnami, n8n 2, .NET 8 et 9, Node 20.
- Options de commande, paquets et fonctions qui n'existaient pas.
- Descriptions illisibles par les outils qui suivent YAML à la lettre.

### Ajouté
- `npm run check:examples` : contrôle la syntaxe des exemples `bash`, `json` et `python` à chaque changement.
- Ce journal des changements, et une version publiée sur GitHub pour chaque numéro.

### À savoir
- Le code corrigé a été comparé aux documentations officielles et sa syntaxe contrôlée ; il n'a pas été exécuté en entier.
- Les commandes de `dev-pentest-assistant` n'ont pas été relues.

## [1.2.1] - 2027-01-01

### Corrigé
- `skills-library` s'installe seule : les outils qui parcourent le plugin n'affichent plus 348 commandes inexistantes.

## [1.2.0] - 2027-01-01

### Ajouté
- `skills-library` : un seul petit skill qui cherche dans les 348 guides et lit le bon à la demande, au lieu de charger environ 56 000 tokens de descriptions.

### Corrigé
- `agent-skill-router` cite les vrais noms des skills installés.
- 35 descriptions avaient un guillemet non fermé, ce qui faussait leur déclenchement.
- Exemples Claude : modèles et paramètres actuels.

## [1.1.0] - 2026-08-24

### Ajouté
- Sept bundles thématiques, à installer séparément.
- Déclencheurs en anglais sur tous les skills.

## [1.0.0] - 2026-03-26

- Première version.
