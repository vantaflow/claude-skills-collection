---
name: agent-semantic-kernel-guide
description: Développement d'agents IA avec Microsoft Semantic Kernel en .NET/C# et Python, et passage à son successeur Microsoft Agent Framework. Plugins natifs, plugins prompts, function calling, filters, orchestration d'agents, vector stores et intégration enterprise Azure. Se déclenche avec "Semantic Kernel", "SK", "Microsoft Semantic Kernel", "Microsoft Agent Framework", "kernel plugin", "agent .NET", "C# agent", "enterprise AI", "Azure OpenAI agent", "kernel function". Also triggers on "SK plugins", "agent in .NET with Semantic Kernel", "migrate Semantic Kernel to Agent Framework".
---

# Semantic Kernel Guide — Agents IA Enterprise Microsoft

## Quand utiliser ce skill

Utiliser quand l'utilisateur développe des applications IA en .NET/C# ou Python avec un besoin d'architecture structurée : plugins typés, planification automatique, injection de dépendances, tests unitaires, ou intégration Azure (Azure OpenAI, Azure AI Search, Cosmos DB). SK est le choix naturel pour les équipes .NET adoptant l'IA générative en production.

**Ne pas utiliser SK si** : projet Python pur sans besoin enterprise → LangChain ou LlamaIndex suffisent. Script one-shot sans plugins → appel API direct suffit.

## Avant tout : Semantic Kernel ou Microsoft Agent Framework ?

Microsoft a désigné **Microsoft Agent Framework** (MAF, 1.0 depuis le 3 avril 2026, .NET et Python) comme successeur de Semantic Kernel. SK 1.x reste maintenu pour les bugs critiques et la sécurité ; les nouveautés vont dans MAF.

