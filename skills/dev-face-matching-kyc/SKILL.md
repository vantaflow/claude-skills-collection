---
name: dev-face-matching-kyc
description: Vérification biométrique d'identité — face matching selfie vs document, liveness detection, deepfake detection, pipeline KYC complet avec seuils décision, conformité RGPD/loi 09-08. Se déclenche avec "face matching", "vérification identité", "KYC biométrique", "selfie vs document", "liveness", "deepfake", "biometrie", "one-to-one matching". Also triggers on "selfie vs ID verification", "KYC biometrics".
---

# Face Matching KYC

## Workflow KYC — étapes numérotées

### 1. Détection et alignement de visage

Librairies recommandées (par priorité) :

| Contexte | Librairie | Points repères |
|---|---|---|
| Mobile Android/iOS (offline) | MediaPipe Face Landmarker (ex-FaceMesh) | 478 points |
| Qualité maximale (backend) | RetinaFace | 5 points |
| Équilibre vitesse/qualité | MTCNN | 5 points |

Transform affine sur 5 points (yeux G/D, nez, coins bouche) → normalisation 112×112 px.

```python
# Python – alignement avec insightface
from insightface.app import FaceAnalysis
app = FaceAnalysis(allowed_modules=["detection", "recognition"])
app.prepare(ctx_id=0, det_size=(640, 640))

def align_and_embed(img_bgr, document=False):
    faces = app.get(img_bgr)
    if not faces:
        raise ValueError("NO_FACE_DETECTED")
    if len(faces) > 1 and not document:
        raise ValueError("MULTIPLE_FACES")
    # Une pièce d'identité peut porter une seconde photo fantôme : garder le plus grand visage
    face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    return face.normed_embedding  # float32 array 512-D, L2-normalisé
```

> **Licence** : le code d'InsightFace est sous MIT, mais ses modèles préentraînés (`buffalo_l`…) sont réservés à la recherche non commerciale. Pour un KYC en production : licence commerciale auprès d'InsightFace, ou autre modèle.

Critères de rejet image avant traitement :
- Résolution < 224×224 px → `IMAGE_QUALITY_LOW`
- Confiance détection < 0.90 → `NO_FACE_DETECTED`
- Plus d'un visage détecté → `MULTIPLE_FACES`
- Blur score (Laplacien) < 100 → `BLURRY_IMAGE`

### 2. Extraction d'embedding facial

Modèle par contexte :

| Modèle | Embedding | Seuil cosinus de départ (DeepFace) | Cas d'usage |
|---|---|---|---|
| ArcFace | 512-D | 0,32 (`buffalo_l` : 0,45) | KYC bancaire, onboarding critique |
| MobileFaceNet | 128-D | à mesurer | Mobile, contrainte latence |
| FaceNet InceptionResNetV1 | 512-D | 0,70 | Backend général |

Un seuil ne se transpose pas d'un modèle à l'autre, et le FAR dépend du modèle, du seuil et de vos images : le mesurer, ne pas reprendre un chiffre publié.

**Règle** : toujours L2-normaliser l'embedding avant le calcul de similarité.

```python
import numpy as np

def cosine_similarity(emb1: np.ndarray, emb2: np.ndarray) -> float:
    # Les embeddings insightface/ArcFace sont déjà L2-normalisés
    return float(np.dot(emb1, emb2))  # dot product = cosine similarity si normalisés
```

### 3. Seuil de décision — similarity score

```
Cosinus brut                    Décision         Cas d'usage
─────────────────────────────   ──────────────   ─────────────────────────────────
< seuil review                  REJECT           Blocage systématique
seuil review – seuil login      REVIEW           File de revue manuelle obligatoire
seuil login – seuil onboarding  PASS (medium)    Login biométrique, flux secondaires
≥ seuil onboarding              PASS (high)      Ouverture compte, transaction critique
```

