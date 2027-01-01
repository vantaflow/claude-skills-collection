---
name: dev-nextjs-guide
description: Développement d'applications Next.js avec App Router, Server Components, SSR, ISR, API routes et proxy (ex-middleware). Se déclenche avec "Next.js", "NextJS", "App Router", "Server Components", "SSR", "getServerSideProps". Also triggers on "Next.js App Router", "ISR and SSR".
---

# Guide Next.js (App Router — 2026)

## 1. Critères de décision stratégique

**Choix de la stratégie de rendu par page :**

Depuis Next.js 16, `create-next-app` active **Cache Components** (`cacheComponents: true`). Vérifier `next.config.ts` avant de choisir : avec cette option, `export const dynamic`, `revalidate` et `fetchCache` provoquent une erreur.

| Besoin | Stratégie | Avec `cacheComponents` (défaut des nouveaux projets) | Sans |
|---|---|---|---|
| Données dynamiques par requête | SSR | Rien à exporter : lecture non mise en cache, sous `<Suspense>` | `export const dynamic = 'force-dynamic'` |
| Données rarement modifiées | ISR | `'use cache'` + `cacheLife('minutes')` | `export const revalidate = 60` |
| Contenu totalement statique | SSG | `generateStaticParams` + `'use cache'` | `generateStaticParams` |
| Interactivité pure, auth client | CSR | `"use client"` + SWR/React Query | idem |

`export const runtime = 'edge'` est déprécié : garder le runtime Node.js par défaut.

**Quand utiliser `"use client"` :** uniquement pour `useState`, `useEffect`, event handlers DOM, hooks navigateur (`window`, `localStorage`). Tout le reste = Server Component.

---

## 2. Initialisation du projet

```bash
# Next.js 16 (Node 20.9+) avec TypeScript, Tailwind, App Router, ESLint
# Ajouter --no-cache-components pour garder l'ancien modèle de cache
npx create-next-app@latest my-app \
  --typescript --tailwind --app --eslint --src-dir --import-alias "@/*"

cd my-app && npm run dev
```

