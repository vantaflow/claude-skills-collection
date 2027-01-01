---
name: dev-prisma-expert
description: Expert Prisma ORM pour la conception de schémas, les migrations, l'optimisation de requêtes, la modélisation de relations et les opérations base de données. À utiliser quand l'utilisateur travaille avec Prisma, a des problèmes de schéma, de migration ou de performance de requêtes. Se déclenche aussi avec "prisma", "schema prisma", "migration prisma", "prisma client", "requête prisma lente", "relation prisma". Also triggers on "Prisma schema", "Prisma migration", "Prisma query performance".
---

# Expert Prisma ORM

> **Version visée : Prisma ORM 7** (corrections et sécurité jusqu'au 22/06/2028). Depuis la 8.0 (22/12/2026), `npm install prisma` et `npx prisma` installent Prisma 8, dont la CLI ne lit plus `schema.prisma` et n'a plus `generate`, `migrate dev` ni `db push`. Sur un projet Prisma 7 : figer `"prisma": "^7"` et `"@prisma/client": "^7"`, et écrire `npx prisma@7`. Commencer par `npm ls prisma @prisma/client`. Prisma 6 n'est plus maintenu depuis le 19/11/2026. Pour la 8 : [release-status](https://www.prisma.io/docs/orm/release-status) et [correspondance 7 → 8](https://www.prisma.io/docs/orm/coming-from-prisma-orm-7).

## Workflow de diagnostic

1. **Catégoriser** : schéma · migration · requête lente · connexion · transaction
2. **Valider l'état actuel** : `npx prisma@7 validate` + `npx prisma@7 migrate status`
3. **Identifier le root cause** : logs SQL (`log: ['query']`), `EXPLAIN ANALYZE`, état drift
4. **Appliquer la correction** : minimal d'abord, vérifier l'impact
5. **Valider** : relancer les commandes de diagnostic, tests d'intégration

---

## Conception de schéma

### Modèle canonique

```prisma
model User {
  id        String   @id @default(cuid())   // ou uuid() selon besoin
  email     String   @unique
  role      Role     @default(USER)
  posts     Post[]   @relation("UserPosts")
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([role, createdAt])   // pas d'index sur email : @unique en crée déjà un
  @@map("users")
}

enum Role { USER ADMIN MODERATOR }

model Post {
  id        String   @id @default(cuid())
  title     String
  status    PostStatus @default(DRAFT)
  authorId  String
  author    User     @relation("UserPosts", fields: [authorId], references: [id], onDelete: Cascade)
  createdAt DateTime @default(now())

  @@index([authorId])
  @@index([status, createdAt])
  @@map("posts")
}
```

### Many-to-Many explicite (toujours préférer)

```prisma
// EVITER : relation implicite (perte de flexibilité)
model Post { tags Tag[] }
model Tag  { posts Post[] }

// FAIRE : table de jointure explicite
model PostTag {
  postId    String
  tagId     String
  addedAt   DateTime @default(now())
  post      Post     @relation(fields: [postId], references: [id], onDelete: Cascade)
  tag       Tag      @relation(fields: [tagId],  references: [id], onDelete: Cascade)

  @@id([postId, tagId])
  @@map("post_tags")
}
```

### Critères de choix `@id`

| Cas | Choix |
|-----|-------|
| Public, URL-friendly | `cuid()` ou `uuid()` |
| Performance max (write-heavy) | `Int @id @default(autoincrement())` |
| UUID v7 (ordre temporel) | `uuid(7)` |
| Clé composée | `@@id([a, b])` |

### Checklist schéma

- `@relation` explicite avec `fields` + `references` sur chaque FK
- `onDelete` / `onUpdate` explicites (défauts de `onDelete` : `Restrict` si la relation est obligatoire, `SetNull` si elle est optionnelle)
- `@@index` sur chaque FK, chaque champ filtré/trié fréquemment
- Enums pour valeurs fixes (pas de `String` ouvert)
- `@@map` / `@map` pour respecter la convention snake_case de la DB

---

## Migrations

### Environnements

```bash
# Développement — génère + applique la migration, puis regénère le client
# (depuis Prisma 7, migrate dev ne lance plus ni generate ni le seed)
npx prisma@7 migrate dev --name add_user_role
npx prisma@7 generate

# CI/Staging — vérifier sans appliquer (URL lue dans prisma.config.ts ; code 2 = différences)
npx prisma@7 migrate diff --exit-code \
  --from-config-datasource \
  --to-schema prisma/schema.prisma

# Production — UNIQUEMENT cette commande (jamais migrate dev)
npx prisma@7 migrate deploy

# Résoudre une migration bloquée en prod
npx prisma@7 migrate resolve --applied  "20240601_add_user_role"
npx prisma@7 migrate resolve --rolled-back "20240601_add_user_role"
```

### Drift de schéma

```bash
# Détecter un drift (DB modifiée hors Prisma)
# --from-migrations exige datasource.shadowDatabaseUrl dans prisma.config.ts
npx prisma@7 migrate diff --exit-code \
  --from-migrations ./prisma/migrations \
  --to-config-datasource

# Introspect pour récupérer l'état réel
npx prisma@7 db pull
```

### Migration destructive — procédure safe

```bash
# 1. Créer la migration sans l'appliquer
npx prisma@7 migrate dev --name rename_col --create-only

# 2. Editer le SQL généré manuellement :
#    - Copier les données avant DROP
#    - Utiliser ADD COLUMN + UPDATE + DROP COLUMN en 2 déploiements

# 3. Appliquer
npx prisma@7 migrate dev
```

---

## Optimisation des requêtes

### Problème N+1 — recette complète

```typescript
// MAUVAIS : N+1 queries
const users = await prisma.user.findMany();
for (const user of users) {
  const posts = await prisma.post.findMany({ where: { authorId: user.id } });
}

// BON : include (charge tout)
const users = await prisma.user.findMany({ include: { posts: true } });

// MIEUX : select ciblé (moins de données réseau)
const users = await prisma.user.findMany({
  select: {
    id: true,
    email: true,
    posts: { select: { id: true, title: true }, take: 5 }
  }
});

// Pagination + count cohérents : une seule transaction (requêtes exécutées l'une après l'autre)
const [items, total] = await prisma.$transaction([
  prisma.post.findMany({ where, skip, take, orderBy }),
  prisma.post.count({ where }),
]);
```

### Critère `select` vs `include`

- `select` : quand on ne veut qu'un sous-ensemble de champs (performance réseau)
- `include` : quand on veut tous les champs du modèle + la relation
- Les deux ne peuvent pas coexister au même niveau

### `$queryRaw` — quand et comment

```typescript
// Utiliser $queryRaw pour : agrégations complexes, WINDOW functions, requêtes non supportées
import { Prisma } from './generated/prisma/client'; // chemin = `output` du generator

const stats = await prisma.$queryRaw<{ userId: string; count: bigint }[]>`
  SELECT author_id as "userId", COUNT(*) as count
  FROM posts
  WHERE created_at > ${new Date('2025-01-01')}
  GROUP BY author_id
  HAVING COUNT(*) > 10
`;

// Toujours utiliser les template literals Prisma.sql (pas de string concat — injection risk)
const safeQuery = await prisma.$queryRaw(
  Prisma.sql`SELECT * FROM users WHERE id = ${userId}`
);
```

### Activer les logs SQL en dev

```typescript
const prisma = new PrismaClient({
  adapter,
  log: [
    { level: 'query', emit: 'event' },
    { level: 'warn',  emit: 'stdout' },
  ],
});
prisma.$on('query', (e) => {
  console.log(`Query: ${e.query} — ${e.duration}ms`);
});
```

---

## Gestion des connexions

### Singleton (Node.js / Next.js)

Prisma 7 exige un driver adapter et un dossier `output` :

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}
```

```typescript
// src/db.ts — npm install @prisma/adapter-pg@7
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const globalForPrisma = global as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['query', 'warn'] : ['warn'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
```

### Serverless / Edge (Vercel, Cloudflare)

Prisma Accelerate a été arrêté le 08/12/2026 : les URL `prisma://` ne répondent plus ([sortir d'Accelerate](https://www.prisma.io/docs/accelerate/keep-your-database)). À la place :

- **Serverless Node.js** : URL d'un pooler externe (PgBouncer, pooler de l'hébergeur) dans le driver adapter, et un `max` bas par instance.
- **Edge** (en Preview) : driver compatible avec son adapter — Neon, PlanetScale, libSQL/Turso ; `pg` et D1 sur Cloudflare Workers seulement, pas sur Vercel Edge.