Mesurer les trois seuils avec vos propres images (selfie contre pièce d'identité), à partir du FAR que fixe votre analyse de risque. Un seuil fixe de 0,75 ou 0,85 sur le cosinus brut d'ArcFace rejetterait des clients légitimes.

```python
def seuil_pour_far(scores_imposteurs: np.ndarray, far: float) -> float:
    """Seuil dépassé par une part `far` des paires d'imposteurs (prévoir bien plus de 1/far paires)."""
    return float(np.quantile(scores_imposteurs, 1 - far))

def decide(face_score: float, liveness_score: float, seuils: dict) -> str:
    # Deux barrières, pas une moyenne : un bon liveness ne doit jamais compenser
    # un visage différent, ni un bon matching une photo présentée à la caméra.
    if liveness_score < 0.7 or face_score < seuils["review"]:
        return "REJECT"
    if face_score < seuils["login"]:
        return "REVIEW"
    if face_score < seuils["onboarding"]:
        return "PASS_MEDIUM"
    return "PASS_HIGH"
```

### 4. Liveness Detection (anti-spoofing)

**Passive (zéro friction utilisateur)**
- Détection pouls via rPPG (variations de couleur peau ; demande quelques secondes de vidéo, pas une image seule)
- Analyse texture LBP (Local Binary Patterns) → détecter impression papier
- Détection artefacts Moiré (ré-photographie d'écran)
- Reflets cornéens (specular reflection absents sur photo 2D)

**Active (si passive score < 0.7 — défi challenge)**
- Tourner la tête gauche/droite, cligner, sourire
- Validé frame-by-frame avec MediaPipe Face Landmarker (478 points, mesure angle 3D)

Passive liveness avec Silent-Face-Anti-Spoofing (MiniFASNet). Le projet n'a pas de paquet PyPI : ne pas installer un paquet au nom voisin, cloner le dépôt.

```bash
git clone https://github.com/minivision-ai/Silent-Face-Anti-Spoofing.git
pip install -r Silent-Face-Anti-Spoofing/requirements.txt
```

```python
# À lancer depuis le dépôt cloné
import os
import numpy as np
from src.anti_spoof_predict import AntiSpoofPredict
from src.generate_patches import CropImage
from src.utility import parse_model_name

MODEL_DIR = "./resources/anti_spoof_models"
predictor, cropper = AntiSpoofPredict(0), CropImage()  # 0 = premier GPU

def check_liveness(img_bgr) -> dict:
    bbox = predictor.get_bbox(img_bgr)
    models = os.listdir(MODEL_DIR)
    total = np.zeros((1, 3))
    for name in models:
        h, w, _, scale = parse_model_name(name)
        crop = cropper.crop(org_img=img_bgr, bbox=bbox, scale=scale,
                            out_w=w, out_h=h, crop=scale is not None)
        total += predictor.predict(crop, os.path.join(MODEL_DIR, name))
    score = total[0][1] / len(models)  # classe 1 = visage réel
    return {
        "liveness_score": round(float(score), 4),
        "liveness_result": "PASS" if score >= 0.7 else "FAIL"
    }
```

### 5. Deepfake et attaques avancées

Modèles de détection (par ordre de précision décroissante) :

| Modèle | Dataset entraîn. | Vitesse | Notes |
|---|---|---|---|
| EfficientNet-B4 | DFDC | ~150ms GPU | Recommandé backend (le gagnant du DFDC utilisait des B7) ; à réentraîner sur les générateurs récents |
| XceptionNet | FaceForensics++ | ~80ms GPU | Bonne généralisation |
| MesoNet | Custom | ~10ms CPU | Léger, embarqué possible |

Types d'attaques à couvrir :
- **Presentation attack** : photo imprimée, masque 3D, replay vidéo
- **Digital injection** : remplacement flux caméra (V4L2 loopback, virtual cam)
- **Deepfake génératif** : GAN/diffusion model (FaceSwap, SimSwap, DALL-E avatars)

Contre-mesures injection attack (mobile) :
- Android : Play Integrity API (remplace SafetyNet 2024) → détecter émulateur/root
- iOS : DeviceCheck + App Attest → vérifier intégrité device

```python
# Seuil deepfake — bloquer sans review si probabilité haute
def evaluate_deepfake(deepfake_prob: float) -> str:
    if deepfake_prob > 0.5:
        return "BLOCK"       # Blocage immédiat, alerter équipe fraude
    elif deepfake_prob > 0.3:
        return "REVIEW"      # Revue humaine obligatoire
    return "PASS"
```

### 6. Pipeline KYC complet — orchestration

```python
from dataclasses import dataclass, asdict
import hmac, hashlib, json, time

@dataclass
class KYCReport:
    timestamp: str
    face_match_score: float
    liveness_score: float
    deepfake_probability: float
    document_photo_quality: str   # OK | LOW
    overall_result: str           # PASS | REVIEW | REJECT
    signature: str = ""

def run_kyc(selfie_bgr, document_bgr, seuils: dict) -> dict:
    emb_selfie   = align_and_embed(selfie_bgr)
    emb_document = align_and_embed(document_bgr, document=True)

    face_score    = cosine_similarity(emb_selfie, emb_document)
    liveness      = check_liveness(selfie_bgr)
    deepfake_prob = get_deepfake_prob(selfie_bgr)
    deepfake      = evaluate_deepfake(deepfake_prob)

    decision = decide(face_score, liveness["liveness_score"], seuils)

    if deepfake == "BLOCK" or decision == "REJECT":
        overall = "REJECT"
    elif deepfake == "PASS" and decision == "PASS_HIGH":
        overall = "PASS"
    else:
        overall = "REVIEW"  # ouverture de compte : PASS_MEDIUM ne suffit pas

    report = KYCReport(
        timestamp=str(int(time.time())),
        face_match_score=face_score,
        liveness_score=liveness["liveness_score"],
        deepfake_probability=deepfake_prob,
        document_photo_quality="OK",
        overall_result=overall,
    )
    payload = json.dumps(asdict(report), separators=(",", ":")).encode()
    # SECRET_KEY : octets lus dans le KMS, jamais dans le code
    report.signature = hmac.new(SECRET_KEY, payload, hashlib.sha256).hexdigest()
    return asdict(report)
```

### 7. Intégration mobile

**Android (Kotlin)**
```kotlin
// build.gradle.kts — versions au 01/01/2027, à revérifier sur https://maven.google.com
implementation("com.google.mlkit:face-detection:16.1.7")
implementation("com.google.ai.edge.litert:litert:2.5.0")      // LiteRT, ex-TensorFlow Lite
implementation("com.google.ai.edge.litert:litert-gpu:2.5.0")
implementation("androidx.camera:camera-camera2:1.7.0")
```

```kotlin
val options = FaceDetectorOptions.Builder()
    .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
    .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
    .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
    .build()
val detector = FaceDetection.getClient(options)
```

**React Native**
```
yarn add react-native-vision-camera react-native-fast-tflite
```

**API REST — endpoints backend**
```
POST /face/verify
  Body : { selfie: base64, document_photo: base64 }
  Return: { face_match_score, liveness_score, deepfake_probability, overall_result }

POST /face/liveness
  Body : { frames: [base64, ...] }   # 5-10 frames pour active liveness
  Return: { liveness_score, liveness_result }
```

### 8. Conformité et vie privée

- **Ne jamais persister** les embeddings faciaux ni le selfie au-delà de la session. À ne pas confondre avec la copie de la pièce d'identité, que la lutte anti-blanchiment oblige à conserver (en France, 5 ans après la fin de la relation ; au Maroc, durée de la loi 43-05 à confirmer avec la conformité)
- **Chiffrement en transit** : TLS 1.3 + certificate pinning mobile
- **Chiffrement au repos** : AES-256-GCM via KMS (AWS KMS / Azure Key Vault)
- **RGPD / Loi 09-08 (Maroc)** : consentement explicite avant capture, finalité limitée (identification uniquement), droit à l'effacement, durée rétention minimale (selfie et embeddings : supprimer après validation, 30 jours max). Au Maroc, la reconnaissance faciale demande en plus une **autorisation préalable de la CNDP** (art. 12 de la loi 09-08)
- **Audit log immuable** (append-only) : timestamp, device_fingerprint, scores, décision, reviewer_id

---

## Garde-fous / Anti-patterns / Pièges

| Piège | Conséquence | Contre-mesure |
|---|---|---|
| Seuil unique pour tous les flux | FAR trop élevé sur les cas critiques | Seuils différenciés par flux (login, onboarding), chacun calé sur un FAR mesuré |
| Face matching sans liveness | Attaque photo-sur-photo triviale | Toujours combiner matching + liveness |
| Stocker embeddings bruts | Données biométriques persistées = RGPD violation | Privacy by design : effacer post-session |
| Photo document trop petite | Embedding de mauvaise qualité → faux rejets | Vérifier résolution ≥ 200×250 px avant embedding |
| Ignorer les injections digitales | Contournement via caméra virtuelle | Play Integrity API (Android) + App Attest (iOS) |
| Score deepfake sans seuil de blocage | Deepfake validé automatiquement | Bloquer strictement si deepfake_prob > 0.5 |
| Modèle non fine-tuné sur CIN marocaine | Dégradation qualité sur hologramme/filigrane | Fine-tuner ou tester sur dataset CIN biométrique marocaine |
| Un seul modèle pour détection + embedding | Point de défaillance unique | Pipeline modulaire : détection / embedding / liveness séparés |

## Bonnes pratiques 2026

- **Play Integrity API** (Google, remplace SafetyNet depuis 2024) : obligatoire pour KYC Android en prod
- **ISO/IEC 30107-3** : méthode d'essai de la détection d'attaques par présentation (PAD). Les « Level 1, 2, 3 » sont ceux du laboratoire iBeta, qui teste selon cette norme — viser Level 2 minimum pour un KYC réglementé
- **eIDAS 2.0 / PVID** (contexte EU) : si votre app vise la conformité européenne, auditer avec un prestataire PVID certifié ANSSI
- **Model versioning** : versionner les modèles d'embedding (ArcFace v1 ≠ v2) — un changement de modèle invalide les embeddings encore conservés (login biométrique) et tous les seuils → prévoir migration ou re-enrollment
- **Biais démographique** : évaluer FAR/FRR par groupe (genre, ethnie, âge) — les modèles entraînés sur datasets non représentatifs pénalisent certains groupes
- **Fallback humain** : tout flux REVIEW doit avoir un chemin de revue manuelle documenté avec SLA (ex. < 4h ouvrées)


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