**Structure `src/app/` recommandée** (`next lint` n'existe plus : lancer ESLint directement) :
```
src/app/
  (marketing)/          # groupe de routes sans segment URL
    page.tsx
    layout.tsx
  (dashboard)/
    layout.tsx           # layout partagé dashboard
    analytics/page.tsx
    settings/page.tsx
  api/
    users/route.ts       # Route Handler REST
  globals.css
  layout.tsx             # Root layout (obligatoire)
  not-found.tsx
```

---

## 3. Server Components — data fetching

```tsx
// app/users/page.tsx — Server Component par défaut
import { cacheLife } from 'next/cache';

async function getUsers() {
  'use cache';
  cacheLife('minutes'); // re-valide toutes les 60 s
  // Sans cacheComponents : retirer ces deux lignes et passer { next: { revalidate: 60 } } à fetch,
  // qui ne met rien en cache par défaut
  const res = await fetch('https://api.example.com/users');
  if (!res.ok) throw new Error('Fetch failed');
  return res.json();
}

export default async function UsersPage() {
  const users = await getUsers(); // pas de useEffect, direct
  return <ul>{users.map(u => <li key={u.id}>{u.name}</li>)}</ul>;
}
```

**Parallel fetching (évite les waterfalls) :**
```tsx
export default async function DashboardPage() {
  const [users, stats] = await Promise.all([
    getUsers(),
    getStats(),
  ]);
  return <Dashboard users={users} stats={stats} />;
}
```

---

## 4. Server Actions — mutations de données

```tsx
// app/actions/user.ts
'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';

const CreateUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
});

type State = { error?: unknown };

export async function createUser(_prev: State, formData: FormData): Promise<State> {
  // Une Server Action est un endpoint public : vérifier ici la session ET les droits
  await requireAdmin(); // à écrire : lève une erreur ou redirige
  const parsed = CreateUserSchema.safeParse({
    name: formData.get('name'),
    email: formData.get('email'),
  });
  if (!parsed.success) return { error: parsed.error.flatten() };

  await db.user.create({ data: parsed.data });
  revalidatePath('/users'); // invalide le cache de la page
  return {};
}
```

```tsx
// Utilisation dans un form — composant client, pour afficher l'erreur renvoyée
'use client';
import { useActionState } from 'react';
import { createUser } from '@/app/actions/user';

export function CreateUserForm() {
  const [state, formAction, pending] = useActionState(createUser, {});
  return (
    <form action={formAction}>
      <input name="name" required />
      <input name="email" type="email" required />
      {state.error ? <p role="alert">Saisie invalide</p> : null}
      <button type="submit" disabled={pending}>Créer</button>
    </form>
  );
}
```

---

## 5. Route Handlers (API REST)

```ts
// app/api/users/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params; // params est une Promise (obligatoire depuis Next 16)
  const user = await db.user.findUnique({ where: { id } });
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(user);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireAdmin(); // comme une Server Action : session et droits vérifiés dans le handler
  const { id } = await params;
  await db.user.delete({ where: { id } });
  return new NextResponse(null, { status: 204 });
}
```

---

## 6. Proxy (ex-middleware) — redirections, headers

Next.js 16 renomme `middleware.ts` en `proxy.ts` et la fonction `middleware` en `proxy` (ancien nom déprécié ; runtime Node.js, non configurable). Le fichier se place au même niveau que `app/` : `src/proxy.ts` avec `--src-dir`, sinon il est ignoré.

```ts
// src/proxy.ts
import { NextRequest, NextResponse } from 'next/server';

export function proxy(request: NextRequest) {
  // Contrôle rapide (présence du cookie), jamais la seule protection : voir section 10
  const token = request.cookies.get('session')?.value;
  const isProtected = request.nextUrl.pathname.startsWith('/dashboard');

  if (isProtected && !token) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  const response = NextResponse.next();
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
```

---

## 7. Streaming et Suspense

```tsx
// app/dashboard/page.tsx
import { Suspense } from 'react';
import { UsersSkeleton } from '@/components/skeletons';

export default function DashboardPage() {
  return (
    <div>
      <h1>Dashboard</h1>
      <Suspense fallback={<UsersSkeleton />}>
        <SlowDataComponent />  {/* streamé indépendamment */}
      </Suspense>
    </div>
  );
}
```

---

## 8. Optimisation images et polices

```tsx
import Image from 'next/image';
import { Inter } from 'next/font/google';

const inter = Inter({ subsets: ['latin'], display: 'swap' });

// Image optimisée avec lazy loading automatique
<Image
  src="/hero.webp"
  alt="Hero"
  width={1200}
  height={630}
  preload // uniquement pour LCP (above the fold) ; remplace `priority`, déprécié dans Next 16
/>
```

**Lazy loading composant client lourd :**
```tsx
'use client'; // `ssr: false` est refusé dans un Server Component
import dynamic from 'next/dynamic';
const HeavyChart = dynamic(() => import('@/components/HeavyChart'), {
  ssr: false, // si besoin de window
  loading: () => <p>Chargement...</p>,
});
```

---

## 9. Variables d'environnement

```ini
# .env.local
DATABASE_URL="postgres://..."          # serveur uniquement
NEXT_PUBLIC_API_URL="https://api..."   # exposé côté client (préfixe obligatoire)
```

- Sans `NEXT_PUBLIC_` → accessible uniquement côté serveur (Server Components, API routes, proxy).
- Avec `NEXT_PUBLIC_` → bundle client. Ne jamais y mettre clés secrètes.

---

## 10. Garde-fous et anti-patterns

**Autorisation dans le proxy seulement** — le proxy ne voit que la présence d'un cookie, et un changement de `matcher` peut le contourner. Vérifier la session et les droits dans chaque Server Action, Route Handler et accès aux données.

**Waterfalls de fetch** — ne jamais faire `await` en séquence quand les requêtes sont indépendantes. Utiliser `Promise.all`.

**"use client" trop haut** — ne pas marquer un layout ou une page entière comme client. Pousser `"use client"` au composant feuille qui a besoin d'interactivité.

**Données sensibles dans les composants client** — ne jamais passer `process.env.SECRET_KEY` ou tokens JWT à un composant client. Les garder dans les Server Actions ou Route Handlers.

**Oublier l'invalidation après une mutation** — la page affichera des données périmées. Dans une Server Action : `revalidatePath(chemin)` ou `updateTag(tag)` (effet immédiat). `revalidateTag(tag, 'max')` exige un second argument depuis Next 16 et sert d'abord l'ancienne donnée.

**`params` non awaité** — `params`, `searchParams`, `cookies()` et `headers()` sont asynchrones ; l'accès synchrone, toléré dans Next 15, est supprimé dans Next 16. Toujours les `await`.

**`export const dynamic = 'force-dynamic'` sur tout** (sans `cacheComponents`) — désactive le cache partout, détruit les performances. Utiliser uniquement quand les données changent à chaque requête.

**Fetch sans gestion d'erreur** — un fetch échoué dans un Server Component non protégé par `error.tsx` fait planter toute la page.

---

## 11. Déploiement

```bash
# Build de production
npm run build && npm start
```

Standalone (Docker) : `output: 'standalone'` dans `next.config.ts`, puis l'étape finale du Dockerfile (après une étape `builder` qui fait `npm ci` et `npm run build`) :

```dockerfile
FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

**Vercel** : zéro config — `vercel deploy --prod`. ISR et Image Optimization activés automatiquement.

**Self-hosted** : définir `HOSTNAME=0.0.0.0` pour le serveur standalone. Dans un conteneur, Docker met son identifiant dans `HOSTNAME`, et le serveur n'écouterait que sur cette adresse.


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
