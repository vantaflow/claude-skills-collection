---
name: api-gateway-kong-api-gateway
description: Configuration de Kong API Gateway — services, routes, plugins, rate limiting, authentification et monitoring. À utiliser quand l'utilisateur configure Kong, gère des APIs avec Kong ou implémente des plugins. Se déclenche aussi avec "Kong", "Kong Gateway", "Kong plugin", "Kong route", "API gateway Kong", "kong.yml", "Kong declarative". Also triggers on "Kong plugins", "API gateway with Kong".
---

# Kong API Gateway

## Workflow en 6 étapes

### 1. Choisir le mode de déploiement

| Critère | DB-less (declarative) | DB (PostgreSQL) |
|---|---|---|
| Environnement immutable / GitOps | Oui | Non |
| Plugin `oauth2`, modification par l'Admin API | Non | Oui |
| Multi-noeud avec sync dynamique | Non | Oui |
| Démarrage simple (Docker, K8s) | Oui | Non |

Règle : choisir **DB-less** par défaut. Passer en mode DB uniquement s'il faut modifier la configuration à chaud par l'Admin API ou Kong Manager (en lecture seule en DB-less), ou utiliser un plugin qui stocke des données (`oauth2`). Avec Konnect, la base est chez Kong : les data planes n'en ont pas.

### 2. Écrire le kong.yml (DB-less)

```yaml
_format_version: "3.0"
_transform: true   # défaut ; false = les secrets (ex. mots de passe basic-auth) sont déjà hachés dans ce fichier

services:
  - name: payment-service
    url: http://payment-api:8080
    connect_timeout: 5000
    write_timeout: 60000
    read_timeout: 60000
    retries: 3
    routes:
      - name: payment-route
        paths:
          - /api/payments
        methods: [GET, POST, PUT, DELETE]
        strip_path: true
        preserve_host: false
    plugins:
      - name: rate-limiting
        config:
          minute: 100
          policy: redis
          redis:               # redis_host / redis_port sont dépréciés (retirés en 4.0)
            host: redis
            port: 6379
      - name: jwt
        config:
          claims_to_verify: [exp]
          key_claim_name: kid

  - name: order-service
    url: http://order-api:8080
    routes:
      - name: order-route
        paths: [/api/orders]
        strip_path: true
    plugins:
      - name: rate-limiting
        config:
          minute: 200
          policy: local          # local si pas de Redis, attention au multi-noeud
      - name: cors
        config:
          origins: [https://app.company.com]
          methods: [GET, POST, OPTIONS]
          headers: [Authorization, Content-Type]
          exposed_headers: [X-Request-ID]
          credentials: true
          max_age: 3600

# Consumers (pour JWT / Key Auth)
consumers:
  - username: mobile-app
    jwt_secrets:
      - key: mobile-app-key
        algorithm: RS256
        rsa_public_key: |
          -----BEGIN PUBLIC KEY-----
          ...
          -----END PUBLIC KEY-----

# Plugins globaux (s'appliquent à toutes les routes)
plugins:
  - name: prometheus
    config:
      per_consumer: true
      status_code_metrics: true
      latency_metrics: true
  - name: correlation-id
    config:
      header_name: X-Request-ID
      generator: uuid#counter
      echo_downstream: true
  - name: http-log
    config:
      http_endpoint: http://log-aggregator:5044
      timeout: 1000
      keepalive: 60000
```

### 3. Valider et appliquer la configuration

```bash
# L'Admin API n'écoute que dans le conteneur (127.0.0.1) : lancer ces commandes depuis
# le conteneur (docker compose exec kong …) ou publier le port sur 127.0.0.1 de l'hôte seulement

# Valider la syntaxe AVANT de déployer
kong config parse kong.yml

# DB-less : rechargement à chaud via Admin API (pas de downtime)
curl -sX POST http://localhost:8001/config \
  -F config=@kong.yml

# DB : import initial
kong config db_import kong.yml

# Vérifier l'état après rechargement
curl -s http://localhost:8001/status | jq .
```

### 4. Démarrer Kong (Docker Compose)

```yaml
services:
  kong:
    image: kong:3.9          # dernière série open source publiée en image (correctifs jusqu'à 3.9.5, décembre 2026) ; les suivantes sont Enterprise (kong/kong-gateway, licence)
    environment:
      KONG_DATABASE: "off"
      KONG_DECLARATIVE_CONFIG: /etc/kong/kong.yml
      KONG_PROXY_LISTEN: "0.0.0.0:8000, 0.0.0.0:8443 ssl"
      KONG_ADMIN_LISTEN: "127.0.0.1:8001"   # jamais 0.0.0.0 en prod
      KONG_STATUS_LISTEN: "0.0.0.0:8100"    # lecture seule : /status et /metrics pour Prometheus (réseau interne, ne pas publier)
      KONG_LOG_LEVEL: warn
      KONG_NGINX_WORKER_PROCESSES: auto
      KONG_PLUGINS: bundled              # ou liste explicite
    ports:
      - "8000:8000"    # HTTP proxy
      - "8443:8443"    # HTTPS proxy
    volumes:
      - ./kong.yml:/etc/kong/kong.yml:ro
    healthcheck:
      test: ["CMD", "kong", "health"]
      interval: 10s
      timeout: 5s
      retries: 3

  # Redis pour rate-limiting distribué (multi-noeud obligatoire)
  redis:
    image: redis:7-alpine
    command: redis-server --save "" --appendonly no
```

