---
name: ai-ml-ml-experiment-tracker
description: Suivi et comparaison d'expériences d'entraînement ML — runs, hyperparamètres, métriques, artefacts et versioning dans un model registry. Couvre la phase d'entraînement et de comparaison, pas la mise en production (voir dev-ml-model-deployer). Se déclenche avec "MLflow", "Weights & Biases", "experiment tracking", "suivi d'expériences", "model registry", "comparer mes runs", "hyperparamètres". Also triggers on "track ML experiments", "compare model runs", "log hyperparameters".
---

# ML Experiment Tracker

Suivi structuré d'expériences ML, versioning de modèles, comparaison de métriques — MLflow, W&B, ClearML.

---

## 1. Choisir la plateforme

| Outil | Quand choisir |
|---|---|
| **MLflow** | On-premise, équipe data interne, pas de budget SaaS |
| **W&B** | Collaboration multi-équipes, visualisations riches, GPU cloud |
| **ClearML** | Orchestration complète (pipeline + HPO + registry) |

**Neptune** a fermé son service le 5 mars 2026, après son rachat par OpenAI ; les données hébergées ont été supprimées. Projet qui l'utilisait encore : repartir des exports locaux et choisir un outil du tableau.

**Installation MLflow (auto-hébergé) :**
```bash
pip install mlflow psycopg2-binary boto3
# MLFLOW_DB_URI vient d'un coffre, pas de la ligne de commande (visible dans ps et l'historique)
mlflow server \
  --backend-store-uri "$MLFLOW_DB_URI" \
  --artifacts-destination s3://mon-bucket/mlflow \
  --host 127.0.0.1 --port 5000
```

Le serveur n'a **aucune authentification par défaut** : le garder derrière un reverse proxy qui authentifie (TLS + SSO), ou activer `--app-name basic-auth`. Ne jamais l'exposer directement sur `0.0.0.0`.

**Installation W&B :**
```bash
pip install wandb
wandb login         # ou WANDB_API_KEY en variable d'environnement
wandb server start  # serveur local par Docker, pour essai seulement ; licence exigée
```

