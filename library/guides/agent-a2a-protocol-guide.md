---
name: agent-a2a-protocol-guide
description: Guide du protocole Agent-to-Agent (A2A, lancé par Google, projet de la Linux Foundation) pour l'interopérabilité entre agents IA — découverte, communication et collaboration inter-agents, avec exemples de code, critères de décision et pièges à éviter. Se déclenche avec "A2A", "agent-to-agent", "protocole A2A", "Google A2A", "interopérabilité agents". Also triggers on "agent-to-agent protocol", "agent interoperability", "connect two agents".
---

# Guide du Protocole A2A

> Guide aligné sur la **spécification A2A 1.0** (protocole lancé par Google, aujourd'hui projet open source de la Linux Foundation — version en cours sur [a2a-protocol.org](https://a2a-protocol.org)). La 1.0 est incompatible avec la 0.3 : méthodes renommées (`message/send` → `SendMessage`), états et rôles en majuscules, champ `kind` supprimé. Pour un agent resté en 0.3, utiliser le mode de compatibilité des SDK officiels.

## Concepts fondamentaux

| Composant | Rôle |
|-----------|------|
| **Agent Card** | Fichier JSON décrivant l'agent (skills, endpoint, auth) — publié sur `/.well-known/agent-card.json` |
| **Task** | Unité de travail délégué ; cycle : `TASK_STATE_SUBMITTED → TASK_STATE_WORKING → TASK_STATE_COMPLETED / FAILED / CANCELED / REJECTED` (ou `INPUT_REQUIRED`, `AUTH_REQUIRED` en attente) |
| **Artifact** | Résultat produit par une tâche (fichier, JSON, message) |
| **Part** | Fragment d'un message ou artifact : un objet avec `text`, `url` ou `raw` (fichier), ou `data` (JSON) |
| **Client / Server** | Un agent peut être les deux selon la direction de l'appel |

---

## Workflow en étapes

### 1. Définir l'Agent Card

Fichier minimal exposé sur `GET /.well-known/agent-card.json` :

```json
{
  "name": "DataExtractorAgent",
  "description": "Extrait des données structurées depuis des documents PDF",
  "supportedInterfaces": [
    {"url": "https://agent.example.com/a2a", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}
  ],
  "version": "1.0.0",
  "capabilities": {
    "streaming": true,
    "pushNotifications": false
  },
  "securitySchemes": {
    "bearer": {"httpAuthSecurityScheme": {"scheme": "Bearer"}}
  },
  "securityRequirements": [{"schemes": {"bearer": {"list": []}}}],
  "defaultInputModes": ["application/pdf"],
  "defaultOutputModes": ["application/json"],
  "skills": [
    {
      "id": "extract-invoice",
      "name": "Invoice Extraction",
      "description": "Retourne les champs clés d'une facture PDF",
      "tags": ["facture", "extraction", "pdf"],
      "examples": ["Extrais les montants de cette facture"],
      "inputModes": ["application/pdf"],
      "outputModes": ["application/json"]
    }
  ]
}
```

**Critère de décision — streaming** : active `streaming: true` si les tâches durent > 5 s ou produisent des résultats progressifs. Sinon, mode synchrone suffit.

---

### 2. Implémenter le serveur A2A (JSON-RPC 2.0)

Endpoint unique `POST /a2a` — méthodes principales (le client envoie l'en-tête `A2A-Version: 1.0`) :

| Méthode | Usage |
|---------|-------|
| `SendMessage` | Tâche synchrone (réponse directe) |
| `SendStreamingMessage` | Tâche longue — SSE stream |
| `GetTask` | Consulter statut + artifacts |
| `CancelTask` | Annuler une tâche en cours |

```python
# FastAPI — squelette minimal
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
import uuid, asyncio, json

app = FastAPI()

tasks_store = {}  # En prod : Redis ou DB

@app.post("/a2a")
async def a2a_handler(request: Request):
    body = await request.json()
    method = body.get("method")
    params = body.get("params", {})
    rpc_id = body.get("id")

    if method == "SendMessage":
        parts = await run_task(params["message"])  # ex. : [{"data": {"total": 120.5}}]
        task = {
            "id": str(uuid.uuid4()),  # toujours généré par le serveur
            "contextId": params["message"].get("contextId") or str(uuid.uuid4()),
            "status": {"state": "TASK_STATE_COMPLETED"},
            "artifacts": [{"artifactId": str(uuid.uuid4()), "parts": parts}],
        }
        tasks_store[task["id"]] = task
        return JSONResponse({"jsonrpc": "2.0", "id": rpc_id, "result": {"task": task}})

    if method == "SendStreamingMessage":
        return stream_task(params, rpc_id)  # voir étape 4

    if method == "GetTask":
        task_id = params["id"]
        task = tasks_store.get(task_id)
        if not task:
            return JSONResponse({"jsonrpc": "2.0", "id": rpc_id,
                                 "error": {"code": -32001, "message": "Task not found"}})
        return JSONResponse({"jsonrpc": "2.0", "id": rpc_id, "result": task})

    return JSONResponse({"jsonrpc": "2.0", "id": rpc_id,
                         "error": {"code": -32601, "message": "Method not found"}})
```

---

### 3. Appeler un agent distant (côté client)

```python
import httpx, uuid

async def send_task(agent_url: str, message: str, token: str) -> dict:
    payload = {
        "jsonrpc": "2.0", "id": "1", "method": "SendMessage",
        "params": {
            "message": {
                "messageId": str(uuid.uuid4()),
                "role": "ROLE_USER",
                "parts": [{"text": message}]
            }
        }
    }
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            agent_url,
            json=payload,
            headers={"Authorization": f"Bearer {token}", "A2A-Version": "1.0"},
            timeout=30
        )
        resp.raise_for_status()
        body = resp.json()
        if "error" in body:  # erreur JSON-RPC : le code HTTP reste 200
            raise RuntimeError(body["error"]["message"])
        return body["result"]  # {"task": {...}} ou {"message": {...}}
```

---

### 4. Streaming SSE (`SendStreamingMessage`)

```python
# Même endpoint POST /a2a : chaque événement est une réponse JSON-RPC complète
def stream_task(params: dict, rpc_id) -> StreamingResponse:
    ids = {
        "taskId": str(uuid.uuid4()),
        "contextId": params["message"].get("contextId") or str(uuid.uuid4()),
    }

    def event(result: dict) -> str:
        return f"data: {json.dumps({'jsonrpc': '2.0', 'id': rpc_id, 'result': result})}\n\n"

    async def event_generator():
        # Mise à jour intermédiaire
        yield event({"statusUpdate": {**ids, "status": {"state": "TASK_STATE_WORKING"}}})
        await asyncio.sleep(1)
        # Résultat final
        artifact = {"artifactId": str(uuid.uuid4()), "parts": [{"data": {"key": "value"}}]}
        yield event({"artifactUpdate": {**ids, "artifact": artifact}})
        yield event({"statusUpdate": {**ids, "status": {"state": "TASK_STATE_COMPLETED"}}})

    return StreamingResponse(event_generator(), media_type="text/event-stream")
```

---

### 5. Découverte et sélection d'agent

```python
async def discover_agent(base_url: str) -> dict:
    async with httpx.AsyncClient() as client:
        r = await client.get(f"{base_url}/.well-known/agent-card.json", timeout=5)
        r.raise_for_status()
        return r.json()

# Critère de sélection
def select_agent(agents: list[dict], required_skill: str) -> dict | None:
    for a in agents:
        skills = [s["id"] for s in a.get("skills", [])]
        if required_skill in skills:
            return a
    return None
```

**Registre simple** : maintenir une liste d'URLs connues + cache de leurs Agent Cards (TTL 5 min). Pour du dynamique, utiliser un service de registre central (ex. : endpoint `GET /agents` dans l'orchestrateur).

---

### 6. Sécurité

- **Transport** : HTTPS obligatoire ; rejeter toute requête HTTP plain.
- **Auth** : OAuth 2.0 Bearer token ou API key dans `Authorization` header — déclarer le scheme dans l'Agent Card.
- **Validation** : vérifier la signature de l'Agent Card si elle provient d'un registre tiers.
- **Autorisation** : liste blanche d'agents autorisés par skill — refuser les appels d'agents inconnus.

```python
# Middleware auth minimal
from fastapi import Depends, HTTPException, Header

async def verify_token(authorization: str = Header(...)):
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401)
    token = authorization[7:]
    if token not in ALLOWED_TOKENS:
        raise HTTPException(status_code=403)
```

---

### 7. Orchestration multi-agents

Pattern **fan-out / fan-in** :

```python
async def orchestrate(agents: list[str], prompt: str) -> list:
    tasks = [send_task(url, prompt, TOKEN) for url in agents]
    results = await asyncio.gather(*tasks, return_exceptions=True)
    return [r for r in results if not isinstance(r, Exception)]
```

Pattern **chaîne séquentielle** : sortie artifact de l'agent N devient le message d'entrée de l'agent N+1. Extraire le bon `Part` depuis `result["task"]["artifacts"][0]["parts"]`.

---

### 8. Monitoring et debug

- Propager un `X-Correlation-ID` dans tous les appels inter-agents.
- Logger : `task_id`, `agent_url`, `method`, `status_transition`, `duration_ms`.
- Alertes : tâches en état `TASK_STATE_WORKING` depuis > timeout configuré → déclencher `CancelTask`.
- Sanity check périodique : `GET /.well-known/agent-card.json` sur chaque agent du registre.

---

## Garde-fous et anti-patterns

| Anti-pattern | Problème | Correct |
|---|---|---|
| Stocker l'état des tâches en mémoire process | Perdu au redémarrage | Redis / DB persistante |
| Pas de timeout sur `SendMessage` | Blocage indéfini | Timeout HTTP + `CancelTask` si dépassé |
| Agent Card statique en cache illimité | Capabilities obsolètes | TTL max 5 min, invalider sur erreur 404/401 |
| Exposer `/.well-known/agent-card.json` sans auth | Enumération par tiers | Auth optionnelle mais recommandée en prod interne |
| Format propriétaire dans les `parts` | Interop cassée | Utiliser les champs standard `text`, `url` / `raw`, `data` |
| Ignorer les erreurs `return_exceptions` en gather | Résultats silencieusement manquants | Logger chaque exception, circuit breaker si taux > seuil |

## Bonnes pratiques 2026

- Versionner l'Agent Card (`"version"`) et gérer la compatibilité ascendante des skills.
- Implémenter l'idempotence via le `messageId` généré par le client — le serveur déduplique les renvois (le `taskId`, lui, est toujours généré par le serveur).
- Limiter la taille des artifacts inline : au-delà de 1 Mo, retourner une URL signée (`Part` avec `url`).
- Déclarer les `inputModes` / `outputModes` MIME précis : facilite la sélection automatique d'agent.
- Tester la conformité avec le SDK officiel A2A (`pip install a2a-sdk` ou `npm install @a2a-js/sdk`).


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