### 5. Opérations courantes via Admin API

```bash
# Lister / inspecter
curl -s http://localhost:8001/services | jq '.data[].name'
curl -s http://localhost:8001/routes   | jq '.data[] | {name, paths}'
curl -s http://localhost:8001/plugins  | jq '.data[] | {name, enabled}'

# Désactiver un plugin à chaud — mode DB seulement ; en DB-less (Admin API en lecture seule),
# mettre enabled: false dans kong.yml puis recharger
PLUGIN_ID=$(curl -s http://localhost:8001/plugins?name=jwt | jq -r '.data[0].id')
curl -sX PATCH http://localhost:8001/plugins/$PLUGIN_ID \
  -d enabled=false

# Tester une route (proxy sur port 8000)
# (-i et non -I : -I envoie un HEAD, absent de methods, donc 404)
curl -si -H "Authorization: Bearer <token>" http://localhost:8000/api/payments

# Recharger la config sans downtime (DB-less)
curl -sX POST http://localhost:8001/config -F config=@kong.yml | jq .
```

### 6. Monitoring et observabilité

```bash
# Métriques Prometheus (Status API, :8100/metrics)
curl -s http://kong:8100/metrics | grep kong_http

# Règle Prometheus à ajouter dans prometheus.yml :
# - job_name: kong
#   static_configs:
#     - targets: ['kong:8100']

# Grafana dashboard ID officiel Kong : 7424
```

## Plugins essentiels — tableau de décision

| Plugin | Quand l'utiliser | Scope recommandé |
|---|---|---|
| `rate-limiting` | Toutes les routes publiques | Par route (sinon trop permissif) |
| `rate-limiting-advanced` (Enterprise) | Fenêtres glissantes, quotas par consumer | Par route / consumer |
| `jwt` | Auth stateless, microservices | Par route |
| `oauth2` (mode DB seulement) | Auth déléguée, portail dev | Par service |
| `key-auth` | API B2B simple, M2M | Par route |
| `acl` | Restriction par groupe après auth | Après `jwt`/`key-auth` |
| `cors` | APIs consommées depuis un browser | Par route |
| `ip-restriction` | Whitelist/blacklist CIDRs | Par route/service |
| `request-transformer` | Ajouter/supprimer headers avant upstream | Par route |
| `response-transformer` | Masquer headers internes | Par route |
| `prometheus` | Métriques latence, codes HTTP | Global |
| `correlation-id` | Traçabilité distribuée | Global (toujours) |
| `http-log` / `file-log` | Centralisation des logs | Global ou par service |
| `proxy-cache` | Réduire la charge upstream (GET) | Par route |
| `bot-detection` | Bloquer les crawlers/bots | Global |

## Anti-patterns et pièges

**Rate limiting sans Redis en multi-noeud** : `policy: local` compte par noeud Kong, pas globalement. Avec 3 réplicas, un client peut envoyer 3× le quota. Toujours utiliser `policy: redis` dès qu'il y a plus d'une instance.

**Admin API exposée publiquement** : `KONG_ADMIN_LISTEN: 0.0.0.0:8001` est une faille critique. Restreindre à `127.0.0.1` ou un réseau interne, puis protéger avec `ip-restriction` ou mTLS.

**Plugin `cors` avec `origins: ["*"]` et `credentials: true`** : combinaison invalide côté navigateur (CORS spec). Toujours lister les origines explicitement si `credentials: true`.

**strip_path mal configuré** : si `strip_path: false` et que le service upstream ne s'attend pas au préfixe `/api/payments`, toutes les requêtes retournent 404. Valider avec `curl -v`.

**Order des plugins** : Kong applique les plugins dans l'ordre de priorité interne (pas l'ordre du YAML). `GET /` liste la priorité de chaque plugin (`plugins.available_on_server`) : `jwt` (1450) s'exécute bien avant `acl` (950) et `rate-limiting` (910).

**Timeouts trop courts sur des endpoints batch** : `read_timeout: 60000` (60 s) par défaut. Pour des imports lourds, créer un **service** dédié à ces routes avec un `read_timeout` plus long : ce réglage appartient au service, pas à la route ni à un plugin.

**Rechargement DB-less sans validation préalable** : `POST /config` remplace **toute** la configuration. Un YAML invalide est refusé (erreur 400, l'ancienne reste active), mais un YAML valide et incomplet supprime les routes oubliées. Valider, puis relire le diff avant d'envoyer.

## Bonnes pratiques 2026

- Fixer la version image (`kong:3.9`, pas `kong:latest`) et la mettre à jour via une PR revue.
- Stocker `kong.yml` en Git, appliquer via CI/CD (`kong config parse` en étape de lint, `POST /config` en deploy).
- Pour Kubernetes, utiliser le **Kong Ingress Controller** (KIC 3.x) avec la Gateway API et les CRDs `KongPlugin`, `KongUpstreamPolicy` (`KongIngress` est déprécié) — évite de gérer le kong.yml manuellement.
- Activer HTTPS côté proxy (`8443`) avec TLS terminé sur Kong ; ne jamais laisser le trafic entre Kong et le client en HTTP en production.
- Séparer les plugins de sécurité (auth, rate limit) des plugins d'observabilité (logs, metrics) dans la configuration pour faciliter l'audit.
- Tester les règles de routing avec `curl -v --resolve` avant déploiement pour éviter les surprises `strip_path` / `preserve_host`.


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
