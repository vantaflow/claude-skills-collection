---
name: ai-ml-model-optimization-guide
description: Optimisation de modèles ML pour l'inférence (quantization, pruning, distillation, ONNX) — guide opérationnel avec snippets copiables, critères de choix et anti-patterns. Se déclenche avec "quantization", "pruning", "distillation", "ONNX", "optimiser un modèle", "inférence rapide". Also triggers on "optimize inference", "quantize a model", "faster model serving".
---

# Model Optimization Guide

Guide opérationnel pour réduire la taille et accélérer l'inférence d'un modèle ML sans régresser les métriques métier.

## Critères de décision rapides

| Contrainte principale | Technique recommandée |
|---|---|
| Déploiement sans GPU, CPU seul | PTQ INT8 + ONNX Runtime (OpenVINO EP) |
| Latence < 20 ms sur GPU NVIDIA | TensorRT FP16 ou INT8 |
| Modèle trop gros pour mémoire edge | Pruning structuré + LiteRT (ex-TFLite) / Core ML |
| LLM > 7B à servir sur 1 GPU | GPTQ ou AWQ 4-bit, via LLM Compressor ou GPTQModel |
| Contrainte de qualité stricte (< 0,5 % drop) | QAT ou distillation |
| Pipeline cross-framework | ONNX export + ORT |

---

## Workflow en 7 étapes

### 1. Profiler et fixer les objectifs

**Avant toute optimisation**, mesurer la baseline sur le hardware de production.

```python
# PyTorch Profiler (CPU+GPU)
import torch
from torch.profiler import profile, ProfilerActivity

with profile(activities=[ProfilerActivity.CPU, ProfilerActivity.CUDA],
             record_shapes=True, profile_memory=True) as prof:
    model(inputs)

print(prof.key_averages().table(sort_by="self_cpu_time_total", row_limit=15))   # GPU : "self_device_time_total"
prof.export_chrome_trace("trace.json")  # ouvrir dans https://ui.perfetto.dev
```

Grille d'objectifs à remplir avant de commencer :

| Métrique | Valeur actuelle | Cible | Tolérance dégradation |
|---|---|---|---|
| Latence P95 (ms) | ? | ? | +0 % |
| Taille modèle (MB) | ? | ? | — |
| Accuracy / F1 | ? | — | -0,5 % max |
| VRAM / RAM (MB) | ? | ? | — |

---

### 2. Quantification (technique la plus rapide)

`torch.quantization` / `torch.ao.quantization` est déprécié et voué à disparaître de PyTorch : utiliser **torchao** (`pip install torchao`).

**PTQ INT8 statique — torchao, flux pt2e (sans réentraînement)**
```python
import torch
from torchao.quantization.pt2e.quantize_pt2e import prepare_pt2e, convert_pt2e

model.eval()
exported = torch.export.export(model, example_inputs).module()
prepared = prepare_pt2e(exported, quantizer)   # quantizer propre au backend (x86, XNNPACK pour ARM/mobile…)

# Calibration : passer ~100-500 exemples représentatifs
with torch.no_grad():
    for batch in calibration_loader:
        prepared(batch)

quantized = convert_pt2e(prepared)
```

