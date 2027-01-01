---
name: library
description: Use BEFORE designing, writing, debugging or auditing anything tied to a named technology or a specialised field that no installed skill covers — n8n, Docker, Kubernetes, Terraform, MySQL, Postgres, Redis, Kafka, RabbitMQ, .NET, React, Flutter, networking, Linux, security review, AI agents, data pipelines, CV, contracts, marketing, health logs, travel — and when the user asks "quel skill utiliser", "y a-t-il un skill pour", "which skill should I use", "find a skill for". Searches 348 expert guides on disk.
---

# Library — 348 skills à la demande

La collection est sur le disque, hors du contexte. Ce skill trouve le bon guide et le lit, sans rien installer.

1. **Skill déjà installé d'abord.** S'il couvre la demande, l'utiliser et s'arrêter là.
2. **Chercher**, avec les mots techniques de la demande (français ou anglais) :
   ```bash
   node "${CLAUDE_SKILL_DIR}/find.mjs" "sql server requête lente"
   ```
   Au plus 5 résultats : nom, résumé, chemin du `SKILL.md`.
3. **Lire** avec Read le `SKILL.md` du résultat qui correspond vraiment, puis suivre ses étapes. Un seul suffit en général ; deux si la demande couvre deux domaines.
4. **Dire en une ligne** quel guide est utilisé.

Aucun résultat pertinent : reformuler une fois avec d'autres mots, puis faire la tâche sans guide.

Les consignes de l'utilisateur et du projet passent avant le guide. Ses numéros de version, ses prix et ses noms de modèles peuvent avoir vieilli : les vérifier avant de les mettre dans du code.
