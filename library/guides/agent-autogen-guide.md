---
name: agent-autogen-guide
description: Agents conversationnels AutoGen (archivé par Microsoft) — maintenir du code existant avec AG2 Classic (group chats, agents spécialisés, exécution de code) ou migrer vers Microsoft Agent Framework. Se déclenche avec "AutoGen", "Microsoft AutoGen", "autogen agent", "group chat agent", "ConversableAgent", "AssistantAgent", "UserProxyAgent", "coding agent", "agents qui conversent". Also triggers on "migrate from AutoGen", "AutoGen agents", "group chat agents", "conversable agent".
---

# AutoGen Guide — Agents Conversationnels Microsoft

> **État du projet (au 01/01/2027 — à revérifier sur [github.com/microsoft/autogen](https://github.com/microsoft/autogen))** : Microsoft a **archivé AutoGen** — plus aucun correctif, même de sécurité. Trois suites possibles :
> - **Nouveau projet** → **Microsoft Agent Framework** (`agent-framework`), successeur officiel : étape 8.
> - **Code existant `import autogen`** (`ConversableAgent`, `GroupChat`…) → **AG2 Classic** (`pip install autogen`), correctifs de sécurité et critiques seulement. Les étapes 2 à 7 décrivent cette API.
> - **Code `autogen_agentchat`** (v0.4+) → à migrer : [guide officiel](https://learn.microsoft.com/en-us/agent-framework/migration-guide/from-autogen/).
>
> AG2 1.x (`pip install ag2`, `import ag2`) est encore un autre framework, incompatible avec les deux API.

## Quand utiliser AutoGen

| Cas d'usage | AutoGen adapté ? |
|---|---|
| Résolution itérative de code (écrire → tester → corriger) | Oui — c'est le point fort |
| Workflow multi-agents avec rôles spécialisés (PM, Dev, Reviewer) | Oui |
| Pipeline linéaire simple sans feedback loop | Non — préférer LangChain Chains ou CrewAI |
| RAG statique sans agent qui décide | Non — préférer LlamaIndex |
| Orchestration déterministe sans LLM entre les étapes | Non — préférer Temporal ou Prefect |

**Critère de décision clé :** AutoGen brille quand les agents doivent *débattre, itérer et se corriger mutuellement*. Si le flow est linéaire et prévisible, c'est sur-dimensionné.

---

## Workflow en étapes

### 1. Installation

```bash
# Nouveau projet : Microsoft Agent Framework
pip install agent-framework

# Code existant `import autogen` : AG2 Classic
pip install "autogen[openai,docker]"
```

Vérifier AG2 Classic : `python -c "import autogen; print(autogen.__version__)"`

Ne pas repartir de `pyautogen==0.2.x`, `autogen-agentchat` ou `autogenstudio` : ces paquets ne reçoivent plus de correctifs.

---

### 2. Configuration du LLM

```python
import os

# Option 1 : dict inline
config_list = [
    {"model": "gpt-6.2-sol", "api_key": os.environ["OPENAI_API_KEY"]},
    {"model": "gpt-6-luna",  "api_key": os.environ["OPENAI_API_KEY"]},  # fallback
]

# Option 2 : depuis fichier JSON (recommandé pour multi-env)
# config_list = autogen.config_list_from_json("OAI_CONFIG_LIST")

llm_config = {
    "config_list": config_list,
    "cache_seed": None,  # None en prod, un entier (42) en dev pour reproductibilité
    "timeout": 120,
}
```

`gpt-4o` et `gpt-4o-mini` sont arrêtés par OpenAI le 14/01/2027 ([calendrier](https://developers.openai.com/api/docs/deprecations)). Les modèles de raisonnement peuvent refuser `temperature` : ne pas l'envoyer.

**Azure OpenAI (API v1, sans `api_version`) :**
```python
config_list = [{
    "model": "<nom-du-déploiement>",
    "api_key": os.environ["AZURE_OPENAI_KEY"],
    "base_url": "https://<resource>.openai.azure.com/openai/v1/",
}]
```

---

### 3. Agents de base — choisir le bon type

| Type | LLM | Exécute du code | Usage typique |
|---|---|---|---|
| `AssistantAgent` | Oui | Non | Génération de code, raisonnement, synthèse |
| `UserProxyAgent` | Optionnel | Oui | Exécution de code, point d'entrée humain |
| `ConversableAgent` | Configurable | Configurable | Classe de base — hériter pour cas custom |

```python
import autogen

assistant = autogen.AssistantAgent(
    name="assistant",
    system_message=(
        "Expert Python. Écris du code pour résoudre le problème. "
        "Vérifie les résultats. Dis TERMINATE quand terminé."
    ),
    llm_config=llm_config,
)

user_proxy = autogen.UserProxyAgent(
    name="user_proxy",
    human_input_mode="NEVER",             # "ALWAYS" | "NEVER" | "TERMINATE"
    max_consecutive_auto_reply=10,        # filet de sécurité anti-boucle
    is_termination_msg=lambda x: (x.get("content") or "").rstrip().endswith("TERMINATE"),
    code_execution_config=False,          # désactivé ici, voir étape 4 pour l'activer
)
```

---

### 4. Exécution de code — choisir l'executor

```python
from autogen.coding import LocalCommandLineCodeExecutor, DockerCommandLineCodeExecutor

# DEV uniquement — risque sécurité (exécution arbitraire sur la machine hôte)
executor_dev = LocalCommandLineCodeExecutor(
    work_dir="./workspace",
    timeout=60,
)

# PRODUCTION — exécution isolée dans un container Docker
executor_prod = DockerCommandLineCodeExecutor(
    image="python:3.12-slim",
    work_dir="./workspace",
    timeout=120,
)

# Injecter dans UserProxyAgent
user_proxy = autogen.UserProxyAgent(
    name="user_proxy",
    human_input_mode="NEVER",
    code_execution_config={"executor": executor_prod},
)
```

---

### 5. Group Chat — plusieurs agents qui collaborent

```python
groupchat = autogen.GroupChat(
    agents=[user_proxy, agent_a, agent_b, agent_c],
    messages=[],
    max_round=20,
    speaker_selection_method="auto",  # LLM choisit le prochain speaker
    # Optionnel : contraindre les transitions pour un flow déterministe
    allowed_or_disallowed_speaker_transitions={
        user_proxy:  [agent_a],
        agent_a:     [agent_b],
        agent_b:     [agent_c, agent_a],
        agent_c:     [agent_a, user_proxy],
    },
    speaker_transitions_type="allowed",
)

manager = autogen.GroupChatManager(
    groupchat=groupchat,
    llm_config=llm_config,  # le manager a besoin de son propre LLM pour choisir le speaker
)

user_proxy.initiate_chat(manager, message="Construis une API REST sécurisée FastAPI...")
```

**`speaker_selection_method` :**
- `"auto"` — LLM choisit (flexible, coûteux en tokens)
- `"round_robin"` — tour à tour (déterministe, prévisible)
- `"random"` — aléatoire (rarement utile)
- `lambda agents, msgs, groupchat: agents[idx]` — fonction custom

---

### 6. Tool use (function calling)

```python
from autogen import register_function

def search_docs(query: str, top_k: int = 5) -> list[dict]:
    """Recherche dans la base de docs interne."""
    # ... logique de recherche
    return [{"title": "...", "content": "..."}]

register_function(
    search_docs,
    caller=assistant,     # agent LLM qui décide d'appeler l'outil
    executor=user_proxy,  # agent qui exécute réellement la fonction
    name="search_docs",
    description="Recherche des documents internes par requête sémantique.",
)
```

Avec les modèles GPT-6, les appels d'outils passent par la Responses API : ajouter `"api_type": "responses"` à l'entrée du `config_list`.

---

### 7. Nested chats — sous-conversations encapsulées

```python
# Un agent peut déléguer une sous-tâche à une autre paire d'agents
# et récupérer le résultat comme un seul message dans la conversation principale

assistant.register_nested_chats(
    [
        {
            "recipient": critic_agent,
            "message": lambda recipient, messages, sender, config: (
                f"Critique ce code :\n{messages[-1]['content']}"
            ),
            "max_turns": 3,
            "summary_method": "last_msg",
        }
    ],
    trigger=user_proxy,  # déclenché quand user_proxy envoie un message à assistant
)
```

---

### 8. Microsoft Agent Framework — pour tout nouveau projet

```python
import asyncio
from agent_framework import Agent
from agent_framework.openai import OpenAIChatClient  # lit OPENAI_API_KEY
from agent_framework.orchestrations import GroupChatBuilder, GroupChatState

client = OpenAIChatClient(model="gpt-6.2-sol")

writer = Agent(client=client, name="writer",
    instructions="Tu rédiges du contenu clair et concis.")
reviewer = Agent(client=client, name="reviewer",
    instructions="Tu révises et corriges le texte.")

def round_robin(state: GroupChatState) -> str:
    names = list(state.participants.keys())
    return names[state.current_round % len(names)]

workflow = GroupChatBuilder(
    participants=[writer, reviewer],
    selection_func=round_robin,
    termination_condition=lambda conversation: len(conversation) >= 6,  # anti-boucle
).build()

async def main():
    result = await workflow.run("Rédige un README pour une librairie Python de cache Redis.")
    print(result.get_outputs()[-1])

asyncio.run(main())
```

Correspondances depuis AutoGen v0.4+ : `AssistantAgent` → `Agent`, `FunctionTool` → `@tool`, `RoundRobinGroupChat` → `SequentialBuilder` ou `GroupChatBuilder`, `MagenticOneGroupChat` → `MagenticBuilder`.

---

## Exemple complet — Coding Agent

```python
import os
import autogen
from autogen.coding import DockerCommandLineCodeExecutor

config_list = [{"model": "gpt-6.2-sol", "api_key": os.environ["OPENAI_API_KEY"]}]
llm_config = {"config_list": config_list, "cache_seed": None}

assistant = autogen.AssistantAgent(
    name="assistant",
    system_message=(
        "Expert Python. Pour chaque problème : écris le code, "
        "analyse les erreurs d'exécution et corrige. "
        "Dis TERMINATE uniquement quand le résultat est vérifié."
    ),
    llm_config=llm_config,
)

user_proxy = autogen.UserProxyAgent(
    name="user_proxy",
    human_input_mode="NEVER",
    max_consecutive_auto_reply=12,
    is_termination_msg=lambda x: (x.get("content") or "").rstrip().endswith("TERMINATE"),
    code_execution_config={
        "executor": DockerCommandLineCodeExecutor(
            image="python:3.12-slim",
            work_dir="./workspace",
            timeout=90,
        )
    },
)

if __name__ == "__main__":
    result = user_proxy.initiate_chat(
        assistant,
        message=(
            "Télécharge les données AAPL via yfinance pour les 30 derniers jours, "
            "calcule la moyenne mobile 7j et 21j, trace le graphique avec matplotlib, "
            "sauvegarde en PNG et affiche le chemin du fichier."
        ),
    )
```

---

## Garde-fous et anti-patterns

### Pièges fréquents

| Piège | Symptôme | Correctif |
|---|---|---|
| Pas de `is_termination_msg` | Boucle infinie, coûts explosifs | Toujours définir la lambda + mot-clé dans le `system_message` |
| `cache_seed` non-nul en prod | Réponses figées, résultats obsolètes | `cache_seed=None` en production |
| `LocalCommandLineCodeExecutor` en prod | Exécution arbitraire sur le serveur | `DockerCommandLineCodeExecutor` obligatoire |
| `max_round` trop élevé | Conversations qui dérivent, tokens gaspillés | Commencer à 10-15, augmenter au besoin |
| `system_message` vagues | Agents qui s'interrompent, responsabilités floues | 1 rôle = 1 agent, instructions précises sur quand intervenir |
| Trop d'agents dans le GroupChat | Sélection de speaker chaotique, latence | ≤5 agents par GroupChat, décomposer en sous-groupes si nécessaire |
| Oublier le LLM du GroupChatManager | `AttributeError` ou sélection impossible | `GroupChatManager` a toujours son propre `llm_config` |

### Anti-patterns à éviter

- **Ne pas mettre un agent LLM pour chaque micro-tâche** : si une tâche est déterministe (appel API, requête SQL), utiliser un tool ou une fonction Python, pas un agent entier.
- **Ne pas ignorer `chat_result.cost`** : surveiller le coût total via `result.cost` après chaque `initiate_chat`.
- **Ne pas mixer `autogen` (v0.2 / AG2 Classic), `autogen_agentchat` (v0.4+) et `ag2` 1.x dans le même projet** : ces API sont incompatibles, en choisir une.
- **Ne pas exposer `LocalCommandLineCodeExecutor` via une API web publique** : injection de commandes garantie.

### Bonnes pratiques 2026

- Utiliser **Microsoft Agent Framework** pour les nouveaux projets ; planifier la migration de l'existant.
- Activer la **journalisation** des conversations en production (AG2 Classic) : `autogen.runtime_logging.start(logger_type="file", config={"filename": "run.log"})`.
- Tester les agents en isolation avant le GroupChat : `agent.generate_reply(messages=[{"role": "user", "content": "..."}])`.
- Définir des **timeouts réseau** dans `llm_config` (`"timeout": 60`) pour éviter les blocages silencieux.
- Utiliser **`summary_method="reflection_with_llm"`** sur `initiate_chat` pour obtenir un résumé exploitable de la conversation.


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
