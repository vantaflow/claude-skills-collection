---
name: agent-crewai-expert
description: Guide complet pour construire des systèmes multi-agents avec CrewAI. Création d'agents spécialisés, définition de tâches, orchestration de crews et intégration d'outils personnalisés. Se déclenche avec "CrewAI", "crew", "multi-agent CrewAI", "agent CrewAI", "tâche CrewAI", "créer un crew", "équipe d'agents", "orchestration agents", "agents collaboratifs". Also triggers on "CrewAI crew", "build a crew of agents", "CrewAI tasks".
---

# CrewAI Expert — Systèmes Multi-Agents Collaboratifs

## Critères de décision — Quand utiliser CrewAI

| Situation | Recommandation |
|-----------|---------------|
| Tâche décomposable en sous-rôles distincts (chercheur, rédacteur, réviseur…) | ✅ CrewAI |
| Pipeline séquentiel simple (A → B → C) avec LLM unique | ⚠️ LangChain chain suffisante |
| Parallélisme massif ou orchestration conditionnelle complexe | ⚠️ LangGraph ou Temporal |
| Workflow métier avec mémoire partagée entre sessions | ✅ CrewAI + memory |
| Prototype rapide < 1 jour | ✅ CrewAI (API haut niveau) |
| Budget API serré, chaque token compte | ⚠️ Surveiller `usage_metrics`, limiter `max_iter` |

---

## Workflow en étapes

### 1. Installation et structure du projet

```bash
# Python 3.10 à 3.13. CLI officielle (recommandé pour nouveaux projets) : https://docs.astral.sh/uv/
uv tool install crewai
crewai create crew mon_projet --classic   # projet Python/YAML, utilisé dans ce guide
# Sans --classic, la CLI crée un projet JSON (crew.jsonc, agents/*.jsonc)

# Ou en simple bibliothèque
pip install "crewai[tools]"
```

Structure recommandée :
```
mon_projet/
├── src/mon_projet/
│   ├── crew.py          # définition du Crew principal
│   ├── main.py          # point d'entrée (inputs, kickoff)
│   ├── config/
│   │   ├── agents.yaml  # rôles, goals, backstories
│   │   └── tasks.yaml   # descriptions et sorties attendues
│   └── tools/
│       └── custom_tool.py
├── .env                 # OPENAI_API_KEY, SERPER_API_KEY
├── pyproject.toml
└── README.md
```

Variables `.env` minimum :
```
OPENAI_API_KEY=sk-...
OPENAI_MODEL_NAME=gpt-6.2-sol   # gpt-4o et gpt-4o-mini sont arrêtés par OpenAI le 14/01/2027
SERPER_API_KEY=...        # si SerperDevTool
```

---

### 2. Définition des agents

Chaque agent = `role` + `goal` + `backstory` (les trois piliers du comportement).

```python
from crewai import Agent

researcher = Agent(
    role="Analyste Financier Senior",
    goal="Extraire les indicateurs clés de {company} à partir de rapports publics",
    backstory=(
        "Vous êtes analyste financier avec 12 ans d'expérience chez un cabinet de conseil Tier-1. "
        "Expert en lecture de bilans IFRS, vous détectez les signaux faibles que d'autres ignorent. "
        "Vous citez toujours vos sources avec l'URL et la date."
    ),
    llm="gpt-6.2-sol",
    tools=[search_tool, scrape_tool],
    allow_delegation=False,   # évite les délégations involontaires en sequential
    max_iter=5,               # stoppe les boucles runaway
    verbose=True,
)
```

**Paramètres avancés utiles :**

| Paramètre | Valeur par défaut | Usage |
|-----------|------------------|-------|
| `max_iter` | 25 | Limiter en production (5–10) |
| `max_rpm` | None | Throttle appels API de cet agent |
| `allow_delegation` | False | Activer seulement en process hiérarchique |
| `memory` | False | Activer pour cohérence longue session |
| `cache` | True | Désactiver si les outils doivent toujours être rappelés |
| `step_callback` | None | Passer une fonction pour logger chaque action |

