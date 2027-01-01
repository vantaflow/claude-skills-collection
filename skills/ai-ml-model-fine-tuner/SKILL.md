---
name: ai-ml-model-fine-tuner
description: Guide pour le fine-tuning de modèles ML/LLM (LoRA, QLoRA, PEFT, datasets, hyperparamètres) — workflow étape par étape, snippets copiables, critères de choix, anti-patterns 2026. Se déclenche avec "fine-tuning", "fine-tune", "LoRA", "QLoRA", "PEFT", "adapter", "entraîner un modèle". Also triggers on "fine-tune a model", "LoRA training", "train an LLM on my data".
---

# Model Fine-Tuner

## Critères de décision : quelle méthode choisir ?

| Situation | Méthode recommandée |
|---|---|
| GPU < 24 Go, LLM > 7B | QLoRA 4-bit |
| GPU 24–80 Go, besoin de vitesse | LoRA bfloat16 |
| Petite tâche de classification | Full fine-tune BERT/DeBERTa |
| Tâche très spécifique, budget compute | IA3 ou Prefix Tuning |
| Modèle > 70B, multi-GPU | FSDP + LoRA |
| Données < 500 exemples | Prompt engineering d'abord, fine-tune ensuite |

---

## Workflow

### 1. Baseline — mesurer avant de toucher quoi que ce soit

```bash
# Exemple : évaluer Mistral-7B zero-shot sur votre tâche
python eval.py --model mistralai/Mistral-7B-v0.3 --dataset data/test.jsonl --metric f1
```

Sans baseline chiffrée, l'amélioration est invérifiable. Loguer la baseline dans MLflow/W&B immédiatement.

### 2. Préparer le dataset

Format instruction/response (standard Alpaca / ChatML) :

```python
# Format Alpaca
{"instruction": "Classe cette phrase.", "input": "Le produit est excellent.", "output": "positif"}

# Format ChatML (préféré pour les LLM modernes)
{"messages": [
  {"role": "system", "content": "Tu es un classificateur de sentiment."},
  {"role": "user", "content": "Le produit est excellent."},
  {"role": "assistant", "content": "positif"}
]}
```

Validation obligatoire avant entraînement :

```python
from datasets import load_dataset
ds = load_dataset("json", data_files={"train": "train.jsonl", "test": "test.jsonl"})

# Vérifier la distribution des labels (format Alpaca : le label est dans "output")
from collections import Counter
print(Counter(ds["train"]["output"]).most_common(20))

# Vérifier les longueurs de tokens
from transformers import AutoTokenizer
tok = AutoTokenizer.from_pretrained("mistralai/Mistral-7B-v0.3")
lengths = [len(tok(x["instruction"] + x["input"] + x["output"])["input_ids"]) for x in ds["train"]]
print(f"max={max(lengths)}, p95={sorted(lengths)[int(0.95*len(lengths))]}")
```

Règle : si p95 > `max_length`, tronquer ou filtrer — ne jamais silencieusement perdre des tokens en production.

### 3. Configurer LoRA / QLoRA

```python
from transformers import AutoModelForCausalLM, BitsAndBytesConfig
from peft import LoraConfig, TaskType, prepare_model_for_kbit_training
import torch

# QLoRA 4-bit (≈ 5 Go pour 7B)
bnb_config = BitsAndBytesConfig(
    load_in_4bit=True,
    bnb_4bit_quant_type="nf4",
    bnb_4bit_compute_dtype=torch.bfloat16,
    bnb_4bit_use_double_quant=True,
)

model = AutoModelForCausalLM.from_pretrained(
    "mistralai/Mistral-7B-v0.3",
    quantization_config=bnb_config,
    device_map="auto",
)
model = prepare_model_for_kbit_training(model)

lora_config = LoraConfig(
    r=16,              # rang : 8 (léger) → 64 (expressif)
    lora_alpha=32,     # scaling = alpha/r, garder alpha = 2*r
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    lora_dropout=0.05,
    bias="none",
    task_type=TaskType.CAUSAL_LM,
)

# Pas de get_peft_model ici : SFTTrainer pose l'adaptateur lui-même avec peft_config (étape 4).
# Passer un PeftModel ET peft_config lève une erreur.
# Ordre de grandeur attendu : 13,6 M paramètres entraînables sur 7,26 Md, soit 0,19 %
```

