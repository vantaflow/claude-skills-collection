---
name: dev-gradle-build-expert
description: Expert en configuration et optimisation Gradle pour Android Kotlin. Gère build.gradle, Kotlin DSL, dépendances, flavours, variants, performance, CI/CD et troubleshooting avancé. Se déclenche avec "gradle", "build error", "dépendance", "build config". Also triggers on "Gradle build", "Kotlin DSL build script", "speed up Gradle".
---

# Gradle Build Expert (Android Kotlin)

## Workflow

### 1. Lire et auditer la configuration existante

Avant tout changement, cartographier ce qui est en place :

```bash
./gradlew projects          # liste les modules
./gradlew dependencies      # projet racine seulement
./gradlew :app:dependencies --configuration releaseRuntimeClasspath   # module :app (avec flavors : prodReleaseRuntimeClasspath)
./gradlew buildEnvironment  # plugins et leurs versions
```

Points à vérifier : DSL (Groovy vs Kotlin), AGP version, Kotlin version, usage ou non du Version Catalog, présence de `buildSrc` ou `convention plugins`.

---

### 2. Migrer vers Kotlin DSL (si pas encore fait)

Renommer `build.gradle` → `build.gradle.kts`. Changements clés :

```kotlin
// Groovy                          // Kotlin DSL
apply plugin: 'com.android.application'  →  plugins { id("com.android.application") }
compileSdkVersion 37             →  compileSdk = 37
buildConfigField "String", "A"   →  buildConfigField("String", "A", "\"val\"")
```

Depuis **AGP 9**, Kotlin est intégré : retirer le plugin `org.jetbrains.kotlin.android` (`kotlin-android`), il fait échouer le build.

Critère de décision : utiliser Kotlin DSL dès qu'il y a plus d'un module ou que l'on veut l'autocomplétion IDE.

---

### 3. Centraliser les versions avec Version Catalog

