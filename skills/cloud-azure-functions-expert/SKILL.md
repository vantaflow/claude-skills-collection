---
name: cloud-azure-functions-expert
description: Développement Azure Functions incluant triggers, bindings, Durable Functions, deployment et monitoring. Se déclenche avec "Azure Functions", "function Azure", "Durable Functions", "serverless Azure", "trigger Azure". Also triggers on "serverless on Azure", "function triggers and bindings".
---

# Azure Functions Expert

## 1. Choisir le plan d'hébergement

| Plan | Cold start | Timeout max | VNET | Quand l'utiliser |
|---|---|---|---|---|
| Flex Consumption (Linux) | Réduit (instances *always ready*) | Illimité (30 min par défaut) | Oui | Choix par défaut pour toute nouvelle app serverless |
| Consumption (ancien plan) | Oui (~2-5 s .NET) | 10 min (5 par défaut) | Non | Apps existantes ; sous Linux : pas de .NET 10+, arrêt le 30/09/2028 |
| Premium (EP1-EP3) | Non (pre-warm) | Illimité | Oui (inbound + outbound) | Accès ressources privées, latence critique |
| Dedicated (App Service) | Non | Illimité | Oui | Coexistence avec une App Service existante |

**Décision rapide :** accès à un VNet privé → Flex Consumption ou Premium. Latence < 200 ms en P99 → Premium EP2+. Budget strict, trafic faible → Flex Consumption. Sur tous les plans, une fonction HTTP doit répondre en moins de 230 s : au-delà, Durable Functions.

## 2. Créer et structurer un projet

```bash
# .NET 10 (LTS) isolated worker
func init MyFunctionApp --worker-runtime dotnet-isolated --target-framework net10.0
cd MyFunctionApp
func new --name HttpTriggerExample --template "HTTP trigger" --authlevel anonymous

# Node.js v4 programming model
func init MyApp --worker-runtime node --language typescript --model V4
func new --name QueueProcessor --template "Azure Queue Storage trigger"

# Lancer localement
func start
```

Structure recommandée .NET :
```
MyFunctionApp/
├── Program.cs          ← DI + middleware
├── Functions/
│   ├── HttpApi.cs
│   └── QueueProcessor.cs
├── Services/           ← Logique métier injectable
└── local.settings.json ← JAMAIS commité
```

## 3. Configurer les triggers et bindings

Règle : déclarer les bindings en attributs, pas de SDK explicite dans la fonction.

```csharp
// HTTP → Blob output binding (isolated) ; {name} vient de la route
[Function("ProcessUpload")]
[BlobOutput("output-container/{name}.json", Connection = "AzureWebJobsStorage")]
public string Run(
    [HttpTrigger(AuthorizationLevel.Function, "post", Route = "uploads/{name}")] HttpRequestData req,
    string name,
    FunctionContext context)
{
    var log = context.GetLogger<HttpApi>();
    // Pas d'IBlobClient ici — le binding gère l'écriture
    return JsonSerializer.Serialize(new { name, ts = DateTime.UtcNow });
}
```

Triggers courants et leurs pièges :

| Trigger | Piège principal |
|---|---|
| Timer (CRON) | `0 */5 * * * *` = toutes les 5 min ; expression à 6 champs (secondes en tête) |
| Service Bus | `maxConcurrentCalls` par défaut = 16 ; throttler selon la charge aval |
| Cosmos DB change feed | Checkpoint stocké dans un conteneur lease dédié — le créer avant le déploiement |
| Event Grid | Valider le webhook endpoint avec la réponse 200 + `validationResponse` |
| Blob (polling) | Latence jusqu'à 10 min sur Consumption ; préférer Event Grid Blob Created |

## 4. Implémenter avec injection de dépendances

```csharp
// Program.cs — isolated worker
var host = new HostBuilder()
    .ConfigureFunctionsWorkerDefaults(worker =>
    {
        worker.UseMiddleware<ExceptionHandlingMiddleware>();
    })
    .ConfigureServices((ctx, services) =>
    {
        services.AddSingleton<IMyService, MyService>();
        // paquet Microsoft.Extensions.Azure
        services.AddAzureClients(clients =>
            clients.AddSecretClient(new Uri(ctx.Configuration["KeyVaultUri"]!)));
        // Application Insights via OpenTelemetry (Microsoft.Azure.Functions.Worker.OpenTelemetry
        // + Azure.Monitor.OpenTelemetry.Exporter)
        services.AddOpenTelemetry().UseFunctionsWorkerDefaults().UseAzureMonitorExporter();
    })
    .Build();

host.Run();
```

Ne jamais utiliser `static` pour les clients HTTP — injecter `IHttpClientFactory` :

```csharp
services.AddHttpClient<IExternalApi, ExternalApiClient>(c =>
    c.BaseAddress = new Uri(config["ExternalApiUrl"]!));
```

## 5. Durable Functions — patterns clés

```csharp
// Fan-out / Fan-in
[Function("FanOutOrchestrator")]
public async Task<List<string>> Run(
    [OrchestrationTrigger] TaskOrchestrationContext ctx)
{
    var items = await ctx.CallActivityAsync<string[]>("GetItems", null);
    var tasks = items.Select(i => ctx.CallActivityAsync<string>("ProcessItem", i));
    return (await Task.WhenAll(tasks)).ToList();
}

// Attente événement externe (human-in-the-loop)
// Délai dépassé → TaskCanceledException, à intercepter pour traiter l'absence de réponse
var approved = await ctx.WaitForExternalEvent<bool>("ApprovalEvent",
    timeout: TimeSpan.FromDays(3));
if (!approved) ctx.SetCustomStatus("Rejected");
```