Choix du `quantizer` et sauvegarde : [tutoriels torchao](https://docs.pytorch.org/ao/stable/pt2e_quantization/pt2e_quant_ptq.html).

**PTQ INT8 dynamique — ONNX Runtime (le plus portable ; adapté aux Transformers et RNN, pas aux CNN)**
```python
from onnxruntime.quantization import quantize_dynamic, QuantType

quantize_dynamic(
    "model.onnx",
    "model_int8.onnx",
    weight_type=QuantType.QInt8
)
```

**LLM — bitsandbytes 4-bit (Hugging Face)**
```python
from transformers import AutoModelForCausalLM, BitsAndBytesConfig

bnb_config = BitsAndBytesConfig(
    load_in_4bit=True,
    bnb_4bit_quant_type="nf4",
    bnb_4bit_compute_dtype=torch.bfloat16,
    bnb_4bit_use_double_quant=True,
)
model = AutoModelForCausalLM.from_pretrained("mistralai/Mistral-7B-v0.1",
                                              quantization_config=bnb_config,
                                              device_map="auto")
```

**QAT (quand PTQ dégrade > seuil)**
```python
from torchao.quantization.pt2e.quantize_pt2e import prepare_qat_pt2e, convert_pt2e

exported = torch.export.export(model.train(), example_inputs).module()
prepared = prepare_qat_pt2e(exported, quantizer)   # insère la quantification simulée
# Fine-tune 3-5 epochs avec LR réduit (~10x), sur `prepared`
train(prepared)
quantized = convert_pt2e(prepared)
```

---

### 3. Pruning (élagage)

**Choix de la stratégie :**
- Non structuré → sparsité maximale, gains réels seulement avec un moteur d'inférence qui exploite la sparsité
- Structuré (filtres/couches) → gains directs sur CPU/GPU classiques ✓, **à condition de retirer vraiment les filtres** (`torch.nn.utils.prune` ne fait que les mettre à zéro)
- 2:4 semi-structuré → gain x2 sur GPU NVIDIA Ampere+ via sparsité matérielle ✓

```python
import torch.nn.utils.prune as prune

# Pruning structuré : met à ZÉRO 30 % des filtres conv (la couche garde sa taille).
# Pour un gain de vitesse, les retirer ensuite, par ex. avec torch-pruning
prune.ln_structured(model.layer1[0].conv1, name='weight', amount=0.3, n=2, dim=0)

# Pruning global non structuré (tous les modules conv+linear)
parameters_to_prune = [
    (module, 'weight')
    for module in model.modules()
    if isinstance(module, (torch.nn.Conv2d, torch.nn.Linear))
]
prune.global_unstructured(parameters_to_prune,
                           pruning_method=prune.L1Unstructured,
                           amount=0.4)

# Rendre le pruning permanent
for module, _ in parameters_to_prune:
    prune.remove(module, 'weight')
```

Après pruning, **fine-tuner obligatoirement** 3-10 epochs avec LR = 1/10 du LR d'origine.

---

### 4. Distillation de connaissances

Quand on veut un modèle student 5-10x plus petit avec < 1 % de dégradation.

```python
import torch.nn.functional as F

def distillation_loss(student_logits, teacher_logits, labels,
                      temperature=4.0, alpha=0.7):
    # Soft loss (KL divergence sur les distributions adoucies)
    soft_targets = F.softmax(teacher_logits / temperature, dim=-1)
    soft_student = F.log_softmax(student_logits / temperature, dim=-1)
    kd_loss = F.kl_div(soft_student, soft_targets, reduction='batchmean') * (temperature ** 2)

    # Hard loss (cross-entropy sur les vrais labels)
    ce_loss = F.cross_entropy(student_logits, labels)

    return alpha * kd_loss + (1 - alpha) * ce_loss
```

Valeurs de départ : `temperature=4`, `alpha=0.7`. Augmenter `temperature` si le teacher est très confiant.

---

### 5. Export ONNX et optimisation du graphe

```python
import torch
import onnx
import onnxruntime as ort

# Export (pip install onnx onnxscript) — l'exporteur dynamo est le défaut depuis PyTorch 2.9
model.eval()
dummy_input = torch.randn(2, 3, 224, 224)      # lot de 2 : un lot de 1 peut être figé à l'export
torch.onnx.export(
    model, (dummy_input,), "model.onnx",
    input_names=["input"], output_names=["output"],
    dynamic_shapes=({0: "batch_size"},),       # remplace dynamic_axes, déprécié
)

# Vérification
onnx.checker.check_model("model.onnx")

# Optimisation du graphe (fusions conv+bn, nœuds morts) : ONNX Runtime la fait au chargement ;
# on l'enregistre ici pour accélérer les démarrages suivants
opts = ort.SessionOptions()
opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
opts.optimized_model_filepath = "model_opt.onnx"
ort.InferenceSession("model.onnx", opts, providers=["CPUExecutionProvider"])
```

Modèles Transformer : fusions d'attention en plus avec `from onnxruntime.transformers.optimizer import optimize_model`, puis `optimize_model("model.onnx", model_type="bert", num_heads=..., hidden_size=...)` (`"gpt2"`, `"vit"`…). Ne pas l'appliquer à un CNN.

**Benchmark ONNX Runtime vs PyTorch :**
```python
import onnxruntime as ort, time, numpy as np

sess = ort.InferenceSession("model_opt.onnx",
       providers=["CUDAExecutionProvider", "CPUExecutionProvider"])

inp = {"input": np.random.randn(1, 3, 224, 224).astype(np.float32)}
# Warmup
for _ in range(10): sess.run(None, inp)

t0 = time.perf_counter()
for _ in range(200): sess.run(None, inp)
print(f"ORT latency: {(time.perf_counter()-t0)/200*1000:.2f} ms")
```

---

### 6. Optimisations hardware spécifiques

**TensorRT (GPU NVIDIA) :**
```bash
# Partir du model.onnx d'origine, pas de model_opt.onnx (nœuds propres à ONNX Runtime).
# TensorRT 11 a retiré --fp16, --int8, --calib et --best : la précision se règle avant, avec ModelOpt
pip install --extra-index-url https://pypi.nvidia.com "nvidia-modelopt[all]"
python -m modelopt.onnx.autocast --onnx_path model.onnx --output_path model_fp16.onnx
# INT8 : python -m modelopt.onnx.quantization --onnx_path model.onnx \
#          --calibration_data calib.npz --output_path model_int8.onnx

trtexec --onnx=model_fp16.onnx \
        --saveEngine=model_fp16.engine \
        --minShapes=input:1x3x224x224 \
        --optShapes=input:8x3x224x224 \
        --maxShapes=input:32x3x224x224
```

**OpenVINO (Intel CPU/GPU) :**
```bash
# L'ancien outil `mo` (paquet openvino-dev) a été retiré en 2025 ; ovc est dans le paquet openvino
pip install openvino
ovc model.onnx --output_model openvino_model/model.xml   # poids compressés en FP16 par défaut
```

**LiteRT, ex-TFLite (mobile Android/iOS) :**
```python
# Depuis TensorFlow/Keras. Depuis PyTorch : paquet litert-torch
import tensorflow as tf
converter = tf.lite.TFLiteConverter.from_saved_model("saved_model/")
converter.optimizations = [tf.lite.Optimize.DEFAULT]
converter.target_spec.supported_types = [tf.float16]
tflite_model = converter.convert()
open("model.tflite", "wb").write(tflite_model)
```

---

### 7. Validation et benchmarking final

```python
# Checklist de validation avant déploiement
import numpy as np

def validate_optimization(original_model, optimized_runner, test_loader, tol=1e-3):
    # tol=1e-3 convient à un export FP32. En FP16 ou INT8 l'écart est normal et plus grand :
    # juger sur la métrique métier (accuracy, F1), pas sur cet écart
    diffs = []
    for inputs, _ in test_loader:
        ref = original_model(inputs).detach().numpy()
        opt = optimized_runner(inputs)
        diffs.append(np.abs(ref - opt).max())
    print(f"Max output diff: {max(diffs):.6f} (tol={tol})")
    assert max(diffs) < tol, "REGRESSION NUMERIQUE DETECTEE"
```

Métriques à documenter impérativement :

| Métrique | Avant | Après | Delta |
|---|---|---|---|
| Accuracy / F1 | | | |
| Latence P95 ms | | | |
| Taille fichier MB | | | |
| VRAM peak MB | | | |
| Throughput img/s | | | |

---

## Anti-patterns et pièges

**1. Optimiser sans mesurer sur le hardware cible**
INT8 sur CPU x86 peut être plus lent que FP32 si les opérateurs ne sont pas supportés nativement. Toujours mesurer sur le vrai hardware.

**2. Combiner toutes les techniques d'un coup**
Quantification + pruning + distillation ensemble = impossible de diagnostiquer la source de dégradation. Une technique à la fois, mesurer entre chaque.

**3. Calibration non représentative pour PTQ**
Calibrer sur le jeu de test → fuite d'information. Calibrer sur un sous-ensemble du train. 100-500 exemples suffisent ; plus n'améliore pas.

**4. Ignorer les couches sensibles**
Premières et dernières couches du réseau sont souvent très sensibles à la quantification. Utiliser `per-channel` plutôt que `per-tensor`, ou les laisser en FP32.

**5. Oublier le dynamic batching**
Un modèle optimisé pour batch=1 peut ne pas bénéficier du throughput à batch=32. Configurer `dynamic_shapes` à l'export ONNX et profiler les deux cas.

**6. Ne pas vérifier la cohérence numérique**
Les exporteurs ONNX ont des bugs sur certains opérateurs (attention masks, custom layers). Toujours comparer les sorties sur un jeu fixe.

**7. Pruning non structuré sans framework sparse**
PyTorch met les poids à zéro mais la couche reste dense en mémoire. Gain réel uniquement avec un moteur qui exploite la sparsité ou un format sparse explicite. SparseML et DeepSparse sont abandonnés depuis juin 2025 : ne pas bâtir dessus.

---

## Bonnes pratiques 2026

- **bitsandbytes (8-bit, NF4)** : pratique pour essayer ou fine-tuner (QLoRA) un LLM sur un GPU à mémoire limitée. Pour servir à grande échelle, préférer un modèle pré-quantifié (AWQ, GPTQ, FP8) avec vLLM.
- **AWQ ou GPTQ 4-bit** : qualité proche ; mesurer les deux sur sa tâche. `AutoAWQ` est archivé : quantifier avec `llmcompressor` ou `gptqmodel`.
- **torch.compile() (PyTorch 2.x)** : avant toute optimisation manuelle, tester `model = torch.compile(model, mode="reduce-overhead")` — gain gratuit 10-40 % sans perte de qualité.
- **Attention optimisée** : SDPA (`torch.nn.functional.scaled_dot_product_attention`) utilise déjà un noyau Flash Attention quand le GPU le permet. N'installer `flash-attn` que si un profil montre un gain.
- **Continual calibration** : pour les modèles en production, recalibrer la quantification PTQ à chaque dérive significative de la distribution des données.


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
