---
name: prompt-translator
description: Adapte un prompt d'un modèle/plateforme à un autre en préservant l'intention. À utiliser pour porter un prompt de ChatGPT vers Claude, de Midjourney vers GPT Image, ou entre modèles. Se déclenche aussi avec "adapter pour Claude", "convertir de GPT", "porter ce prompt", "prompt Midjourney", ou toute traduction de prompt entre modèles. Also triggers on "adapt a prompt to another model", "port a prompt", "same prompt for GPT and Claude".
---

# Prompt Translator

## Workflow de traduction en 5 étapes

### Étape 1 — Collecte des infos

Demander si absent :
- **Modèle source** (ex. `gpt-4o`, `claude-sonnet-5-6`, `midjourney v7`, `gemini-3.8-flash`)
- **Modèle cible** (ex. `claude-opus-5-6`, `gpt-6.2-sol`, `gpt-image-2.5-sunburst`) — vérifier qu'il est encore servi, et refuser de porter vers un modèle arrêté
- **Prompt original complet** — system prompt + user message séparés si applicable
- **Contexte d'usage** (API directe, playground, intégration applicative)

---

### Étape 2 — Diagnostic des différences critiques

Analyser selon la paire source→cible :

| Dimension | GPT (5 et suivants) | Claude | Gemini (3 et suivants) | Modèles d'image |
|---|---|---|---|---|
| Structure préférée | Titres Markdown ou balises XML | Balises XML `<role>`, `<context>`, `<instructions>` | Balises XML ou Markdown, un seul style par prompt | Phrase descriptive ; paramètres inline chez Midjourney (`--ar`) |
| System prompt | `instructions=` (Responses API) ou message `system`/`developer` | `system=` param séparé | `system_instruction` | N/A |
| Few-shot | D'abord sans exemple, en ajouter si un critère manque | `<examples>` XML ou messages alternés | Recommandé, format identique entre exemples | Images de référence |
| Contexte maximal | ~1M tokens | 1M tokens | 1M tokens | 77 tokens par encodeur CLIP (Stable Diffusion) ; bien plus pour les autres |
| Raisonnement | Intégré, réglé par `reasoning.effort` | Intégré, réglé par `output_config.effort` | Intégré | N/A |
| `temperature`, `top_p` | À omettre si le modèle impose la valeur par défaut | Refusés (erreur 400) | Dépréciés, ignorés ou refusés | N/A |

Contexte et paramètres au 01/01/2027 — à revérifier dans la documentation de chaque fournisseur.

---

### Étape 3 — Règles de traduction par cas

#### GPT → Claude
```
# Avant (GPT)
system: "You are a helpful assistant. Be concise."
user: "Summarize: {{text}}"

# Après (Claude)
system: "Vous êtes un assistant expert en synthèse. Répondez en moins de 150 mots, en français."
user: "<text>{{text}}</text>\n\nRésumez le texte ci-dessus."
```
- Le prompt système passe par le paramètre `system=` de l'API, pas dans une balise `<system>` du message
- Remplacer les instructions implicites par des contraintes XML explicites
- Séparer `role`, `context`, `task`, `output_format` en balises distinctes
- Supprimer les tournures "You must never…" → préférer "Faites X" (positif)
- `temperature` : à retirer, les modèles Claude actuels la refusent (erreur 400). Remplacer par une consigne de ton, ou une sortie structurée
- « Think step by step », bloc `<thinking>` demandé dans la réponse : à retirer, le raisonnement est intégré. Le faire réécrire dans la réponse coûte des tokens et peut être refusé
- Début de réponse pré-rempli (dernier message `assistant`) : refusé par les modèles Claude actuels (erreur 400) → sortie structurée (`output_config.format`)

#### Claude → GPT
```
# Avant (Claude XML)
<instructions>Liste les 3 points clés. Format JSON.</instructions>
<text>{{text}}</text>

# Après (GPT)
system: "Tu es un assistant analytique. Réponds toujours en JSON valide."
user: "Liste les 3 points clés du texte suivant :\n\n{{text}}\n\nFormat attendu : {\"points\":[...]}"
```
- Les balises XML peuvent rester : OpenAI recommande titres ou balises XML pour séparer consignes et données. Les aplatir est un choix de style
- Déplacer le format de sortie dans le message user ou en fin de system
- Si JSON requis, l'imposer par l'API avec un schéma : `text.format` de type `json_schema` (Responses API) ou `response_format` de type `json_schema` (Chat Completions)

#### Midjourney → GPT Image (OpenAI)
DALL-E 2 et DALL-E 3 sont arrêtés dans l'API depuis le 12 mai 2026 : viser `gpt-image-2.5-sunburst` (précision) ou `gpt-image-2.5-flare` (rapidité).
```
# Avant (Midjourney)
/imagine a futuristic city at dusk, cyberpunk, neon lights, rainy streets --ar 16:9 --style raw --v 7

# Après (GPT Image)
prompt: "A wide-angle photorealistic render of a futuristic cyberpunk city at dusk.
Neon lights reflect on rain-slicked streets. No text, no watermark.
Style: cinematic, high contrast, volumetric fog."
size: "1536x864"
quality: "high"
```
- Traduire `--ar` → paramètre `size` (largeur et hauteur multiples de 16, ratio entre 1:3 et 3:1), pas une phrase dans le prompt
- `--style raw` / `--raw` → "photorealistic", "natural lighting, no stylization"
- `--v` → aucun équivalent, à supprimer
- `--no X` → décrire l'exclusion dans le prompt ("no X")

