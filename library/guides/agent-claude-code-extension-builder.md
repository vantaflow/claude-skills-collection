---
name: agent-claude-code-extension-builder
description: Construction d'extensions et skills pour Claude Code — slash commands, hooks, intégration MCP et commandes personnalisées. Se déclenche avec "extension Claude Code", "skill Claude", "slash command", "Claude Code plugin", "custom command Claude". Also triggers on "build a Claude Code plugin", "custom slash command", "Claude Code hooks".
---

# Claude Code Extension Builder

## Critères de décision — quel type d'extension créer ?

| Besoin | Type d'extension |
|---|---|
| Réutiliser un workflow de prompt | **Skill** (SKILL.md) |
| Déclencher une action sur événement Claude | **Hook** (`.claude/settings.json`) |
| Exposer un outil externe (DB, API, fs) | **Serveur MCP** |
| Composer plusieurs skills en une commande | **Skill lancé par `/nom`** (remplace les slash commands custom) |

---

## Workflow en étapes

### 1. Analyser le besoin

- Identifier le workflow répétitif ou l'outil à connecter.
- Répondre à : *déclenchement automatique ou à la demande ? sortie texte, fichier, ou action ?*
- Choisir le type (tableau ci-dessus) avant toute implémentation.

---

### 2. Créer un Skill (SKILL.md)

**Structure minimale obligatoire :**

```markdown
---
name: mon-skill                    # kebab-case, unique dans la collection
description: Une ligne, termine avec les phrases de déclenchement entre guillemets. Se déclenche avec "mot-clé A", "mot-clé B".
---

# Mon Skill

## Workflow

1. **Étape 1** — description actionnable.
2. **Étape 2** — ...

## Règles

- Règle 1 (obligatoire, concise).
```

**Bonnes pratiques :**
- `name` = identifiant technique → dossier `.claude/skills/<name>/SKILL.md` (projet) ou `~/.claude/skills/<name>/SKILL.md` (tous tes projets). Ailleurs, Claude Code ne le charge pas.
- `description` : ≤ 2 phrases ; les triggers entre guillemets couvrent les synonymes naturels de l'utilisateur.
- Corps : moins de 500 lignes, le détail dans des fichiers annexes. Dans cette collection, pas de section `## Communication Rules` (ajoutée automatiquement au build).
- Langue : français, termes techniques en anglais.

**Arborescence :**
```
.claude/
  skills/
    mon-skill/
      SKILL.md
    autre-skill/
      ...
```

---

### 3. Configurer des Hooks

Les hooks interceptent les événements Claude Code pour automatiser des actions.