Auto-hébergement W&B en production : Kubernetes Operator et licence, voir la [documentation](https://docs.wandb.ai/platform/hosting/hosting-options/self-managed).

---

## 2. Structurer les expériences

Convention de nommage **obligatoire** avant le premier run :

```
{projet}/{tâche}/{variante}
ex: churn/lgbm/baseline
    churn/lgbm/feat-engineering-v2
    fraud/bert/fine-tune-lr3e-5
```

Tags standards à appliquer sur chaque run :
- `dataset_version` : hash ou tag DVC
- `model_type` : lgbm, resnet50, bert-base, …
- `env` : dev / staging / prod
- `owner` : alias du data scientist

---

## 3. Logger paramètres et métriques

**MLflow :**
```python
import mlflow

mlflow.set_tracking_uri("http://mlflow-server:5000")
mlflow.set_experiment("churn/lgbm/baseline")

with mlflow.start_run(run_name="lgbm-lr0.05-depth6"):
    mlflow.log_params({
        "learning_rate": 0.05,
        "max_depth": 6,
        "n_estimators": 500,
        "dataset_version": "v2.3",
        "seed": 42,
    })
    # ... entraînement ; à chaque epoch :
    mlflow.log_metrics({"val_auc": 0.872, "val_f1": 0.741}, step=epoch)
    # puis une fois à la fin (MLflow 3 : `name`, et non plus `artifact_path`)
    mlflow.sklearn.log_model(model, name="model")
```

**W&B :**
```python
import wandb

run = wandb.init(project="churn", name="lgbm-lr0.05", config={
    "learning_rate": 0.05, "max_depth": 6, "seed": 42
})
wandb.log({"val_auc": 0.872, "val_f1": 0.741})
wandb.finish()
```

**Auto-logging (MLflow) — à activer systématiquement :**
```python
mlflow.sklearn.autolog()   # scikit-learn
mlflow.xgboost.autolog()   # XGBoost
mlflow.lightgbm.autolog()  # LightGBM
mlflow.pytorch.autolog()   # PyTorch Lightning (une boucle PyTorch manuelle se logue à la main)
# HuggingFace : TrainingArguments(report_to="mlflow")
```

---

## 4. Versionner les artefacts

```python
# MLflow — log artefacts
mlflow.log_artifact("conf/config.yaml")
mlflow.log_artifact("reports/confusion_matrix.png")
mlflow.sklearn.log_model(
    sk_model=model,
    name="model",
    registered_model_name="churn-lgbm",
)

# Lier un dataset DVC au run : le hash est dans le fichier .dvc (`dvc status` ne le donne pas)
import yaml
with open("data/clean/samples.parquet.dvc") as f:
    mlflow.set_tag("dataset_dvc_md5", yaml.safe_load(f)["outs"][0]["md5"])
```

Artefacts minimum à logger sur chaque run :
1. Fichier de config complet (YAML/JSON)
2. Le modèle sérialisé + signature d'entrée/sortie
3. Métriques de validation ; celles du test set **une seule fois**, pour le modèle retenu (les consulter à chaque run revient à choisir le modèle sur le test)
4. Plot de la courbe d'apprentissage
5. Version Python + `pip freeze` (ou `conda env export`)

---

## 5. Model Registry — promotion par alias

Les *stages* (Staging, Production) sont dépréciés depuis MLflow 2.9 : utiliser des **alias**, en Python (pas de commande CLI).

```python
import mlflow
from mlflow import MlflowClient

client = MlflowClient()
client.set_model_version_tag("churn-lgbm", "7", "validation", "tests_auto_ok")
client.set_registered_model_alias("churn-lgbm", "challenger", "7")   # candidat
# Après validation métier : l'alias bascule, le code de production ne change pas
client.set_registered_model_alias("churn-lgbm", "champion", "7")

model = mlflow.pyfunc.load_model("models:/churn-lgbm@champion")
```

Flux minimal :
```
version enregistrée → @challenger (tests auto) → @champion (validation métier)
Retour arrière : remettre l'alias champion sur la version précédente
```

Documenter dans la **model card** (champ `description` du registry) :
- Jeu de données d'entraînement + période
- Métriques de référence (AUC, F1, recall @seuil)
- Limites connues et biais identifiés
- Contact owner

---

## 6. Comparer et analyser les runs

**MLflow — comparaison programmatique :**
```python
from mlflow import MlflowClient

client = MlflowClient()
runs = client.search_runs(
    experiment_ids=["1"],
    filter_string="metrics.val_auc > 0.85 and tags.model_type = 'lgbm'",   # tag défini à l'étape 2
    order_by=["metrics.val_auc DESC"],
    max_results=10,
)
for r in runs:
    print(r.info.run_id, r.data.metrics["val_auc"])
```

**W&B Sweeps (HPO automatisé) :**
```yaml
# sweep.yaml
method: bayes
metric:
  name: val_auc
  goal: maximize
parameters:
  learning_rate:
    distribution: log_uniform_values
    min: 0.001
    max: 0.1
  max_depth:
    values: [4, 6, 8, 10]
```
```bash
wandb sweep sweep.yaml   # retourne SWEEP_ID
wandb agent SWEEP_ID     # lancer N agents en parallèle
```

---

## 7. Intégration CI/CD

```yaml
# GitHub Actions — vérifier que le run n'est pas régressif
- name: Run experiment
  run: python train.py
  env:
    MLFLOW_TRACKING_URI: ${{ secrets.MLFLOW_URI }}

- name: Check metrics gate
  run: |
    python scripts/check_metrics.py \
      --run-id $RUN_ID \
      --min-val-auc 0.85 \
      --max-train-val-gap 0.05
```

`check_metrics.py` doit retourner exit code 1 si les seuils ne sont pas atteints — le pipeline bloque la promotion automatique.

---

## Anti-patterns et pièges

| Anti-pattern | Conséquence | Correction |
|---|---|---|
| Logger uniquement la métrique finale | Impossible de détecter overfitting ou divergence | Logger à chaque epoch / step |
| Runs sans seed fixé | Non-reproductible, comparaisons faussées | `seed=42` dans params ET `torch.manual_seed()` |
| Écraser un run existant en cas d'erreur | Historique corrompu | Toujours créer un nouveau run, laisser l'ancien en "FAILED" |
| Stocker les artefacts localement | Perte à la mort de la VM | S3 / GCS / Azure Blob comme artifact store |
| Promouvoir en production sans test set isolé | Biais d'optimisme sur val | Réserver un hold-out jamais vu pendant la recherche |
| Tracking uniquement en notebook | Pas de reproductibilité en prod | Exporter le code en script avant tout run sérieux |

---

## Bonnes pratiques 2026

- **Lineage complet** : lier chaque run à son commit Git (`mlflow.set_tag("git_commit", git_sha)`) et à son dataset DVC.
- **Schema d'input/output** : toujours logger `mlflow.models.infer_signature(X_train, y_pred)` — obligatoire pour le serving.
- **Alertes proactives** : configurer des webhooks MLflow ou W&B Alerts sur `run.status == FAILED` ou `val_loss > threshold`.
- **Nettoyage périodique** : archiver les runs > 90 jours sans promotion ; supprimer les artefacts des runs FAILED > 30 jours.
- **Isolation des environments** : un experiment par branche feature, jamais mélanger les runs de dev et de prod dans le même experiment.
- **Coût GPU** : logger `cost_usd` estimé via `gpu_hours * prix_spot` pour prioriser les expériences à fort ROI.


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