| Situation | Choix |
|---|---|
| Nouveau projet d'agents | **Agent Framework** |
| Application SK existante | Rester sur SK 1.x à jour, migrer par étapes avec le [guide officiel](https://learn.microsoft.com/en-us/agent-framework/migration-guide/from-semantic-kernel) |
| Code qui utilise les planners, `AgentGroupChat` ou `ISemanticTextMemory` | Remplacer ces API sans attendre (sections 5, 6 et 8) |

```csharp
// dotnet add package Microsoft.Agents.AI.OpenAI
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using OpenAI;

AIAgent agent = new OpenAIClient(apiKey).GetResponsesClient().AsAIAgent(
    model: "gpt-6-luna",
    instructions: "Vous êtes un assistant expert.",
    tools: [AIFunctionFactory.Create(GetWeather)]);   // simple méthode C# avec [Description]

AgentSession session = await agent.CreateSessionAsync();
Console.WriteLine(await agent.RunAsync("Quelle est la météo à Paris ?", session));
```

En Python : `pip install agent-framework`. Correspondances : `ChatCompletionAgent` → `AIAgent` (.NET) ou `Agent` (Python), `AgentThread` → `AgentSession`, `[KernelFunction]` → fonction ordinaire, `InvokeAsync` → `RunAsync`.

La suite du guide concerne Semantic Kernel 1.x.

## Workflow en étapes

### 1. Installation et structure de projet

```bash
# .NET (figer la version ; 1.83.0 au 01/01/2027 — à revérifier sur nuget.org)
dotnet add package Microsoft.SemanticKernel --version 1.83.0
dotnet add package Microsoft.SemanticKernel.Agents.Core --version 1.83.0
dotnet add package CommunityToolkit.VectorData.InMemory   # si RAG (dev) ; .Qdrant, .AzureAISearch… en production

# Python ≥ 3.11 (1.48.0 au 01/01/2027 — à revérifier sur pypi.org)
pip install "semantic-kernel==1.48.0"
```

**Versions minimales de sécurité** : .NET ≥ 1.71.0 (CVE-2026-25592, écriture de fichier arbitraire par `SessionsPythonPlugin`) et Python ≥ 1.39.4 (CVE-2026-26030, exécution de code par les filtres d'`InMemoryVectorStore`).

Structure .NET recommandée :
```
MyAIApp/
├── Plugins/
│   ├── WeatherPlugin.cs
│   └── Prompts/
│       └── Summarize/
│           ├── skprompt.txt
│           └── config.json
├── Filters/
│   └── LoggingFilter.cs
├── Program.cs
└── appsettings.json
```

### 2. Configuration du Kernel

```csharp
using Azure.Identity;
using Microsoft.SemanticKernel;

var builder = Kernel.CreateBuilder();

// Azure OpenAI avec Managed Identity (recommandé production — pas de clé API en dur)
builder.AddAzureOpenAIChatCompletion(
    deploymentName: config["AzureOpenAI:Deployment"]!,   // nom de VOTRE déploiement
    endpoint: config["AzureOpenAI:Endpoint"]!,
    credentials: new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned)
    // En dev : new DefaultAzureCredential() — pratique, mais lent et trop permissif en production
);

// Fallback : clé API (dev/test seulement)
// builder.AddOpenAIChatCompletion("gpt-6-luna", Environment.GetEnvironmentVariable("OPENAI_API_KEY")!);

builder.Services.AddLogging(c => c.AddConsole().SetMinimumLevel(LogLevel.Warning));

var kernel = builder.Build();
```

**ASP.NET Core** — ne jamais instancier `Kernel` manuellement :
```csharp
// Program.cs
builder.Services.AddHttpClient();
var kernelBuilder = builder.Services.AddKernel();
kernelBuilder.AddAzureOpenAIChatCompletion(deploymentName, endpoint, credential);
kernelBuilder.Plugins.AddFromType<WeatherPlugin>("Weather");   // résolu par l'injection de dépendances
```

### 3. Plugins natifs — règles critiques

Les `[Description]` sont lues par le LLM pour choisir quelle fonction appeler. **Des descriptions vagues = appels incorrects.**

```csharp
using Microsoft.SemanticKernel;
using System.ComponentModel;

public class WeatherPlugin
{
    private readonly IHttpClientFactory _httpFactory;
    public WeatherPlugin(IHttpClientFactory httpFactory) => _httpFactory = httpFactory;

    [KernelFunction("get_current_weather")]
    [Description("Obtient la météo actuelle (température, conditions) pour une ville. N'utiliser que pour des informations météo en temps réel.")]
    public async Task<string> GetWeatherAsync(
        [Description("Nom de la ville, ex: 'Paris', 'Lyon'")] string city,
        [Description("Unité de température : 'celsius' (défaut) ou 'fahrenheit'")] string unit = "celsius")
    {
        try
        {
            // Appel API réel
            var client = _httpFactory.CreateClient("weather");
            // Les arguments viennent du LLM : les échapper
            var response = await client.GetStringAsync(
                $"/weather?city={Uri.EscapeDataString(city)}&unit={Uri.EscapeDataString(unit)}");
            return response;
        }
        catch (HttpRequestException ex)
        {
            // Toujours retourner une string — ne jamais lever une exception vers le LLM
            return $"Impossible d'obtenir la météo pour {city} : {ex.StatusCode}";
        }
    }
}

// Enregistrement depuis une instance
kernel.Plugins.AddFromObject(new WeatherPlugin(httpFactory), "Weather");
// AddFromType<T>() sur kernel.Plugins ne convient qu'à un plugin sans dépendance, sauf à lui passer serviceProvider
```

### 4. Plugins prompts — template fichier

`Plugins/Prompts/Summarize/skprompt.txt` :
```
Résumez le texte suivant en {{$max_words}} mots maximum. Conservez les points clés et le ton original.

TEXTE :
{{$input}}

RÉSUMÉ :
```

`Plugins/Prompts/Summarize/config.json` :
```json
{
  "schema": 1,
  "name": "Summarize",
  "description": "Résume un texte en un nombre maximum de mots",
  "execution_settings": {
    "default": { "max_tokens": 500, "temperature": 0.3 }
  },
  "input_variables": [
    {"name": "input", "description": "Texte à résumer", "is_required": true},
    {"name": "max_words", "description": "Nombre de mots maximum", "default": "100"}
  ]
}
```

Chargement :
```csharp
kernel.ImportPluginFromPromptDirectory("./Plugins/Prompts");
var result = await kernel.InvokeAsync("Summarize", "Summarize",
    new KernelArguments { ["input"] = longText, ["max_words"] = "50" });
```

### 5. Function Calling — deux modes

```csharp
var chatService = kernel.GetRequiredService<IChatCompletionService>();
var history = new ChatHistory("Vous êtes un assistant expert.");
history.AddUserMessage("Quelle est la météo à Paris et Lyon ?");

// Mode AUTO : le LLM choisit et exécute les fonctions automatiquement
var autoSettings = new OpenAIPromptExecutionSettings
{
    FunctionChoiceBehavior = FunctionChoiceBehavior.Auto(),
    MaxTokens = 1000,
};
var response = await chatService.GetChatMessageContentAsync(history, autoSettings, kernel);

// Restreindre les fonctions visibles par le modèle
var getWeather = kernel.Plugins.GetFunction("Weather", "get_current_weather");
var restricted = new OpenAIPromptExecutionSettings
{
    FunctionChoiceBehavior = FunctionChoiceBehavior.Auto(functions: [getWeather]),
};

// Mode MANUEL : récupérer les tool calls et les traiter soi-même
var manualSettings = new OpenAIPromptExecutionSettings
{
    FunctionChoiceBehavior = FunctionChoiceBehavior.Auto(autoInvoke: false),
};
```

`ToolCallBehavior` est l'ancienne API, propre à OpenAI : la remplacer par `FunctionChoiceBehavior` ([guide](https://learn.microsoft.com/en-us/semantic-kernel/support/migration/function-calling-migration-guide)). Les planners (Stepwise, Handlebars) ont été **retirés** du produit : le function calling les remplace.

**Critère de choix** : utiliser `Auto()` pour les agents conversationnels. Utiliser `autoInvoke: false` (manuel) si besoin de validation, d'audit, ou de contrôle des coûts par appel.

### 6. Agents et orchestration

```csharp
using Microsoft.SemanticKernel.Agents;

var agent = new ChatCompletionAgent
{
    Name = "AnalystAgent",
    Instructions = "Vous êtes un analyste financier. Analysez les données avec précision et citez vos sources.",
    Kernel = kernel,
    Arguments = new KernelArguments(new OpenAIPromptExecutionSettings
    {
        FunctionChoiceBehavior = FunctionChoiceBehavior.Auto()
    }),
};

// Invocation streaming — le thread garde l'historique entre les tours
AgentThread thread = new ChatHistoryAgentThread();
await foreach (StreamingChatMessageContent chunk in agent.InvokeStreamingAsync(
    new ChatMessageContent(AuthorRole.User, "Analysez ces résultats : ..."), thread))
    Console.Write(chunk.Content);
```

**Plusieurs agents** — `GroupChatOrchestration` remplace `AgentGroupChat`, qui n'est plus maintenu. Les paquets sont encore en préversion ; pour un nouveau projet, prendre les workflows d'Agent Framework, qui sont stables :
```csharp
// dotnet add package Microsoft.SemanticKernel.Agents.Orchestration --prerelease
// dotnet add package Microsoft.SemanticKernel.Agents.Runtime.InProcess --prerelease
using Microsoft.SemanticKernel.Agents.Orchestration.GroupChat;
using Microsoft.SemanticKernel.Agents.Runtime.InProcess;

var orchestration = new GroupChatOrchestration(
    new RoundRobinGroupChatManager { MaximumInvocationCount = 6 },   // toujours borner
    writerAgent, reviewerAgent);

var runtime = new InProcessRuntime();
await runtime.StartAsync();
var result = await orchestration.InvokeAsync("Rédigez un article sur...", runtime);
Console.WriteLine(await result.GetValueAsync(TimeSpan.FromSeconds(120)));
await runtime.RunUntilIdleAsync();
```

Arrêt sur approbation : dériver `RoundRobinGroupChatManager` et redéfinir `ShouldTerminate`.

### 7. Filters — middleware d'interception

```csharp
// Logging + sécurité sur chaque appel de fonction
public sealed class SafetyFilter(ILogger<SafetyFilter> logger) : IFunctionInvocationFilter
{
    public async Task OnFunctionInvocationAsync(
        FunctionInvocationContext context,
        Func<FunctionInvocationContext, Task> next)
    {
        // Noms des arguments seulement : les valeurs peuvent contenir des données personnelles
        logger.LogInformation("[CALL] {Plugin}.{Function} — args: {Args}",
            context.Function.PluginName, context.Function.Name, string.Join(",", context.Arguments.Names));

        await next(context);  // exécution effective

        logger.LogInformation("[DONE] {Plugin}.{Function}", context.Function.PluginName, context.Function.Name);
    }
}

builder.Services.AddSingleton<IFunctionInvocationFilter, SafetyFilter>();
// Également : IPromptRenderFilter (modifie le prompt rendu avant envoi) et
// IAutoFunctionInvocationFilter (compteurs d'itérations, context.Terminate = true pour arrêter la boucle)
```

### 8. Memory et RAG

Les Memory Stores (`ISemanticTextMemory`, `MemoryBuilder`, `VolatileMemoryStore`) sont **hérités** : utiliser les Vector Stores (`Microsoft.Extensions.VectorData`).

```csharp
// dotnet add package CommunityToolkit.VectorData.InMemory
// dotnet add package Microsoft.Extensions.AI.OpenAI
internal class DocChunk
{
    [VectorStoreKey] public string Id { get; set; } = "";
    [VectorStoreData] public string Text { get; set; } = "";
    // Typé string : le store génère le vecteur à l'écriture (1536 = text-embedding-3-small)
    [VectorStoreVector(1536)] public string Embedding => Text;
}

var embeddings = new OpenAIClient(apiKey)
    .GetEmbeddingClient("text-embedding-3-small").AsIEmbeddingGenerator();

// Dev : in-memory. Production : Azure AI Search, Qdrant, PgVector…
var store = new InMemoryVectorStore(new() { EmbeddingGenerator = embeddings });
var docs = store.GetCollection<string, DocChunk>("docs");
await docs.EnsureCollectionExistsAsync();
await docs.UpsertAsync(new DocChunk { Id = "doc1", Text = "Contenu du document..." });

await foreach (var r in docs.SearchAsync("question utilisateur", top: 3))
    Console.WriteLine($"Score: {r.Score:F2} — {r.Record.Text}");
```

**Stores production recommandés** : Azure AI Search (intégration native Azure), Qdrant (self-hosted open-source), Redis (faible latence).

### 9. Intégration enterprise

| Besoin | Solution SK |
|--------|------------|
| Auth sans clé API | `ManagedIdentityCredential` |
| Persistance historique | `ChatHistory` sérialisé en JSON dans Cosmos DB |
| RAG vectoriel | Azure AI Search via `AzureAISearchVectorStore` |
| Observabilité | `IFunctionInvocationFilter` + OpenTelemetry |
| Tests unitaires | Mock `IChatCompletionService` avec Moq |

Test unitaire sans appel LLM réel :
```csharp
var mockChat = new Mock<IChatCompletionService>();
mockChat.Setup(s => s.GetChatMessageContentsAsync(It.IsAny<ChatHistory>(), It.IsAny<PromptExecutionSettings>(), It.IsAny<Kernel>(), It.IsAny<CancellationToken>()))
    .ReturnsAsync([new ChatMessageContent(AuthorRole.Assistant, "réponse mockée")]);

var builder = Kernel.CreateBuilder();
builder.Services.AddSingleton<IChatCompletionService>(mockChat.Object);   // injecter le mock
var kernel = builder.Build();
```

## Garde-fous et anti-patterns

- **Descriptions `[Description]` vagues** → le LLM appelle la mauvaise fonction ou hallucine des paramètres. Toujours être précis et inclure un exemple dans la description si le format est non-trivial.
- **Exception non catchée dans un `KernelFunction`** → interrompt le loop du LLM. Toujours retourner une `string` d'erreur descriptive.
- **`Kernel` instancié `new Kernel()` dans ASP.NET Core** → pas de cycle de vie, pas de DI, pas testable. Utiliser `services.AddKernel()`.
- **Function calling sans restriction** → `FunctionChoiceBehavior.Auto()` expose toutes les fonctions enregistrées, y compris destructives. Passer une liste `functions:` (en Python : `filters={"included_plugins": [...]}`) ou séparer les kernels par scope.
- **`Auto()` sans borne** → SK n'arrête la boucle qu'après 128 tours. Compter les itérations dans un `IAutoFunctionInvocationFilter` et poser `context.Terminate = true`, et passer un `CancellationToken` avec délai.
- **Versionner les prompts comme du texte** → les fichiers `skprompt.txt` et `config.json` sont du code. Les inclure dans la CI, les tester avec des cas de régression automatisés.
- **Store en mémoire en production** → `InMemoryVectorStore` ne persiste pas entre les redémarrages. Remplacer par un store durable dès le premier déploiement.

## Bonnes pratiques

- Rester sur la **dernière 1.x** de SK (correctifs de sécurité) et planifier le passage à Agent Framework.
- Activer **OpenTelemetry** : SK émet des spans pour chaque invocation de fonction — intégrer avec Azure Monitor ou Jaeger.
- **Séparer les kernels par agent** dans une orchestration : chaque agent peut avoir son propre modèle et ses propres plugins sans interférence.
- **`KernelArguments` est un dictionnaire modifiable, pas thread-safe** : en créer un par requête, et un `ChatHistory` par session utilisateur.
- Définir `MaxTokens` dans chaque `execution_settings` des prompts templates — sans limite, un résumé peut consommer tout le contexte.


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
