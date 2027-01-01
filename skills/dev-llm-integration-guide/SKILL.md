---
name: dev-llm-integration-guide
description: Intégration de LLMs dans des applications via API. Se déclenche avec "API OpenAI", "Claude API", "intégrer un LLM", "GPT dans mon app", "Ollama", "LLM local", "streaming", "embeddings", "fine-tuning", "token management". Also triggers on "call an LLM API", "integrate a model in my app", "streaming completions".
---

# LLM Integration Guide

## 1. Choisir le bon modèle

**Critères de décision** (modèles et prix au 01/01/2027 ; ils changent souvent, à revérifier avant de choisir) :

| Besoin | Modèle recommandé | Prix par 1M tokens (entrée / sortie) |
|--------|-------------------|---------------|
| Tâches complexes (analyse, code) | claude-sonnet-5-6, gpt-6.2-sol | 2 $ / 10 $ |
| Tâches simples (classification, résumé) | claude-haiku-5-5, gpt-6-luna | 0,10 $ / 0,50 $ |
| Latence critique < 200 ms | openai/gpt-oss-120b sur Groq | 0,33 $ / 0,71 $ |
| Données sensibles / offline | Ollama + llama3.3, mistral-nemo | Gratuit (infra propre) |
| Long contexte (> 200K tokens) | claude-opus-5-6 (1M), gemini-4-neon (1M) | 4 $ / 20 $ (Opus) ; souvent majoré au-delà d'un seuil |