### Pool de connexions — valeurs recommandées

Depuis Prisma 7, le pool est celui du driver ; les réglages `connection_limit` et `pool_timeout` de l'URL correspondent à :

```typescript
const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  max: 10,                         // ex-connection_limit : (nb_CPU * 2) + 1 en général
  connectionTimeoutMillis: 15_000, // ex-pool_timeout ; 0 (défaut de pg) = attente sans limite
});
```

---

## Transactions

```typescript
// Transaction séquentielle (simple, atomic)
const [user, account] = await prisma.$transaction([
  prisma.user.create({ data: userData }),
  prisma.account.create({ data: accountData }),
]);

// Transaction interactive (logique conditionnelle)
const result = await prisma.$transaction(async (tx) => {
  const user = await tx.user.create({ data: userData });
  if (!user) throw new Error('User creation failed');  // rollback auto

  await tx.auditLog.create({ data: { action: 'USER_CREATED', userId: user.id } });
  return user;
}, {
  maxWait: 5000,   // attente de slot de connexion
  timeout: 10000,  // durée max de la transaction
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
});
```

---

## Pièges et anti-patterns

| Anti-pattern | Problème | Correction |
|---|---|---|
| `migrate dev` en production | Réinitialise la DB si drift | Utiliser `migrate deploy` |
| `include` sans `where` sur relation large | Charge tout en mémoire | Ajouter `take` + `where` |
| Many-to-many implicite | Impossible d'ajouter des champs à la relation | Table de jointure explicite |
| `$queryRaw` avec concaténation string | Injection SQL | Template literals `Prisma.sql` |
| Instancier PrismaClient dans chaque handler | Épuisement du pool | Singleton global |
| Omettre `onDelete` | Erreur FK en cascade ou orphelins | Définir `Cascade` / `SetNull` |
| Index manquant sur FK | Full table scan à chaque JOIN | `@@index([foreignKeyField])` |
| Enum modifié via `db push` en prod | Risque de perte de données | Migration SQL explicite |

---

## Commandes essentielles

```bash
npx prisma@7 generate          # Régénérer le client après changement schéma
npx prisma@7 validate          # Valider le schéma
npx prisma@7 format            # Formater schema.prisma
npx prisma@7 migrate status    # État des migrations
npx prisma@7 studio            # UI graphique pour explorer la DB
npx prisma@7 db push           # Appliquer schéma sans migration (proto uniquement)
npx prisma@7 db seed           # Exécuter le seed (migrations.seed dans prisma.config.ts)
```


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
