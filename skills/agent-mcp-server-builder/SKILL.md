---
name: agent-mcp-server-builder
description: Création de serveurs MCP (Model Context Protocol) pour exposer des outils, ressources et prompts aux LLMs. Se déclenche avec "MCP", "Model Context Protocol", "MCP server", "MCP tool", "MCP resource", "serveur MCP", "connecter Claude à", "exposer une API à Claude", "claude desktop config". Also triggers on "build an MCP server", "expose tools to Claude", "Model Context Protocol server".
---

# MCP Server Builder

## Quand utiliser ce skill

Crée un serveur MCP quand l'objectif est d'exposer une capacité (API, base de données, système de fichiers, service métier) à un LLM de façon structurée. Les cas typiques :
- Connecter Claude Desktop ou Cursor à un outil interne
- Wrapper une API REST existante pour qu'elle soit appelable par un agent
- Exposer des ressources en lecture (documents, données) au contexte de Claude
- Créer des prompt templates réutilisables pour un workflow métier récurrent

## Critères de décision : transport

| Contexte | Transport recommandé |
|---|---|
| Claude Desktop / Cursor / usage local | `stdio` |
| Serveur réseau, multi-clients | `Streamable HTTP` |
| Compatibilité legacy SSE requise | `SSE` (officiellement déprécié, retrait prévu) |
| Edge / Cloudflare Workers | `Streamable HTTP` avec fetch handler |