---

### 3. Création des outils custom

**Option A — decorator `@tool` (simple, rapide) :**

```python
from crewai.tools import tool

@tool("Calculateur de marge brute")
def calculate_margin(revenue: float, cost: float) -> str:
    """Calcule la marge brute en pourcentage à partir du CA et du coût."""
    if revenue == 0:
        return "Erreur : CA ne peut pas être zéro."
    margin = ((revenue - cost) / revenue) * 100
    return f"Marge brute : {margin:.2f}%"
```

**Option B — classe `BaseTool` (validation Pydantic, gestion d'erreurs robuste) :**

```python
from crewai.tools import BaseTool
from pydantic import BaseModel, Field

class SQLQueryInput(BaseModel):
    query: str = Field(description="Requête SQL SELECT à exécuter")

class SQLTool(BaseTool):
    name: str = "Outil SQL"
    description: str = "Exécute une requête SQL en lecture seule sur la base de données."
    args_schema: type[BaseModel] = SQLQueryInput

    def _run(self, query: str) -> str:
        # connexion + exécution
        return results_as_str
```

**Outils intégrés les plus utiles :**
- `SerperDevTool` — recherche Google
- `ScrapeWebsiteTool` / `SeleniumScrapingTool` — scraping
- `FileReadTool` / `FileWriterTool` — I/O fichiers
- `CSVSearchTool` / `PDFSearchTool` — RAG sur fichiers
- Exécution de code : `CodeInterpreterTool` a été retiré de `crewai-tools` et `allow_code_execution` n'a plus d'effet ; passer par un sandbox dédié (E2B, Modal)

---

### 4. Définition des tâches

```python
from crewai import Task
from pydantic import BaseModel

class AnalysisOutput(BaseModel):
    company: str
    revenue_2024: float
    growth_rate: float
    key_risks: list[str]

analysis_task = Task(
    description=(
        "Analysez les données financières publiques de {company} pour l'exercice 2024. "
        "Cherchez les rapports annuels, communiqués de presse et données Boursorama. "
        "Identifiez le CA, la croissance YoY, et les 3 principaux risques."
    ),
    expected_output=(
        "Un rapport JSON structuré avec : company, revenue_2024 (en M€), "
        "growth_rate (en %), key_risks (liste de 3 phrases max chacune)."
    ),
    agent=researcher,
    output_pydantic=AnalysisOutput,   # force la structure de sortie
    output_file="analysis.json",
)
```

**Chaîner les tâches avec `context` :**

```python
synthesis_task = Task(
    description="Rédigez un executive summary à partir des analyses fournies pour {company}.",
    expected_output="Executive summary de 300 mots max en français.",
    agent=writer,
    context=[analysis_task],    # attend la complétion de analysis_task
)
```

---

### 5. Configuration et exécution du Crew

```python
from crewai import Crew, Process

# Process séquentiel (défaut, déterministe)
crew = Crew(
    agents=[researcher, writer, reviewer],
    tasks=[analysis_task, writing_task, review_task],
    process=Process.sequential,
    verbose=True,
    memory=True,
    embedder={"provider": "openai", "config": {"model_name": "text-embedding-3-large"}},
    max_rpm=20,           # limite globale appels/minute
)

# Exécution standard
result = crew.kickoff(inputs={"company": "Société Générale", "year": "2024"})
print(result.raw)
print(f"Tokens : {crew.usage_metrics}")

# Exécution sur une liste (batch)
results = crew.kickoff_for_each(inputs=[
    {"company": "BNP Paribas"},
    {"company": "Crédit Agricole"},
])

# Exécution asynchrone
import asyncio
result = asyncio.run(crew.kickoff_async(inputs={"company": "AXA"}))
```

**Process hiérarchique — quand le manager délègue dynamiquement :**

```python
hierarchical_crew = Crew(
    agents=[analyst, researcher, writer],  # sans agent dans les Task
    tasks=[task1, task2, task3],           # le manager choisit qui fait quoi
    process=Process.hierarchical,
    manager_llm="gpt-6.2-sol",  # ou manager_agent=Agent(...), à ne pas mettre dans agents
    verbose=True,
)
```

---

### 6. Flows (chaîner plusieurs crews)

`Pipeline` n'existe plus dans CrewAI : utiliser un `Flow`.

```python
from crewai.flow.flow import Flow, listen, start

class ReportFlow(Flow):
    @start()
    def collect(self):
        return data_collection_crew.kickoff(inputs={"topic": self.state["topic"]})

    @listen(collect)
    def analyze(self, collected):   # reçoit la sortie de l'étape précédente
        return analysis_crew.kickoff(inputs={"data": collected.raw})

    @listen(analyze)
    def report(self, analysis):
        return reporting_crew.kickoff(inputs={"analysis": analysis.raw}).raw

result = ReportFlow().kickoff(inputs={"topic": "marché IA 2026"})
```

---

### 7. Monitoring et callbacks

```python
def on_step(step_output):
    print(f"[STEP] {step_output}")

def on_task(task_output):
    print(f"[TASK DONE] {task_output.description[:60]}")

crew = Crew(
    ...,
    step_callback=on_step,
    task_callback=on_task,
)
```

**Intégration Langfuse (tracing en production) :**

```bash
pip install langfuse openinference-instrumentation-crewai
```

```python
# LANGFUSE_SECRET_KEY, LANGFUSE_PUBLIC_KEY et LANGFUSE_BASE_URL dans .env
from langfuse import get_client
from openinference.instrumentation.crewai import CrewAIInstrumentor

langfuse = get_client()
# Pas de détection automatique : instrumenter avant de lancer le crew
CrewAIInstrumentor().instrument(skip_dep_check=True, use_event_listener=True)
```

---

## Exemple complet : pipeline recherche → rédaction → révision

```python
from crewai import Agent, Task, Crew, Process
from crewai_tools import SerperDevTool, ScrapeWebsiteTool

# OPENAI_API_KEY et SERPER_API_KEY viennent de l'environnement (.env), jamais du code

search_tool = SerperDevTool()
scrape_tool = ScrapeWebsiteTool()

researcher = Agent(
    role="Chercheur Expert en IA",
    goal="Trouver des informations précises et récentes sur {topic}",
    backstory=(
        "Chercheur senior spécialisé en IA avec 10 ans d'expérience. "
        "Identifie les sources fiables, cite les URLs, synthétise efficacement."
    ),
    tools=[search_tool, scrape_tool],
    llm="gpt-6.2-sol", max_iter=5, verbose=True,
)

writer = Agent(
    role="Rédacteur Technique",
    goal="Rédiger un article de blog engageant sur {topic}",
    backstory="Rédacteur tech ciblant un public de développeurs. Ton clair, exemples concrets.",
    llm="gpt-6.2-sol", max_iter=3, verbose=True,
)

reviewer = Agent(
    role="Éditeur",
    goal="Vérifier qualité, exactitude et clarté de l'article",
    backstory="Éditeur expérimenté : structure, cohérence technique, engagement.",
    llm="gpt-6-luna", max_iter=3, verbose=True,
)

research_task = Task(
    description=(
        "Recherche approfondie sur {topic}. "
        "5 tendances, acteurs clés, chiffres, cas d'usage. Cite les URLs."
    ),
    expected_output="Rapport structuré : résumé (200 mots), 5 tendances, acteurs, chiffres, URLs.",
    agent=researcher, output_file="research.md",
)

writing_task = Task(
    description="Article de blog 800-1000 mots sur {topic}. Titre, intro, 3-4 H2, conclusion CTA.",
    expected_output="Article Markdown complet entre 800 et 1000 mots.",
    agent=writer, context=[research_task], output_file="draft.md",
)

review_task = Task(
    description="Révise l'article : exactitude, clarté, SEO. Produis la version finale.",
    expected_output="Version finale Markdown + rapport de révision.",
    agent=reviewer, context=[writing_task], output_file="final.md",
)

crew = Crew(
    agents=[researcher, writer, reviewer],
    tasks=[research_task, writing_task, review_task],
    process=Process.sequential,
    verbose=True, memory=True, max_rpm=20,
    embedder={"provider": "openai", "config": {"model_name": "text-embedding-3-large"}},
)

if __name__ == "__main__":
    result = crew.kickoff(inputs={"topic": "Agents IA en 2026"})
    print(result.raw)
    print(f"Tokens : {crew.usage_metrics}")
```

---

## Garde-fous, anti-patterns et pièges

### Anti-patterns fréquents

| Anti-pattern | Problème | Correction |
|---|---|---|
| `backstory` vague ("Tu es un expert") | Résultats génériques | Contexte métier précis, spécialité, style attendu |
| `max_iter` non défini | Boucles infinies, budget explosé | Toujours fixer 5–10 en production |
| `allow_delegation=True` en process sequential | Délégations involontaires qui bloquent | N'activer qu'en hiérarchique avec manager |
| Tâches avec `context` circulaire (A → B → A) | Deadlock silencieux | Vérifier le DAG des dépendances |
| Trop d'agents pour une tâche simple | Coût × latence × hallucinations | 2–3 agents = sweet spot pour 80% des cas |
| `output_pydantic` sans `expected_output` détaillé | L'agent ne sait pas le format attendu | Décrire le format dans `expected_output` + schema Pydantic |
| Memory activée sans nettoyage | Le stockage local (LanceDB) grossit indéfiniment | `crew.reset_memories(command_type="memory")` quand la mémoire n'a pas à survivre au run |
| Outils sans gestion d'erreur | Un 404 plante tout le crew | Wrapper try/except dans `_run()`, retourner un message d'erreur |

### Pièges de déploiement

- **Variables d'environnement manquantes** : CrewAI charge `.env` via `python-dotenv` — vérifier le cwd ou passer `load_dotenv()` explicitement.
- **Versions incompatibles** : `crewai` et `crewai-tools` doivent être compatibles — toujours épingler ensemble dans `pyproject.toml`.
- **Mémoire sur plusieurs machines** : le stockage par défaut (LanceDB) est un dossier local (`CREWAI_STORAGE_DIR`), non partagé entre instances. En production, utiliser `memory=False` ou un backend partagé (`Memory(storage=...)`).
- **Rate limits OpenAI** : `max_rpm` sur le Crew est global mais ne gère pas les retries exponentiels — ajouter un wrapper retry avec `tenacity` si besoin.
- **Coût non anticipé** : un modèle haut de gamme sur un crew de 5 agents × 10 itérations = des centaines de milliers de tokens. Utiliser `gpt-6-luna` pour les agents non-critiques.

---

## Bonnes pratiques 2026

1. **Tester chaque agent seul** avant l'assemblage : `agent.execute_task(task)` pour valider le comportement isolément.
2. **Séparer config et logique** : agents/tasks dans des fichiers YAML (`crewai create crew --classic`) ou JSON (par défaut) pour une gestion propre des prompts.
3. **Tracer en production** : Langfuse ou AgentOps pour capturer chaque step, token et latence — indispensable pour optimiser les coûts.
4. **Pinning des versions** : épingler la version exacte installée (`crewai==1.x.y`, `crewai-tools` au même numéro) dans `pyproject.toml` — l'API change fréquemment entre minor versions.
5. **`output_pydantic` systématique** pour les outputs consommés programmatiquement — évite le parsing fragile du texte libre.
6. **Process `sequential` par défaut** — réserver `hierarchical` aux cas où la délégation dynamique apporte une vraie valeur (tâches imprévisibles, volume variable).
7. **Monitorer `usage_metrics`** après chaque run et logguer dans un CSV ou DB pour tracker la dérive des coûts.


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
