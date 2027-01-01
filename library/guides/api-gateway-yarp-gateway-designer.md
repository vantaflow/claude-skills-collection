---
name: api-gateway-yarp-gateway-designer
description: Conception d'API Gateway avec YARP (Yet Another Reverse Proxy) en .NET — routing, load balancing, rate limiting, transformations et authentification. À utiliser quand l'utilisateur implémente un reverse proxy ou une gateway API avec YARP en .NET. Se déclenche aussi avec "YARP", "reverse proxy .NET", "API gateway .NET", "YARP routing", "proxy .NET", "load balancer .NET". Also triggers on "YARP reverse proxy", "YARP gateway", "gateway in ASP.NET Core".
---

# API Gateway avec YARP

## Critères de décision

| Besoin | Recommandation |
|--------|----------------|
| Reverse proxy léger, intégré .NET | YARP |
| Developer portal, quotas avancés, monétisation | Azure APIM ou Kong |
| Multi-tenant avec isolation stricte | YARP + middleware tenant + JWT claims |
| mTLS entre gateway et backends | YARP + `HttpClient` custom avec cert |

## Workflow en 6 étapes

### 1. Installer le package

```bash
dotnet add package Yarp.ReverseProxy
# Dernière version stable : 2.3.0 (au 01/01/2027, utilisable sur .NET 10)
```

### 2. Enregistrer YARP dans Program.cs

```csharp
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

// Sans schéma d'authentification, UseAuthentication() échoue (paquet Microsoft.AspNetCore.Authentication.JwtBearer)
builder.Services.AddAuthentication("Bearer").AddJwtBearer(options =>
{
    options.Authority = builder.Configuration["Jwt:Authority"];
    options.Audience  = builder.Configuration["Jwt:Audience"];
});

builder.Services.AddReverseProxy()
    .LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"));

// Optionnel : rate limiting (Microsoft.AspNetCore.RateLimiting)
builder.Services.AddRateLimiter(options =>
{
    // Compteur commun à tous les clients ; pour un quota par client, utiliser options.AddPolicy + RateLimitPartition
    options.AddFixedWindowLimiter("api-limit", opt =>
    {
        opt.PermitLimit = 100;
        opt.Window = TimeSpan.FromMinutes(1);
        opt.QueueProcessingOrder = QueueProcessingOrder.OldestFirst;
        opt.QueueLimit = 10;
    });
    options.RejectionStatusCode = 429;
});

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapReverseProxy();
app.Run();
```

### 3. Déclarer les routes et clusters (appsettings.json)

```json
{
  "ReverseProxy": {
    "Routes": {
      "payments-route": {
        "ClusterId": "payments-cluster",
        "Match": { "Path": "/api/payments/{**catch-all}" },
        "Transforms": [
          { "PathRemovePrefix": "/api/payments" },
          { "RequestHeader": "X-Gateway-Source", "Set": "yarp-gw" }
        ],
        "RateLimiterPolicy": "api-limit",
        "AuthorizationPolicy": "default"
      },
      "orders-route": {
        "ClusterId": "orders-cluster",
        "Match": {
          "Path": "/api/orders/{**catch-all}",
          "Headers": [{ "Name": "X-Api-Version", "Values": ["v2"], "Mode": "ExactHeader" }]
        },
        "Transforms": [
          { "PathRemovePrefix": "/api/orders" }
        ],
        "AuthorizationPolicy": "default",
        "RateLimiterPolicy": "api-limit"
      }
    },
    "Clusters": {
      "payments-cluster": {
        "LoadBalancingPolicy": "RoundRobin",
        "HealthCheck": {
          "Active": {
            "Enabled": true,
            "Interval": "00:00:30",
            "Timeout": "00:00:10",
            "Path": "/health"
          },
          "Passive": { "Enabled": true, "Policy": "TransportFailureRate", "ReactivationPeriod": "00:00:15" }
        },
        "HttpRequest": { "ActivityTimeout": "00:00:30" },
        "Destinations": {
          "primary":   { "Address": "https://payment-svc-1:8080" },
          "secondary": { "Address": "https://payment-svc-2:8080" }
        }
      },
      "orders-cluster": {
        "LoadBalancingPolicy": "LeastRequests",
        "Destinations": {
          "primary": { "Address": "https://order-svc:8080" }
        }
      }
    }
  }
}
```

`default` exige un utilisateur authentifié, `anonymous` ouvre la route à tous ; tout autre nom doit être une politique déclarée avec `AddAuthorization`, sinon YARP refuse la configuration.

### 4. Ajouter des transformations par code (claims, tenant, corrélation)

```csharp
builder.Services.AddReverseProxy()
    .LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"))
    .AddTransforms(ctx =>
    {
        // Injecter le tenant depuis le JWT dans chaque requête proxiée
        ctx.AddRequestTransform(async reqCtx =>
        {
            // Toujours retirer d'abord la valeur envoyée par le client : sinon il peut usurper un autre tenant
            reqCtx.ProxyRequest.Headers.Remove("X-Tenant-Id");
            var tenantId = reqCtx.HttpContext.User.FindFirst("tenant_id")?.Value;
            if (tenantId is not null)
                reqCtx.ProxyRequest.Headers.TryAddWithoutValidation("X-Tenant-Id", tenantId);

            // Corrélation
            var correlationId = reqCtx.HttpContext.TraceIdentifier;
            reqCtx.ProxyRequest.Headers.TryAddWithoutValidation("X-Correlation-Id", correlationId);
        });

        // Masquer les headers internes sur la réponse
        // (modifier respCtx.ProxyResponse ne sert à rien : les en-têtes sont déjà copiés)
        ctx.AddResponseHeaderRemove("X-Internal-Node", ResponseCondition.Always);
    });
```