`gradle/libs.versions.toml` (versions au 01/01/2027, à revérifier ; la compatibilité AGP ↔ Gradle ↔ Kotlin ↔ compileSdk est sur <https://developer.android.com/build/releases/gradle-plugin>) :

```toml
[versions]
agp             = "9.5.3"        # demande Gradle 9.6+ et JDK 17+
kotlin          = "2.4.21"
ksp             = "2.3.16"       # versions indépendantes de Kotlin depuis KSP 2.3
compose-bom     = "2026.12.00"
hilt            = "2.61"
coroutines      = "1.11.0"

[libraries]
androidx-core-ktx         = { module = "androidx.core:core-ktx",         version = "1.20.0" }
hilt-android              = { module = "com.google.dagger:hilt-android",  version.ref = "hilt" }
hilt-compiler             = { module = "com.google.dagger:hilt-compiler", version.ref = "hilt" }
compose-bom               = { module = "androidx.compose:compose-bom",   version.ref = "compose-bom" }

[plugins]
android-application  = { id = "com.android.application",           version.ref = "agp" }
kotlin-compose       = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
hilt                 = { id = "com.google.dagger.hilt.android",     version.ref = "hilt" }
kotlin-ksp           = { id = "com.google.devtools.ksp",            version.ref = "ksp" }
```

Référencer dans `build.gradle.kts` : `implementation(libs.hilt.android)`, `ksp(libs.hilt.compiler)`.

---

### 4. Structurer les Build Types et Product Flavors

```kotlin
android {
    buildFeatures { buildConfig = true }   // obligatoire pour buildConfigField (désactivé par défaut depuis AGP 8)

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable        = true
            isMinifyEnabled     = false
        }
        release {
            isMinifyEnabled   = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    flavorDimensions += "env"
    productFlavors {
        create("dev")  { dimension = "env"; buildConfigField("String", "BASE_URL", "\"https://api.dev.example.com\"") }
        create("prod") { dimension = "env"; buildConfigField("String", "BASE_URL", "\"https://api.example.com\"") }
    }
}
```

Critère : un flavor par axe variable (env, tier, market). Ne pas multiplier les dimensions sans raison.

---

### 5. Optimiser la performance du build

**`gradle.properties` (racine du projet) :**

```properties
org.gradle.jvmargs=-Xmx4g -XX:+UseParallelGC
org.gradle.parallel=true
org.gradle.caching=true
org.gradle.configuration-cache=true
kotlin.incremental=true
```

**Cibles de performance (2026) :**

| Type de build | Cible |
|---|---|
| Incremental (1 fichier) | < 5 s |
| Clean build modulaire | < 45 s |
| Clean build mono-module | < 90 s |

Diagnostiquer un build lent :

```bash
./gradlew assembleDebug --profile          # rapport HTML dans build/reports/profile/
./gradlew assembleDebug --scan             # Gradle Build Scan (cloud)
```

---

### 6. Convention Plugins (multi-modules >3 modules)

Remplacer `buildSrc` par des **convention plugins** dans un module `build-logic` :

```
build-logic/
  convention/src/main/kotlin/
    AndroidApplicationConventionPlugin.kt
    AndroidLibraryConventionPlugin.kt
    HiltConventionPlugin.kt
```

Chaque plugin configure les règles communes (compileSdk, Kotlin options, Lint). Les modules `build.gradle.kts` deviennent minimalistes :

```kotlin
plugins {
    id("convention.android.library")
    id("convention.hilt")
}
```

---

### 7. Signatures et release sécurisé

Ne jamais committer un keystore ou des mots de passe. Lire depuis l'environnement :

```kotlin
signingConfigs {
    create("release") {
        storeFile     = file(System.getenv("KEYSTORE_PATH") ?: "debug.jks")
        storePassword = System.getenv("KEYSTORE_PASS") ?: ""
        keyAlias      = System.getenv("KEY_ALIAS")     ?: ""
        keyPassword   = System.getenv("KEY_PASS")      ?: ""
    }
}
```

Versioning automatique depuis git tags :

```kotlin
// providers.exec : compatible avec le configuration cache ("…".execute() n'existe qu'en Groovy)
fun git(vararg args: String) = providers.exec { commandLine("git", *args) }
    .standardOutput.asText.map { it.trim() }

android.defaultConfig {
    versionCode = git("rev-list", "--count", "HEAD").get().toInt()
    versionName = git("describe", "--tags", "--always").get()
}
```

En CI, cloner l'historique complet (`fetch-depth: 0` avec `actions/checkout`), sinon le compte vaut 1 et le Play Store refuse la version.

---

### 8. Intégration CI/CD (GitHub Actions)

```yaml
- name: Restaurer le keystore (secret encodé en base64)
  run: echo "$KEYSTORE_BASE64" | base64 -d > "$RUNNER_TEMP/release.jks"
  env:
    KEYSTORE_BASE64: ${{ secrets.KEYSTORE_BASE64 }}

- name: Build release APK
  run: ./gradlew :app:assembleProdRelease
  env:
    KEYSTORE_PATH: ${{ runner.temp }}/release.jks
    KEYSTORE_PASS: ${{ secrets.KEYSTORE_PASS }}
    KEY_ALIAS:     ${{ secrets.KEY_ALIAS }}
    KEY_PASS:      ${{ secrets.KEY_PASS }}

- name: Run unit tests
  run: ./gradlew testProdReleaseUnitTest

- name: Lint
  run: ./gradlew :app:lintProdRelease
```

Utiliser `gradle/actions/setup-gradle` (v6, à figer sur un SHA) pour conserver le cache Gradle entre deux exécutions ; son cache « amélioré » est propriétaire et payant sur certains dépôts privés, `cache-provider: basic` reste gratuit.

---

### 9. Troubleshooting des erreurs fréquentes

**Conflit de dépendances :**

```bash
./gradlew :app:dependencyInsight --dependency okhttp --configuration releaseRuntimeClasspath
```

Forcer une version :

```kotlin
configurations.all {
    resolutionStrategy.force("com.squareup.okhttp3:okhttp:4.12.0")
}
```

**Erreur R8/ProGuard (class not found en release) :**

Ajouter dans `proguard-rules.pro` :

```
-keep class com.example.model.** { *; }
-keepattributes Signature, InnerClasses
```

Tester le mapping : `build/outputs/mapping/<variante>/mapping.txt` (ex. `prodRelease`).

**Configuration Cache incompatible :**

```bash
./gradlew assembleDebug --configuration-cache --info 2>&1 | grep "configuration cache"
```

Identifier le plugin incompatible et contacter le maintainer, ou, le temps de la correction, passer les problèmes en avertissements : `org.gradle.configuration-cache.problems=warn` dans `gradle.properties`.

---

## Anti-patterns et pièges

| Anti-pattern | Conséquence | Correctif |
|---|---|---|
| `kapt` sur un projet KSP-ready | Build 2× plus lent | Migrer vers `ksp()` |
| `implementation fileTree(dir: 'libs')` | Non reproducible, shadowing | Déclarer les AAR nommément |
| Versions en dur dans chaque module | Drift de versions | Version Catalog |
| `buildSrc` sur projet >5 modules | Recompilation globale trop fréquente | Convention plugins |
| `resolutionStrategy.failOnVersionConflict()` sans alignment | Build cassé sur BOM | Utiliser `platform()` + BOM |
| `minifyEnabled false` en release | APK non obfusqué, ressources non purgées | Toujours activer R8 en release |
| Stocker le keystore dans le repo | Fuite de clé privée | Variables d'environnement / secrets CI |

## Bonnes pratiques 2026

- **AGP 9 / Gradle 9** : rester sur le Kotlin DSL ; Declarative Gradle est encore expérimental, pas pour la production.
- **KSP** remplace `kapt` pour tous les nouveaux projets (Hilt 2.48+, Room 2.6+, Moshi 1.15+).
- **Isolated Projects** (`org.gradle.isolated-projects=true`, encore en incubation) : à tester sur une branche, beaucoup de plugins n'y sont pas prêts.
- **Baseline Profiles** : générer via `./gradlew generateBaselineProfile` pour améliorer le startup de l'app en production.
- **Dependency Guard** : ajouter `com.dropbox.dependency-guard` pour détecter les changements involontaires de dépendances en CI.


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