**Version du protocole et des SDK (au 01/01/2027 — à revérifier sur <https://modelcontextprotocol.io>)** : révision `2026-07-28`, sans session ni handshake ; SDK Python `mcp` 2.x et SDK TypeScript `@modelcontextprotocol/server` 2.x. Les exemples ci-dessous visent ces versions. Projet resté en v1 (`FastMCP`, `@modelcontextprotocol/sdk`) : figer `mcp>=1.27,<2` et suivre le [guide de migration](https://py.sdk.modelcontextprotocol.io/migration/). Roots, Sampling et le logging MCP sont dépréciés : ne pas les adopter.

## Workflow

### 1. Initialisation du projet

**Python (recommandé pour démarrages rapides) :**
```bash
uv init my-mcp-server && cd my-mcp-server
uv add "mcp[cli]"
uv run mcp dev server.py        # hot-reload avec MCP Inspector
```

**TypeScript (recommandé pour production Node.js, Node ≥ 20) :**
```bash
mkdir my-mcp-server && cd my-mcp-server
npm init -y && npm pkg set type=module   # le SDK est en modules ES uniquement
npm install @modelcontextprotocol/server zod tsx
npx tsx server.ts
```

L'ancien générateur `@modelcontextprotocol/create-server` n'est plus maintenu.

**Structure minimale Python :**
```
my-mcp-server/
  server.py
  pyproject.toml
  .env               # secrets, jamais committé
```

### 2. Squelette serveur minimal

**Python — stdio (Claude Desktop) :**
```python
from mcp.server import MCPServer      # v1 : from mcp.server.fastmcp import FastMCP

mcp = MCPServer("my-server")

@mcp.tool()
async def ping() -> str:
    """Vérifie que le serveur répond."""
    return "pong"

if __name__ == "__main__":
    mcp.run()          # transport stdio par défaut
```

**TypeScript — stdio :**
```typescript
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";

serveStdio(() => {
  const server = new McpServer({ name: "my-server", version: "1.0.0" });

  server.registerTool(
    "ping",
    { description: "Vérifie que le serveur répond", inputSchema: z.object({}) },
    async () => ({ content: [{ type: "text", text: "pong" }] }),
  );

  return server;
});
```

### 3. Définir des Tools

Règles de nommage : `snake_case`, verbe d'action, sans ambiguïté (`search_emails` > `emails`).

La **description** est lue par le LLM pour décider quand appeler l'outil — elle doit être précise et inclure les cas limites.

```python
from pydantic import BaseModel, Field

class SearchInput(BaseModel):
    query: str = Field(description="Texte à rechercher, supporte la syntaxe Lucene")
    limit: int = Field(default=10, ge=1, le=100, description="Nombre de résultats max")
    since: str | None = Field(default=None, description="Filtre date ISO 8601, ex: 2026-01-01")

@mcp.tool()
async def search_documents(params: SearchInput) -> list[dict]:
    """
    Recherche dans la base documentaire interne.
    Retourne titre, extrait, url et score de pertinence.
    Utiliser quand l'utilisateur cherche un document, une procédure ou une politique.
    """
    results = await db.search(params.query, params.limit, params.since)
    return [{"title": r.title, "snippet": r.snippet, "url": r.url, "score": r.score}
            for r in results]
```

### 4. Définir des Resources

Les resources exposent des données en lecture sans action. Le LLM peut les inclure dans son contexte.

```python
@mcp.resource("config://app/{env}")
async def get_config(env: str) -> str:
    """Configuration de l'application pour l'environnement donné."""
    if env not in ("dev", "staging", "prod"):
        raise ValueError(f"Environnement inconnu : {env}")
    data = load_config(env)
    return json.dumps(data, indent=2)
```

URI schemes utiles : `file://`, `db://`, `api://`, `config://`, `doc://`.

### 5. Définir des Prompts

```python
@mcp.prompt()
def code_review_prompt(language: str, code: str) -> list[dict]:
    """Template de revue de code réutilisable."""
    return [
        {"role": "user", "content": f"Revois ce code {language} :\n\n```{language}\n{code}\n```\nFocus : sécurité, perf, lisibilité."}
    ]
```

### 6. Transport réseau (Streamable HTTP)

```python
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings

mcp = MCPServer("my-server")
# ... définir tools/resources ...

if __name__ == "__main__":
    # Local : 127.0.0.1 par défaut, protection contre le DNS rebinding activée
    mcp.run(
        transport="streamable-http",
        host="0.0.0.0",           # conteneur ou serveur seulement
        port=8000,
        transport_security=TransportSecuritySettings(
            allowed_hosts=["mcp.exemple.com"],
            allowed_origins=["https://mcp.exemple.com"],
        ),
    )
```

Pour monter le serveur dans une app ASGI existante : `mcp.streamable_http_app()`. URL cliente : `http://localhost:8000/mcp` (en local, sans `host` ni `transport_security`).

**Un serveur exposé sur le réseau doit authentifier ses clients** (OAuth, ou au minimum un jeton vérifié par le reverse proxy) : sans cela, n'importe qui peut appeler les outils.

### 7. Error handling

```python
import logging
from mcp.server.mcpserver.exceptions import ToolError

logger = logging.getLogger(__name__)

@mcp.tool()
async def get_user(user_id: str) -> dict:
    try:
        user = await db.get_user(user_id)
    except DbConnectionError:
        logger.exception("DB indisponible")   # le détail reste côté serveur
        raise ToolError("Service temporairement indisponible")
    if not user:
        raise ToolError(f"Utilisateur {user_id} introuvable")
    return user.model_dump()
```

- `ToolError` : le message est lu par le LLM, qui peut corriger son appel. Toute autre exception lui arrive sous une forme générique (« Error executing tool … »).
- `MCPError(code, message)` (`from mcp import MCPError`) : erreur de protocole JSON-RPC, **invisible pour le LLM** — à réserver aux requêtes invalides.

### 8. Testing

```bash
# Inspecter interactivement avec MCP Inspector
npx @modelcontextprotocol/inspector python server.py

# Tests unitaires (Python)
uv add --dev pytest pytest-asyncio
```

```python
import pytest
from mcp import Client
from server import mcp

@pytest.mark.asyncio
async def test_ping():
    async with Client(mcp) as client:      # en mémoire : ni sous-processus ni port
        result = await client.call_tool("ping", {})
        assert result.content[0].text == "pong"
```

### 9. Configuration client

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json` sur macOS) :
```json
{
  "mcpServers": {
    "my-server": {
      "command": "uv",
      "args": ["run", "--directory", "/abs/path/my-mcp-server", "python", "server.py"],
      "env": {
        "API_KEY": "sk-..."
      }
    }
  }
}
```

**Cursor** (`.cursor/mcp.json` à la racine du projet) :
```json
{
  "mcpServers": {
    "my-server": {
      "command": "npx",
      "args": ["tsx", "server.ts"]
    }
  }
}
```

Redémarrer le client après modification de la config.

### 10. Dockerfile pour déploiement réseau

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN pip install uv && uv sync --frozen --no-dev
COPY . .
RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8000
CMD ["uv", "run", "--no-sync", "python", "server.py"]
```

Ajouter `.env` et `.venv` au `.dockerignore` : `COPY . .` embarquerait les secrets dans l'image.

## Garde-fous / Anti-patterns

**Secrets dans les descriptions** — Ne jamais inclure de clé API, token ou donnée sensible dans `description` d'un outil (le LLM peut les loguer ou les retourner dans ses réponses). Passer les secrets via `env` dans la config client.

**Outils trop génériques** — Un outil `execute_sql(query: str)` sans validation est dangereux. Préférer des outils spécialisés (`list_users`, `get_order_by_id`) avec validation Pydantic stricte.

**Absence de timeout** — Les handlers stdio bloquants font geler Claude Desktop. Toujours utiliser `asyncio.wait_for` avec timeout.

```python
import asyncio

@mcp.tool()
async def slow_api_call(params: MyInput) -> dict:
    try:
        return await asyncio.wait_for(external_api(params), timeout=15.0)
    except asyncio.TimeoutError:
        raise ToolError("Timeout API après 15s")
```

**Retours non-sérialisables** — Tout retour doit être JSON-sérialisable. Convertir les objets métier (`datetime`, `Decimal`, custom classes) avant de retourner.

**Mélanger transport stdio et logs sur stdout** — En stdio, `stdout` est le canal MCP. Les logs doivent aller sur `stderr` ou dans un fichier.

```python
import logging, sys
logging.basicConfig(stream=sys.stderr, level=logging.INFO)
```

**URI de ressource non-canoniques** — Les templates d'URI (`users/{id}`) doivent correspondre exactement au pattern déclaré. Un mismatch rend la ressource silencieusement inaccessible.

## Bonnes pratiques 2026

- Utiliser **MCPServer** (Python, ex-`FastMCP`) ou **McpServer** (TypeScript) plutôt que les bas-niveaux `Server`/`Protocol` — l'API haut-niveau gère la validation et le routing.
- **Streamable HTTP** est le standard réseau depuis 2025 — éviter SSE pour tout nouveau projet.
- **Ne pas compter sur un identifiant de session** : la révision 2026-07-28 est sans état. Un outil qui doit garder un état renvoie un identifiant explicite, que le modèle repasse à l'appel suivant.
- Versionner le serveur dans `McpServer({ name, version })` — permet aux clients de détecter les mises à jour.
- Avec le `Server` bas niveau, ne déclarer que les **capabilities** réellement implémentées ; l'API haut niveau les déduit des outils, ressources et prompts enregistrés.
- Pour les agents Claude Code : préférer des outils **idempotents** avec des noms d'action clairs ; documenter les effets de bord dans la description.
- Tester systématiquement avec **MCP Inspector** avant intégration client — il affiche les erreurs de schéma que le client LLM silencerait.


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