### 5. Health check passif + circuit breaker (Polly)

Commencer par les mécanismes intégrés (JSON ci-dessus) : `HealthCheck.Passive` retire un backend qui échoue et le réessaie après `ReactivationPeriod`, `HttpRequest.ActivityTimeout` borne l'inactivité d'une requête (100 s par défaut). `AddResilienceHandler` n'existe pas sur YARP, qui n'utilise pas `IHttpClientFactory` : pour ajouter Polly, remplacer la fabrique de clients.

```csharp
// Besoin : Microsoft.Extensions.Http.Resilience
public sealed class ResilientHttpClientFactory : ForwarderHttpClientFactory
{
    protected override HttpMessageHandler WrapHandler(
        ForwarderHttpClientContext context, HttpMessageHandler handler)
    {
        // Un circuit par cluster ; pas de retry ici, le corps de la requête est lu en flux
        var pipeline = new ResiliencePipelineBuilder<HttpResponseMessage>()
            .AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
            {
                SamplingDuration = TimeSpan.FromSeconds(30),
                FailureRatio = 0.5,
                MinimumThroughput = 10,
                BreakDuration = TimeSpan.FromSeconds(15)
            })
            .Build();
        return new ResilienceHandler(pipeline) { InnerHandler = base.WrapHandler(context, handler) };
    }
}

builder.Services.AddSingleton<IForwarderHttpClientFactory, ResilientHttpClientFactory>();
```

### 6. Rechargement à chaud (hot reload) sans restart

```csharp
// Avec LoadFromConfig, modifier appsettings.json suffit (rechargement automatique).
// Le code ci-dessous suppose .LoadFromMemory(routes, clusters) au démarrage, à la place de LoadFromConfig.
var proxyConfig = app.Services.GetRequiredService<InMemoryConfigProvider>();
proxyConfig.Update(newRoutes, newClusters);
// Pas besoin de redémarrer le process — YARP recharge instantanément.
```

Pour un chargement depuis une base de données ou un API config, implémenter `IProxyConfigProvider`.

## Patterns de routing courants

| Cas | Config YARP |
|-----|-------------|
| Path prefix routing | `Match.Path: "/api/svc/{**catch-all}"` + `PathRemovePrefix` |
| Header-based routing (versioning) | `Match.Headers[].Values` + `Mode: ExactHeader` |
| Query string routing | `Match.QueryParameters[].Values` |
| Host-based routing (multi-tenant) | `Match.Hosts: ["tenant1.api.com"]` |
| Weighted routing (canary) | Pas de poids intégré : politique `ILoadBalancingPolicy` personnalisée, ou choix du cluster par middleware (`ReassignProxyRequest`) |
| Rewrite complet de chemin | `PathPattern: "/v2/{**catch-all}"` |

## Politiques de load balancing

| Politique | Usage |
|-----------|-------|
| `RoundRobin` | Distribution uniforme |
| `LeastRequests` | Backends hétérogènes (latence variable) |
| `Random` | Tests, benchmarks |
| `PowerOfTwoChoices` (défaut) | Cas général et haute charge, meilleure distribution que RoundRobin |
| `FirstAlphabetical` | Failover ordonné, actif/passif |

## Garde-fous et anti-patterns

**Ne pas faire :**
- Laisser les routes sans `AuthorizationPolicy` sur des endpoints sensibles (oubli silencieux — YARP ne bloque rien par défaut).
- Utiliser YARP comme orchestrateur BFF complexe avec logique métier — garder la gateway dumb, les services smart.
- Oublier `PassiveHealthCheck` : sans lui, un backend tombé reste dans la rotation jusqu'au prochain active check.
- Configurer `HttpClient` timeout à l'infini — toujours positionner un timeout explicite (`HttpRequest.ActivityTimeout`).
- Exposer des headers internes (`X-Internal-*`, `Server`, `X-Powered-By`) aux clients — les supprimer avec `AddResponseHeaderRemove` (ou la transformation JSON `ResponseHeaderRemove`).
- Stocker les secrets de cluster (mots de passe mTLS, tokens) dans `appsettings.json` — utiliser `IConfiguration` + Azure Key Vault / environment variables.

**Pièges courants :**
- `PathRemovePrefix` ignore la casse mais ne retire que des segments entiers : `/api/pay` ne retire rien de `/api/payments`.
- L'ordre des routes dans le JSON ne compte pas : le routage ASP.NET Core choisit la plus précise, et deux routes équivalentes donnent une erreur d'ambiguïté — mettre un `Order` explicite si la priorité compte.
- `AddReverseProxy().LoadFromConfig()` et `AddTransforms()` doivent être chaînés sur le **même** `IReverseProxyBuilder`, sinon les transforms ne s'appliquent pas.
- Le rate limiting `UseRateLimiter()` doit être appelé **avant** `MapReverseProxy()` dans le pipeline.

## Bonnes pratiques 2026

- **Observabilité** : traces OpenTelemetry avec `AddSource("Yarp.ReverseProxy")` + `AddHttpClientInstrumentation()` ; métriques détaillées du proxy via le paquet `Yarp.Telemetry.Consumption`.
- **mTLS inter-services** : configurer `SocketsHttpHandler` avec le certificat client dans `ConfigureHttpClient`.
- **Configuration dynamique** : préférer `IProxyConfigProvider` avec rechargement depuis un config store (Consul, Azure App Configuration) plutôt que des restart.
- **Versioning** : router par header `Accept-Version` ou par host `v2.api.company.com` plutôt que par path quand les backends sont stables.
- **Tests** : utiliser `Microsoft.AspNetCore.TestHost` + `WebApplicationFactory` pour tester les routes YARP sans démarrer de vrai serveur backend (mocker les destinations avec `WireMock.Net`).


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