Choix du rang `r` :
- `r=8` : cas courants, peu de données
- `r=16`–`32` : tâche complexe ou domaine très spécialisé
- `r=64`+ : rarement justifié, coût élevé pour gain marginal

### 4. Hyperparamètres d'entraînement

```python
# Syntaxe TRL 1.x / Transformers 5.x
from trl import SFTConfig, SFTTrainer

def to_text(ex):   # format Alpaca → texte ; inutile avec un dataset ChatML ("messages")
    return (f"### Instruction:\n{ex['instruction']}\n\n### Entrée:\n{ex['input']}\n\n"
            f"### Réponse:\n{ex['output']}")

args = SFTConfig(
    output_dir="./checkpoints",
    max_length=2048,                    # ex-max_seq_length ; défaut 1024 : le reste est tronqué
    num_train_epochs=3,
    per_device_train_batch_size=4,
    gradient_accumulation_steps=4,      # batch effectif = 16
    learning_rate=2e-4,                 # LoRA : 1e-4 à 3e-4 ; full FT : 5e-5
    lr_scheduler_type="cosine",
    warmup_steps=0.05,                  # < 1 : fraction des pas (remplace warmup_ratio)
    weight_decay=0.01,
    bf16=True,
    gradient_checkpointing=True,        # économise ~30 % VRAM
    logging_steps=10,
    save_strategy="epoch",
    eval_strategy="epoch",              # ex-evaluation_strategy
    load_best_model_at_end=True,
    metric_for_best_model="eval_loss",
    report_to="wandb",                  # ou "mlflow"
    seed=42,
)

# Le meilleur checkpoint est choisi sur la validation ; le test set reste intact pour l'étape 6
split = ds["train"].train_test_split(test_size=0.1, seed=42)

trainer = SFTTrainer(
    model=model,
    args=args,
    train_dataset=split["train"],
    eval_dataset=split["test"],
    formatting_func=to_text,
    peft_config=lora_config,
)
trainer.train()
trainer.save_model("./checkpoints/best")   # adaptateur seul, chemin utilisé à l'étape 7
```

À l'inférence, reprendre exactement le même gabarit de texte, arrêté après `### Réponse:`.

Référence GPU / batch size pour Mistral-7B QLoRA :

| VRAM | batch_size | grad_accum | batch effectif |
|---|---|---|---|
| 8 Go | 1 | 16 | 16 |
| 16 Go | 2 | 8 | 16 |
| 24 Go | 4 | 4 | 16 |
| 80 Go (A100) | 16 | 1 | 16 |

### 5. Monitoring et early stopping

```python
from transformers import EarlyStoppingCallback

# Avant trainer.train(). Patience comptée en évaluations : avec 3 epochs et une évaluation par epoch,
# une patience de 3 ne se déclenche jamais → évaluer plus souvent (eval_strategy="steps")
trainer.add_callback(EarlyStoppingCallback(early_stopping_patience=3))
```

Surveiller dans W&B :
- `eval/loss` doit descendre en parallèle de `train/loss`
- Si `eval/loss` remonte alors que `train/loss` descend → surapprentissage → stop
- Grad norm instable (> 10) → baisser le LR ou augmenter le warmup

### 6. Évaluation post-entraînement

```python
# Métriques standards selon la tâche
from evaluate import load

# Génération
rouge = load("rouge")
bleu  = load("sacrebleu")

# Classification
accuracy = load("accuracy")
f1       = load("f1")

results = rouge.compute(predictions=preds, references=refs, use_stemmer=True)
print(results)  # {'rouge1': 0.52, 'rouge2': 0.30, 'rougeL': 0.48, ...}
```