**Tout modèle finit par être retiré** : garder son nom dans la configuration, jamais en dur, et suivre les pages de retrait ([OpenAI](https://developers.openai.com/api/docs/deprecations), [Anthropic](https://platform.claude.com/docs/en/about-claude/model-deprecations), [Gemini](https://ai.google.dev/gemini-api/docs/deprecations), [Groq](https://console.groq.com/docs/deprecations)). Exemple : `gpt-4o`, `gpt-4o-mini` et `gpt-4.1` s'arrêtent le 14/01/2027 ; `gemini-2.0-flash` est arrêté depuis juin 2026.

**Règle d'or :** essayer d'abord le modèle le moins cher qui atteint la qualité cible. Benchmarker sur 50 exemples réels avant de choisir.

---

## 2. Setup de l'API

Clés dans `.env` ou secret manager — jamais dans le code.

```python
import os

# python-dotenv
from dotenv import load_dotenv; load_dotenv()

# OpenAI
from openai import OpenAI
client = OpenAI(
    api_key=os.environ["OPENAI_API_KEY"],
    timeout=30.0,
    max_retries=3
)

# Anthropic
from anthropic import Anthropic
client = Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

# Ollama (local)
from ollama import Client
client = Client(host="http://localhost:11434")

# Azure OpenAI — API v1 : plus de paramètre api_version daté
client = OpenAI(
    base_url="https://<ressource>.openai.azure.com/openai/v1/",
    api_key=os.environ["AZURE_API_KEY"],
)
```

**LiteLLM** — une seule interface pour tous les providers :
```python
from litellm import completion
response = completion(model="anthropic/claude-sonnet-5-6", messages=messages)
response = completion(model="ollama/llama3.3",           messages=messages)
```

---

## 3. Gestion des tokens et des coûts

Estimer avant de déployer, mesurer en production.

```python
import tiktoken

# Estimation pour les modèles GPT (tiktoken ne connaît pas toujours les derniers noms de modèles).
# Le compte réel est dans response.usage ; pour Claude, utiliser client.messages.count_tokens(), pas tiktoken.
enc = tiktoken.get_encoding("o200k_base")

def count_tokens(messages: list[dict]) -> int:
    return sum(len(enc.encode(m["content"])) for m in messages)

def trim_context(messages: list[dict], max_tokens: int = 90_000) -> list[dict]:
    """Sliding window : supprime les messages anciens, préserve le system prompt."""
    while count_tokens(messages) > max_tokens and len(messages) > 2:
        messages.pop(1)
    return messages

# Budget guard — $ par 1M tokens (entrée, sortie) au 01/01/2027, à revérifier sur la page tarifs du fournisseur
def check_budget(tokens_in: int, tokens_out: int, model="gpt-6-luna") -> float:
    rates = {"gpt-6.2-sol": (2.00, 10.0), "gpt-6-luna": (0.10, 0.50)}
    r_in, r_out = rates.get(model, (3.0, 12.0))
    return (tokens_in * r_in + tokens_out * r_out) / 1_000_000
```

**Stratégies de réduction de coûts :**
- Anthropic prompt caching : `"cache_control": {"type": "ephemeral"}` sur les blocs longs et stables, placés en tête (lecture du cache à 5–10 % du prix d'entrée selon le modèle, écriture à 125 %).
- OpenAI Batch API : `-50 %` sur les requêtes async non-urgentes.
- Semantic caching (GPTCache / Redis + embeddings) pour les questions répétitives.

---

## 4. Streaming responses

Toujours streamer en production — l'UX perçue est radicalement meilleure.

```python
# FastAPI + SSE (Server-Sent Events)
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import anthropic, json

app = FastAPI()
client = anthropic.AsyncAnthropic()  # client asynchrone : le client synchrone bloquerait tout le serveur

async def stream_claude(prompt: str):
    async with client.messages.stream(
        model="claude-sonnet-5-6",
        max_tokens=16000,
        messages=[{"role": "user", "content": prompt}]
    ) as stream:
        async for text in stream.text_stream:
            yield f"data: {json.dumps({'text': text})}\n\n"
    yield "data: [DONE]\n\n"

@app.get("/chat/stream")
async def chat_stream(prompt: str):
    return StreamingResponse(stream_claude(prompt), media_type="text/event-stream")
```

```typescript
// Frontend TypeScript — consommer le SSE
const es = new EventSource(`/chat/stream?prompt=${encodeURIComponent(text)}`);
es.onmessage = (e) => {
  if (e.data === "[DONE]") { es.close(); return; }
  const { text } = JSON.parse(e.data);
  output.textContent += text;
};
```

---

## 5. Résilience et error handling

```python
from tenacity import retry, wait_exponential, stop_after_attempt, retry_if_exception
import openai

# max_retries=0 : le SDK retente déjà 2 fois tout seul, ne pas cumuler avec tenacity
client = openai.AsyncOpenAI(timeout=30.0, max_retries=0)

def is_retryable(e: BaseException) -> bool:
    if isinstance(e, openai.RateLimitError):
        return e.code != "insufficient_quota"  # quota épuisé : réessayer ne sert à rien
    return isinstance(e, (openai.APIConnectionError, openai.InternalServerError))  # timeouts inclus

@retry(
    wait=wait_exponential(multiplier=1, min=4, max=60),
    stop=stop_after_attempt(4),
    retry=retry_if_exception(is_retryable),
    reraise=True,
)
async def safe_completion(messages: list, model: str = "gpt-6.2-sol") -> str:
    try:
        resp = await client.chat.completions.create(model=model, messages=messages)
        return resp.choices[0].message.content
    except openai.BadRequestError as e:
        if e.code != "context_length_exceeded":
            raise
        # Fallback : tronquer + modèle moins cher
        return await safe_completion(trim_context(messages, 50_000), "gpt-6-luna")

# Circuit breaker simple avec pybreaker
from pybreaker import CircuitBreaker
breaker = CircuitBreaker(fail_max=5, reset_timeout=60)

@breaker
def call_llm(messages): ...
```

**Erreurs à gérer obligatoirement :**

| Erreur | Action |
|--------|--------|
| `RateLimitError` | Exponential backoff (4 s → 60 s) |
| `BadRequestError`, code `context_length_exceeded` | Tronquer + fallback modèle light |
| `APITimeoutError` | Retry × 3, puis fallback |
| `RateLimitError`, code `insufficient_quota` | Ne pas retenter — alerte immédiate, coupe le feature |
| `AuthenticationError` | Ne pas retenter — logguer et alerter |

---

## 6. Embeddings et RAG

```python
import numpy as np
from openai import OpenAI

client = OpenAI()

def embed(text: str, model="text-embedding-3-small") -> list[float]:
    return client.embeddings.create(input=text, model=model).data[0].embedding

def cosine_sim(a: list, b: list) -> float:
    a, b = np.array(a), np.array(b)
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))

# Bulk embed + index FAISS
import faiss, pickle

def build_index(docs: list[str]) -> tuple:
    vectors = np.array([embed(d) for d in docs], dtype="float32")
    index = faiss.IndexFlatIP(vectors.shape[1])  # Inner product = cosine si normalisé
    faiss.normalize_L2(vectors)
    index.add(vectors)
    return index, docs

def retrieve(query: str, index, docs, k=5) -> list[str]:
    q = np.array([embed(query)], dtype="float32")
    faiss.normalize_L2(q)
    _, ids = index.search(q, k)
    return [docs[i] for i in ids[0]]
```

**Choix du vector store :**
- `FAISS` — local, performant, pas de serveur.
- `pgvector` — si vous êtes déjà sur PostgreSQL (extension `vector`).
- `Qdrant` / `Weaviate` — service dédié pour > 1M documents.

---

## 7. Fine-tuning — quand et comment

**Décision rapide :**
- Prompt engineering → essayez toujours en premier (gratuit, rapide).
- RAG → si la knowledge base dépasse 100 documents ou est dynamique.
- Fine-tuning → style très spécifique, tâche ultra-répétitive, ou qualité insuffisante après RAG.

**Préparer le dataset JSONL (min 50 exemples, idéal 200+) :**
```python
import json

examples = [
    {"messages": [
        {"role": "system",  "content": "Tu es un expert support client francophone."},
        {"role": "user",    "content": "Mon abonnement ne fonctionne plus."},
        {"role": "assistant","content": "Bonjour, je suis désolé de cet inconvénient. Pouvez-vous me communiquer votre numéro de commande ?"}
    ]}
]

with open("train.jsonl", "w") as f:
    for ex in examples:
        f.write(json.dumps(ex, ensure_ascii=False) + "\n")
```

**Où fine-tuner :** OpenAI a fermé son fine-tuning en libre-service le 15/12/2026 (les modèles déjà entraînés répondent jusqu'à l'arrêt de leur modèle de base). Restent les modèles à poids ouverts, sur sa propre machine GPU ou chez un hébergeur, par exemple avec TRL (Hugging Face), qui lit ce format `messages` :

```bash
pip install trl peft
mkdir -p dataset && cp train.jsonl dataset/
trl sft --model_name_or_path Qwen/Qwen2.5-0.5B-Instruct \
  --dataset_name ./dataset \
  --use_peft \
  --output_dir support-fr
```

Avant de s'engager : chiffrer l'entraînement **et** l'hébergement du modèle obtenu, et vérifier la licence du modèle de base.

---

## 8. Structured outputs

Forcer un JSON schéma-valide — évite les parsers fragiles.

```python
from pydantic import BaseModel
from openai import OpenAI

class Ticket(BaseModel):
    priorite: str       # "haute" | "normale" | "basse"
    categorie: str
    resume: str

client = OpenAI()
resp = client.chat.completions.parse(
    model="gpt-6-luna",
    messages=[{"role": "user", "content": "Mon serveur est en feu depuis 2h !"}],
    response_format=Ticket
)
ticket = resp.choices[0].message.parsed  # None si le modèle a refusé (message.refusal)
# ticket.priorite == "haute"
```

Anthropic : `client.messages.parse(..., output_format=Ticket)`, puis `response.parsed_output` ; vérifier d'abord que `stop_reason` vaut `end_turn`.

---

## Anti-patterns et pièges

- **Clé API hardcodée** — une clé exposée sur GitHub peut coûter des milliers d'euros en quelques heures (bots de scan actifs en permanence).
- **Pas de timeout** — un appel bloqué indéfiniment plante le thread worker entier. Toujours un timeout explicite : 30 s pour une réponse courte, davantage (ou du streaming) pour une réponse longue ou un modèle qui raisonne.
- **Concaténer le contexte sans limite** — le contexte grossit à chaque tour ; sans `trim_context`, on dépasse le max et les coûts explosent.
- **Pas de fallback** — un seul provider sans fallback = indisponibilité totale si rate limit ou outage.
- **`temperature=1` sur des tâches d'extraction** — génère des hallucinations évitables ; utiliser `temperature=0` pour extraction/classification. Les modèles Claude actuels et les GPT récents avec raisonnement refusent ce paramètre (erreur 400) : y utiliser une sortie structurée et le réglage d'effort (`output_config.effort` chez Claude, `reasoning_effort` chez OpenAI).
- **Fine-tuner avant de tester le prompt engineering** — le fine-tuning est coûteux et long ; un bon prompt résout 80 % des cas.
- **Ignorer les coûts en dev** — les tokens de dev s'accumulent ; configurer un budget alert sur la console provider dès le premier jour.
- **Stocker les embeddings en mémoire seule** — redémarrage = recalcul de tout. Persister dans pgvector ou FAISS sur disque.

---

## Checklist déploiement production

- [ ] Clés API via secret manager (pas `.env` en container)
- [ ] Timeout + retry + exponential backoff configurés
- [ ] Fallback modèle défini et testé
- [ ] Budget alert activé sur la console provider
- [ ] Logging des tokens in/out par requête (coût traçable)
- [ ] Streaming activé pour toute interface conversationnelle
- [ ] Tâches déterministes : `temperature=0` si le modèle l'accepte, sinon sortie structurée
- [ ] Tests d'intégration avec mock du provider (éviter les coûts CI)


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