**Fichier :** `.claude/settings.json` (projet) ou `~/.claude/settings.json` (global).

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "echo '[hook] commande bash interceptée'"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "f=$(jq -r '.tool_input.file_path // empty'); [ -z \"$f\" ] || npx prettier --write \"$f\""
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node scripts/notify-slack.js"
          }
        ]
      }
    ]
  }
}
```

**Événements courants :** `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `Notification`, `SubagentStop`, `PreCompact`, `Stop`, `SessionEnd` ([liste complète](https://code.claude.com/docs/en/hooks)).

**Données reçues :** un objet JSON sur **stdin** (à lire avec `jq`), pas des variables d'environnement :
- `tool_name` — nom de l'outil utilisé
- `tool_input` — ses paramètres (`.tool_input.file_path`, `.tool_input.command`…)
- `session_id`, `cwd` — session et dossier en cours
- Seule variable utile : `CLAUDE_PROJECT_DIR`, pour le chemin de tes scripts.

**Code de sortie :** `0` = continuer ; `2` = bloquer l'action (stderr est transmis à Claude) ; tout autre code = erreur **non bloquante**, l'action passe quand même.

**Cas d'usage typiques :**
- `PostToolUse` + `Write` → auto-format, lint, tests unitaires.
- `PreToolUse` + `Bash` → bloquer des commandes dangereuses (`rm -rf`).
- `Stop` → notification Slack/Teams à la fin de chaque réponse (`SessionEnd` pour la fin de session).

---

### 4. Intégrer un serveur MCP

**Configuration dans `.mcp.json` à la racine du projet** (ou par commande : `claude mcp add mon-serveur -- node /chemin/vers/mon-serveur/index.js`) — `claude_desktop_config.json` est le fichier de l'application de bureau, pas de Claude Code :

```json
{
  "mcpServers": {
    "mon-serveur": {
      "command": "node",
      "args": ["/chemin/vers/mon-serveur/index.js"],
      "env": {
        "API_KEY": "${API_KEY}"
      }
    }
  }
}
```

**Squelette de serveur MCP (Node.js + SDK officiel v2 : `npm install @modelcontextprotocol/server zod`) :**

```typescript
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";

const server = new McpServer({ name: "mon-serveur", version: "1.0.0" });

server.registerTool(
  "mon_outil",
  {
    description: "Description courte de l'outil",
    inputSchema: z.object({ param: z.string().describe("Paramètre") })
  },
  async ({ param }) => {
    const result = await faireQuelqueChose(param);
    return { content: [{ type: "text", text: result }] };
  }
);

await server.connect(new StdioServerTransport());
```

**Vérifier la connexion :**
```bash
claude mcp list          # lister les serveurs configurés
claude mcp get mon-serveur  # configuration et état de connexion (outils : /mcp en session)
```

---

### 5. Créer une Slash Command custom

Les slash commands combinent plusieurs skills ou enchaînent des instructions complexes.

**Emplacement :** `.claude/skills/<nom-commande>/SKILL.md`, avec `disable-model-invocation: true` dans le frontmatter pour que seul l'utilisateur puisse la lancer. L'ancien format `.claude/commands/<nom-commande>.md`, ci-dessous, fonctionne toujours.

```markdown
# /mon-workflow

Effectue les étapes suivantes dans l'ordre :

1. Appelle le skill `code-review` sur les fichiers modifiés.
2. Génère un changelog depuis les commits non publiés.
3. Propose un bump de version sémantique.

Arguments : `$ARGUMENTS` (optionnels, transmis à chaque étape).
```

**Invoquer dans Claude Code :** `/mon-workflow` ou `/mon-workflow fix bug login`.

---

### 6. Tester l'extension

```bash
# Journal de débogage pour voir les hooks déclenchés (~/.claude/debug/<session-id>.txt)
claude --debug

# Tester un skill manuellement
claude "utilise le skill mon-skill pour analyser ce fichier"

# Valider la structure frontmatter d'un SKILL.md
head -5 .claude/skills/mon-skill/SKILL.md
```

**Checklist de validation :**
- [ ] Les triggers déclenchent le skill et pas un autre.
- [ ] Le workflow est exécutable sans ambiguïté.
- [ ] Les hooks ne cassent pas les outils existants.
- [ ] Le serveur MCP répond dans `claude mcp get`.
- [ ] La slash command passe les arguments correctement.

---

## Garde-fous / Anti-patterns / Pièges

| Anti-pattern | Conséquence | Correctif |
|---|---|---|
| Triggers trop génériques (`"aide"`, `"code"`) | Déclenchements non voulus | Triggers spécifiques de 2-3 mots |
| Hook de blocage qui sort en code 1 | L'action passe quand même : seul le code 2 bloque | `exit 2` + raison sur stderr, `"onFailure": "block"` ; jamais `\|\| true` sur un hook de sécurité |
| MCP server avec timeout élevé | Ralentissement de toutes les sessions | Timeout ≤ 5 s, async non-bloquant |
| Sections `## Communication Rules` dans le corps (cette collection) | Doublon | Supprimer — section ajoutée au build |
| `name` avec espaces ou majuscules | Problème de résolution du skill | Toujours kebab-case |
| Skill > 500 lignes | Dilution des instructions clés | Découper en sous-skills dédiés |
| Pas de `required` dans le schema MCP | Paramètres silencieusement ignorés | Toujours déclarer `required: [...]` |

---

## Bonnes pratiques 2026

- **Versionner** la collection skills dans Git avec un `CHANGELOG.md` par skill modifié.
- **Un dossier = un skill** : pas de SKILL.md racine regroupant plusieurs skills.
- **Décrire les hooks** avec `statusMessage` pour faciliter le debug (`"statusMessage": "Formatage…"`) : il n'existe pas de champ `id`.
- **Préférer `stdio` au `http`** pour les serveurs MCP locaux (pas de gestion de port).
- **Documenter les dépendances** dans le SKILL.md lui-même (ex: `# Prérequis : node ≥ 20, jq`).
- **Tester en isolation** : désactiver les autres hooks pour valider un hook seul.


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