Tests manuels indispensables : 20–30 exemples représentatifs + 10 cas limites. Les métriques automatiques ne capturent pas les hallucinations ou les formats cassés.

### 7. Fusion et export

```python
# Fusionner l'adaptateur LoRA dans le modèle de base
from peft import PeftModel

base_model = AutoModelForCausalLM.from_pretrained(
    "mistralai/Mistral-7B-v0.3", dtype=torch.bfloat16
)
merged = PeftModel.from_pretrained(base_model, "./checkpoints/best")
merged = merged.merge_and_unload()

merged.save_pretrained("./final-model")   # safetensors, seul format depuis Transformers 5
tok.save_pretrained("./final-model")

# Export GGUF pour déploiement CPU/edge (via llama.cpp) : convertir, PUIS quantifier
# python llama.cpp/convert_hf_to_gguf.py ./final-model --outfile model-f16.gguf --outtype f16
# llama-quantize model-f16.gguf model-q5_k_m.gguf Q5_K_M
```

### 8. Itération ciblée

Analyser les erreurs par catégorie :

```python
errors = [(ex["input"], pred, ref) for ex, pred, ref in zip(eval_set, preds, refs) if pred != ref]
# Regrouper par type d'erreur → enrichir le dataset là où ça échoue
# eval_set = la validation : corriger d'après les erreurs du test set le contamine
```

Ajouter des exemples synthétiques pour les cas rares, en vérifiant manuellement un échantillon de 10 %. **Lire d'abord les conditions du fournisseur** : Anthropic interdit d'entraîner avec les sorties de Claude un modèle concurrent des siens ([règle officielle](https://support.claude.com/en/articles/12326764-can-i-use-my-outputs-to-train-an-ai-model)), et OpenAI a une clause proche. Un modèle ouvert à licence permissive évite la question.

---

## Anti-patterns et pièges

**Données**
- Inclure des exemples du set de test dans le train → métriques gonflées artificiellement.
- Dataset déséquilibré sans rééchantillonnage → modèle qui ignore la classe minoritaire.
- Séquences tronquées silencieusement → le modèle n'apprend que le début.

**Entraînement**
- LR trop élevé (> 5e-4 pour LoRA) → instabilité, loss NaN. Réduire de moitié et reprendre.
- Oublier `prepare_model_for_kbit_training()` avant LoRA sur un modèle quantifié → erreurs de gradient.
- Gradient checkpointing sans `use_reentrant=False` sur PyTorch ≥ 2.1 → warning + dégradation perf.

**Évaluation**
- Évaluer uniquement sur le train set → surapprentissage non détecté.
- Utiliser BLEU comme seule métrique pour la génération → ne capte pas la fluidité ni les faits.

**Export**
- Déployer l'adaptateur sans fusion → dépendance à la lib PEFT en production, latence supplémentaire.
- Publier le modèle fusionné sans vérifier la licence de la base (ex : licences Llama — nom et mentions imposés, accord de Meta au-delà de 700 M d'utilisateurs actifs par mois).

---

## Bonnes pratiques 2026

- **unsloth** : bibliothèque qui accélère QLoRA jusqu'à 2×, réduit la VRAM jusqu'à 70 % (chiffres de l'éditeur), compatible HuggingFace. À préférer pour du fine-tuning mono-GPU.
- **Attention optimisée** : SDPA est déjà actif par défaut dans PyTorch/Transformers. Flash Attention 2 (`attn_implementation="flash_attention_2"`, paquet `flash-attn`) sert surtout à l'entraînement sans padding.
- **DPO / ORPO** après SFT : pour aligner le comportement sur des préférences humaines sans RLHF complet (TRL ≥ 0.9).
- **Model card obligatoire** : documenter les données d'entraînement, les limites connues et les métriques avant tout déploiement.
- **Reproductibilité** : fixer `seed=42` dans `SFTConfig` et versionner le dataset avec `datasets` SHA ou DVC.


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