Choisir le bon pattern :

| Besoin | Pattern Durable |
|---|---|
| Enchaîner N étapes séquentielles | Function chaining |
| Paralléliser puis agréger | Fan-out/fan-in |
| Poller un état externe | Monitor pattern (retry avec timer) |
| Approbation humaine | External event + timeout |
| Compteurs distribués | Durable Entities |

## 6. Sécuriser

```bash
# Activer la managed identity et lui donner accès au Key Vault (RBAC, défaut des nouveaux coffres)
az functionapp identity assign --name MyFunc --resource-group MyRG
az role assignment create --assignee <principalId> --role "Key Vault Secrets User" \
  --scope "$(az keyvault show --name MyKV --query id --output tsv)"

# Référencer un secret dans App Settings (pas de code pour lire le KV)
az functionapp config appsettings set --name MyFunc --resource-group MyRG \
  --settings "DbPassword=@Microsoft.KeyVault(SecretUri=https://mykv.vault.azure.net/secrets/DbPassword/)"
```

- Auth level `Function` (clé par fonction) pour les webhooks tiers ; `Anonymous` uniquement derrière APIM avec policy d'auth.
- Activer Easy Auth (Entra ID) pour les APIs internes.
- Restreindre les IP entrantes avec `ipSecurityRestrictions` si le plan le permet.

## 7. Déployer

```yaml
# GitHub Actions — déploiement zero-downtime avec slots
- name: Deploy to staging slot
  uses: Azure/functions-action@c5060b3b8bb1ebbcb531abd00c822ecbaa8ea656  # v1.5.7
  with:
    app-name: MyFunctionApp
    slot-name: staging
    publish-profile: ${{ secrets.AZURE_FUNCTIONAPP_PUBLISH_PROFILE_STAGING }}

- name: Swap slots
  run: |
    az functionapp deployment slot swap \
      --name MyFunctionApp --resource-group MyRG \
      --slot staging --target-slot production
```

Flex Consumption : pas de deployment slots (au 01/01/2027) — utiliser la stratégie *rolling updates* (en préversion) et une application séparée pour le staging.

```bash
# Déploiement Bicep (IaC recommandé)
az deployment group create \
  --resource-group MyRG \
  --template-file infra/functionapp.bicep \
  --parameters env=prod
```

## 8. Monitorer

```bash
# Activer Application Insights
az functionapp config appsettings set --name MyFunc --resource-group MyRG \
  --settings APPLICATIONINSIGHTS_CONNECTION_STRING="<connexion_string>"
```

```kusto
// Top 5 fonctions les plus lentes (30 dernières minutes)
requests
| where timestamp > ago(30m)
| summarize avg(duration), p99=percentile(duration, 99), count() by name
| order by p99 desc | take 5
```

Métriques à alerter :

| Métrique | Seuil indicatif |
|---|---|
| Taux d'échec (`requests` avec `success == false`) | > 1 % → alerte critique |
| `InstanceCount` (Premium) | Proche du max configuré → scale-out |
| Cold start duration | > 3 s en moyenne → passer Premium |
| Instances Durable anciennes en `Running` / `Pending` | Stagnation → vérifier les leases |

## Garde-fous et anti-patterns

- **Ne jamais stocker d'état dans des champs statiques** — les instances sont recyclées; utiliser Durable Entities, Redis ou Cosmos DB.
- **Ne pas dépasser 10 min sur Consumption** (5 min par défaut, à relever dans `host.json`) — découper avec Durable Functions.
- **Éviter le polling Blob trigger sur Consumption** pour des événements temps réel — latence jusqu'à 10 min; préférer Event Grid.
- **Ne pas hard-coder les connection strings** — toujours passer par Application Settings + Key Vault reference.
- **Ne pas utiliser le in-process model .NET** — support terminé le 10 novembre 2026 ; migrer les apps restantes vers l'isolated worker.
- **Attention aux cold starts Cosmos DB change feed** — le conteneur `leases` doit exister avant le premier démarrage, sinon l'exception est silencieuse.
- **Surveiller les messages empoisonnés** — après 5 essais (`maxDequeueCount`), un message Queue Storage part dans `<file>-poison` ; sur Service Bus, `MaxDeliveryCount` (10 par défaut) l'envoie en dead-letter queue. Sans alerte sur ces files, la perte passe inaperçue.
- **Éviter les `Task.Delay` dans les orchestrators Durable** — utiliser `ctx.CreateTimer` pour garantir la rejouabilité.

## Bonnes pratiques 2026

- Migrer vers **Flex Consumption** dès que le support VNET est requis — meilleure densité et scaling que Premium à coût équivalent.
- Adopter le **modèle isolated worker** partout, en .NET 10 (LTS ; .NET 8 et 9 ne sont plus supportés depuis le 10/11/2026) — middleware, DI propre, tests unitaires sans dépendance au SDK host.
- Utiliser **Deployment Stacks** (Bicep) pour gérer les ressources Functions + Storage + APIM comme une unité atomique.
- Activer **Managed Identity** systématiquement — supprimer toutes les connection strings avec clé d'accès au profit du rôle RBAC (ex : `Storage Blob Data Contributor`).
- Configurer **Health Check endpoint** sur le Premium Plan pour le swap automatique des slots avec validation.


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