#### Midjourney → Stable Diffusion / Flux
```
# Avant
/imagine portrait of a samurai, bokeh, 85mm lens --ar 2:3 --style raw

# Après — Stable Diffusion (positive + negative)
positive: "portrait of a samurai, bokeh background, 85mm lens, photorealistic, sharp focus"
negative: "blurry, cartoon, anime, watermark, low quality, deformed hands"
width x height: 832x1216

# Après — Flux (pas de prompt négatif)
prompt: "Photorealistic portrait of a samurai, 85mm lens, soft bokeh background, crisp focus, natural hands"
width x height: 832x1216
```
- Le ratio se règle par les dimensions de l'image, jamais dans le texte du prompt
- **Stable Diffusion** : prompt négatif utile ; sampler si connu (`DPM++ 2M Karras`, `Euler a`) ; `masterpiece, best quality` ne sert que sur les modèles SD 1.5 / SDXL entraînés avec ces étiquettes
- **Flux** : les prompts négatifs ne sont pas pris en charge (FLUX.2 pro et max) ; décrire ce qu'on veut ("sharp focus" au lieu de "not blurry"), en phrases naturelles

---

### Étape 4 — Livraison du prompt traduit

Fournir :
1. **Prompt final copier-coller** (code block, sans explication mélangée)
2. **Paramètres API** si applicable (effort de raisonnement, max_tokens, format de sortie structurée)

Exemple de bloc livrable :
```python
# Claude API
response = client.messages.create(
    model="claude-opus-5-6",
    max_tokens=16000,
    system="Vous êtes un expert en synthèse.",
    messages=[{"role": "user", "content": f"<text>{text}</text>\n\nRésumez le texte ci-dessus."}]
)
```

---

### Étape 5 — Notes de migration

Signaler systématiquement :
- **Fonctionnalités perdues** (ex. prompt négatif Stable Diffusion → absent de Flux ; génération d'image GPT → Claude n'en produit pas, mais il lit les images)
- **Fonctionnalités gagnées** (ex. contexte 1M de Claude face aux 128k de GPT-4o)
- **Comportements différents** : ton par défaut, verbosité, format JSON natif
- **Paramètres à ajuster** : effort de raisonnement, longueur maximale ; `top_p` et `temperature` à retirer le plus souvent ; seeds image
- **Tests recommandés** : 3 à 5 inputs représentatifs avant de valider la migration

---

## Garde-fous & anti-patterns

| Anti-pattern | Problème | Correctif |
|---|---|---|
| Copier-coller le prompt sans adaptation | Format inadapté, résultats dégradés | Toujours appliquer les règles de structure cible |
| Traduire `--ar` par rien | Format par défaut, souvent carré | Régler la taille par paramètre (`size`, ou largeur × hauteur) |
| Envoyer un prompt négatif à Flux | Ignoré, ou erreur d'API | Reformuler en positif |
| Omettre le prompt négatif pour Stable Diffusion | Artefacts visuels fréquents | Prompt négatif explicite |
| Ignorer la limite de CLIP (Stable Diffusion) | Prompt tronqué silencieusement à 77 tokens | Essentiel en tête de prompt, tester le token count |
| `system` vide pour Claude | Comportement générique, pas de persona | Toujours renseigner `system=` |
| Recopier `temperature` d'un modèle à l'autre | Erreur 400 (Claude), paramètre ignoré ou refusé (Gemini récent) | La retirer, guider par la consigne et l'effort |

---

## Paires de traduction courantes (au 01/01/2027)

`gpt-4o`, `gpt-4o-mini` et `gpt-4.1` s'arrêtent le 14 janvier 2027 ; Gemini 2.0 et 2.5 (Pro, Flash) ont passé leur date d'arrêt et Gemini 1.5 n'est plus au catalogue. Ce sont des sources à migrer, pas des cibles.

| Source | Cible | Effort | Notes |
|---|---|---|---|
| GPT-4o / GPT-4.1 | GPT-6 (Luna, Terra, Sol) | Faible | Retirer `temperature` et « step by step », régler `reasoning.effort` |
| GPT-4o | Claude Opus/Sonnet | Faible | Structurer en XML, retirer `temperature` |
| Claude 5.x | GPT-6 | Faible | XML conservable, adapter le format de sortie |
| Midjourney v7/v8 | GPT Image 2.5 | Moyen | Perte des paramètres fins de style |
| Midjourney v7/v8 | Stable Diffusion 3.5 | Moyen | Ajouter un prompt négatif |
| Midjourney v7/v8 | Flux | Moyen | Phrases naturelles, sans prompt négatif |
| GPT-4o | Gemini 3.x / 4 | Faible | Adapter `system` → `system_instruction` |
| Gemini | Claude | Faible | Ajouter XML, séparer system/user |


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
