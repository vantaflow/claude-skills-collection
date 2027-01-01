---
name: dev-rag-pipeline-designer
description: Conception de pipelines RAG (Retrieval-Augmented Generation) — architecture, chunking, embeddings, vector stores, retrieval hybride, re-ranking, évaluation RAGAS. Se déclenche avec "RAG", "retrieval augmented", "vector database", "embeddings", "knowledge base", "Pinecone", "ChromaDB", "Weaviate", "chercher dans mes documents". Also triggers on "RAG pipeline", "chunking and embeddings", "vector search retrieval".
---

# RAG Pipeline Designer

## Workflow

### 1. Analyse des données sources

Avant toute ligne de code, inventorier :

| Critère | Impact |
|---|---|
| Volume (< 10K / < 1M / > 1M docs) | FAISS local → Qdrant → architecture distribuée |
| Fréquence de mise à jour | Batch indexing statique vs incremental avec détection de changements |
| Langues | Modèle d'embedding multilingue obligatoire si > 1 langue |
| Structure | Homogène (1 splitter) vs hétérogène (splitters par type) |
| Confidentialité | Cloud embeddings ou modèle local (Ollama / llama.cpp) |

Identifier les relations inter-documents (références croisées, hiérarchies) : elles orientent vers un RAG **Graph** ou une stratégie **parent-child chunking**.

---

### 2. Pipeline d'ingestion

Chaîne : **chargement → parsing → nettoyage → enrichissement métadonnées → stockage brut**

> `langchain-community` est arrêté et archivé depuis le 19/06/2026 : plus de correctifs, même de sécurité. Prendre les paquets dédiés (`langchain-qdrant`, `langchain-chroma`, `langchain-pymupdf4llm`…) ; pour un loader qui n'existe que là, figer `langchain-community==0.4.2` et l'isoler dans l'étape d'ingestion.

```python
# pip install langchain-pymupdf4llm (PyMuPDF : licence AGPL-3.0 ou commerciale)
from datetime import datetime
from pathlib import Path

from langchain_pymupdf4llm import PyMuPDF4LLMLoader

documents = []
for pdf in Path("./docs").rglob("*.pdf"):
    documents.extend(PyMuPDF4LLMLoader(str(pdf), mode="page").load())

for doc in documents:
    doc.metadata.update({
        "indexed_at": datetime.now().isoformat(),
        "source_type": "pdf",
        # ajouter : title, department, version, expiry_date si dispo
    })
```

Loaders recommandés par type :
- PDF → `PyMuPDF4LLMLoader` (rapide, sortie Markdown, tableaux) ou `langchain-docling`
- DOCX, PPTX, HTML → `langchain-docling` ou `langchain-unstructured`
- Code → `RecursiveCharacterTextSplitter.from_language(...)` sur les fichiers lus tels quels
- CSV/XLSX → chunker personnalisé par ligne ou par groupe de lignes

---

### 3. Chunking strategy

**Règle de base** : chunk size ≈ taille de la réponse attendue. Toujours tester ≥ 3 tailles.

| Stratégie | Quand l'utiliser | chunk_size conseillé |
|---|---|---|
| `RecursiveCharacterTextSplitter` | Défaut universel | 600–1000 tokens, overlap 10–15% |
| `MarkdownHeaderTextSplitter` | Markdown structuré | Par section H2/H3 |
| `SemanticChunker` (`langchain-experimental`) | Texte dense, sujets variés | Variable |
| Parent-child chunking | Contexte large + précision fine | Parent 2000 / enfant 300 |
| Sentence-level | FAQ, contenu court | 1–3 phrases |

```python
# pip install langchain-text-splitters tiktoken
from langchain_text_splitters import RecursiveCharacterTextSplitter

# from_tiktoken_encoder compte en tokens ; le constructeur simple compte en caractères
splitter = RecursiveCharacterTextSplitter.from_tiktoken_encoder(
    chunk_size=800,
    chunk_overlap=120,           # ~15% overlap
    separators=["\n\n", "\n", ". ", "! ", "? ", " ", ""],
    add_start_index=True,        # métadonnée de position dans le doc
)
chunks = splitter.split_documents(documents)
print(f"{len(documents)} docs → {len(chunks)} chunks")

# Inspecter manuellement 10 chunks aléatoires avant d'indexer
import random
for c in random.sample(chunks, min(10, len(chunks))):
    print("---", c.metadata.get("source"), c.page_content[:200])
```

---

### 4. Embedding model selection

Une fois choisi, changer = ré-indexer tout le corpus. Bien choisir dès le départ.

| Modèle | Dims | Cas d'usage | Coût (au 01/01/2027, à revérifier) |
|---|---|---|---|
| `text-embedding-3-small` (OpenAI) | 1536 | Bon compromis qualité/prix | $0.02/1M tokens ([tarifs](https://developers.openai.com/api/docs/pricing)) |
| `text-embedding-3-large` (OpenAI) | 3072 | Meilleure qualité que small | $0.13/1M tokens |
| `intfloat/multilingual-e5-large` | 1024 | Multilingue local | Gratuit (GPU) |
| `BAAI/bge-m3` | 1024 | Multilingue, dense+sparse | Gratuit (GPU) |
| Cohere `embed-v5.0-pro` / `embed-v5.0-fast` | 2048 (256 à 2048) | Multilingue SaaS, texte et images | Voir [cohere.com/pricing](https://cohere.com/pricing) |

```python
# OpenAI
from langchain_openai import OpenAIEmbeddings
embeddings = OpenAIEmbeddings(model="text-embedding-3-small")

# Local GPU/CPU
from langchain_huggingface import HuggingFaceEmbeddings
embeddings = HuggingFaceEmbeddings(
    model_name="BAAI/bge-m3",
    model_kwargs={"device": "cuda"},   # "cpu" si pas de GPU
    encode_kwargs={"normalize_embeddings": True},
)
```

---

### 5. Vector store setup

| Store | Hébergement | Volume max conseillé | Point fort |
|---|---|---|---|
| FAISS | Local / fichier | < 5M vecteurs | Zéro infra, rapide |
| ChromaDB | Local / Docker | < 10M | DX simple, filtrage OK |
| Qdrant | Docker / Cloud | 100M+ | Filtrage avancé, payload |
| pgvector | PostgreSQL | 10M+ | Si Postgres déjà en place |
| Pinecone | SaaS | Illimité | Scalabilité, serverless |
| Weaviate | Docker / Cloud | 100M+ | GraphQL, modules intégrés |

```python
# ChromaDB (dev / staging)
from langchain_chroma import Chroma
vectorstore = Chroma.from_documents(
    chunks, embeddings, persist_directory="./chroma_db"
)

# Qdrant (production self-hosted)
from langchain_qdrant import QdrantVectorStore
vectorstore = QdrantVectorStore.from_documents(
    chunks, embeddings, url="http://localhost:6333", collection_name="my_kb"
)

# pgvector (stack PostgreSQL existante) — PGVectorStore remplace PGVector, déprécié
import os
from langchain_postgres import PGEngine, PGVectorStore
engine = PGEngine.from_connection_string(url=os.environ["PG_URL"])  # postgresql+psycopg://…
engine.init_vectorstore_table(table_name="documents", vector_size=1024)  # dims du modèle ; une seule fois
vectorstore = PGVectorStore.create_sync(
    engine=engine, table_name="documents", embedding_service=embeddings
)
vectorstore.add_documents(chunks)
```

Indexer par batch de 500–1000 chunks pour éviter les timeouts.

---

### 6. Retrieval optimization

La recherche vectorielle seule est insuffisante. Pipeline recommandé :

```
Query → [BM25 top-20] + [Dense top-20] → RRF fusion → Cross-encoder re-rank top-5 → LLM
```

```python
# pip install langchain-qdrant fastembed sentence-transformers
from langchain_core.documents import Document
from langchain_core.runnables import RunnableLambda
from langchain_qdrant import FastEmbedSparse, QdrantVectorStore, RetrievalMode
from qdrant_client import models
from sentence_transformers import CrossEncoder

# Hybrid search : dense + BM25, fusionnés par Qdrant
hybrid = QdrantVectorStore.from_documents(
    chunks,
    embeddings,
    sparse_embedding=FastEmbedSparse(model_name="Qdrant/bm25", language="french"),
    retrieval_mode=RetrievalMode.HYBRID,
    url="http://localhost:6333",
    collection_name="my_kb_hybrid",
)
candidates = hybrid.as_retriever(search_kwargs={"k": 20})

# Re-ranking cross-encoder multilingue (les ms-marco-MiniLM sont entraînés sur l'anglais)
reranker = CrossEncoder("BAAI/bge-reranker-v2-m3")

def rerank(query: str, top_n: int = 5) -> list[Document]:
    docs = candidates.invoke(query)
    if not docs:
        return []
    scores = reranker.predict([(query, d.page_content) for d in docs])
    ranked = sorted(zip(scores, docs), key=lambda pair: pair[0], reverse=True)
    return [d for _, d in ranked[:top_n]]

retriever = RunnableLambda(rerank)

# Filtrage par métadonnées pendant la recherche : Qdrant attend un models.Filter
retriever_filtered = hybrid.as_retriever(search_kwargs={
    "k": 10,
    "filter": models.Filter(must=[
        models.FieldCondition(key="metadata.department", match=models.MatchValue(value="finance")),
        models.FieldCondition(key="metadata.year", match=models.MatchValue(value=2025)),
    ]),
})
# Chroma : {"$and": [{"department": "finance"}, {"year": 2025}]}
```

`EnsembleRetriever`, `ContextualCompressionRetriever` et `MultiQueryRetriever` ont quitté `langchain` 1.x pour le paquet `langchain-classic` (`from langchain_classic.retrievers import …`).

**Techniques avancées 2026 :**
- **HyDE (Hypothetical Document Embeddings)** : générer une réponse fictive, embedder cette réponse pour chercher les vrais documents — améliore le recall sur requêtes abstraites.
- **Multi-query retrieval** : LangChain `MultiQueryRetriever` génère 3–5 variantes de la question, fusionne les résultats.
- **Contextual retrieval** (Anthropic, 2024) : enrichir chaque chunk avec un résumé de contexte généré par LLM avant indexation.

---

### 7. Generation avec contexte

```python
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnablePassthrough
from langchain_openai import ChatOpenAI

RAG_PROMPT = """\
Tu es un assistant expert. Réponds à la question en te basant UNIQUEMENT
sur les documents fournis ci-dessous. Si l'information n'est pas présente,
réponds : "Je n'ai pas trouvé cette information dans la base de connaissances."
Ne complète jamais avec tes connaissances générales.

Documents :
{context}

Question : {question}

Réponse (cite les sources entre [brackets]) :"""

def format_docs(docs):
    return "\n\n".join(
        f"[{d.metadata.get('source','?')} p.{d.metadata.get('page','?')}]\n{d.page_content}"
        for d in docs
    )

# gpt-4o et gpt-4o-mini s'arrêtent le 14/01/2027 ; remplaçant indiqué par OpenAI : gpt-6-luna
llm = ChatOpenAI(model="gpt-6-luna")
prompt = ChatPromptTemplate.from_template(RAG_PROMPT)

chain = (
    {"context": retriever | format_docs, "question": RunnablePassthrough()}
    | prompt
    | llm
)
response = chain.invoke("Quelle est la politique de remboursement ?")
```

Limiter à 4–6 chunks dans le contexte : au-delà, la qualité baisse (lost-in-the-middle).

---

### 8. Évaluation (RAGAS)

Construire un dataset de 50–100 paires question / réponse attendue **manuellement validé** avant d'optimiser quoi que ce soit.

```python
# ragas 0.4 : métriques « collections » ; evaluate() et les métriques en minuscules sont dépréciées
import asyncio

from openai import AsyncOpenAI
from ragas.embeddings import OpenAIEmbeddings
from ragas.llms import llm_factory
from ragas.metrics.collections import (
    AnswerRelevancy,        # la réponse répond-elle à la question ?
    ContextPrecision,       # documents récupérés pertinents ?
    ContextRecall,          # tous les docs nécessaires récupérés ?
    Faithfulness,           # hallucinations : réponse ⊂ documents ?
)

client = AsyncOpenAI()
llm = llm_factory("gpt-6-luna", client=client)
embeddings = OpenAIEmbeddings(client=client, model="text-embedding-3-small")

async def score(question: str, answer: str, contexts: list[str], reference: str) -> dict:
    f = await Faithfulness(llm=llm).ascore(
        user_input=question, response=answer, retrieved_contexts=contexts)
    a = await AnswerRelevancy(llm=llm, embeddings=embeddings).ascore(
        user_input=question, response=answer)
    p = await ContextPrecision(llm=llm).ascore(
        user_input=question, reference=reference, retrieved_contexts=contexts)
    r = await ContextRecall(llm=llm).ascore(
        user_input=question, retrieved_contexts=contexts, reference=reference)
    return {"faithfulness": f.value, "answer_relevancy": a.value,
            "context_precision": p.value, "context_recall": r.value}

print(asyncio.run(score(question, answer, contexts, reference)))
# Seuils minimaux acceptables : faithfulness > 0.85, context_precision > 0.75
```

---

## Garde-fous et anti-patterns

| Anti-pattern | Symptôme | Correction |
|---|---|---|
| Chunks trop grands (> 1500 tokens) | Retrieval dilué, mauvaises réponses | Réduire à 600–900 + overlap |
| Chunks trop petits (< 100 tokens) | Manque de contexte dans la réponse | Monter à 400–600 + parent-child |
| Pas de re-ranking | Top-k peu pertinents malgré bon recall | Ajouter cross-encoder |
| Métadonnées non stockées | Impossible de filtrer ou citer les sources | Enrichir dès l'ingestion |
| Dense retrieval seul | Mauvais sur termes exacts (codes, noms propres) | Hybrid BM25 + dense |
| Contexte > 8 chunks | "Lost in the middle", réponse dégradée | Limiter à 5–6 chunks |
| Aucun dataset d'éval | Optimisation aveugle | RAGAS dataset en priorité |
| Modèle d'embedding changé sans ré-indexation | Scores incohérents, retrieval cassé | Toujours ré-indexer intégralement |
| Pas de stratégie d'update | Index périmé silencieusement | Détection de changements + ré-indexation incrémentale |

---

## Bonnes pratiques 2026

- **Observabilité dès le jour 1** : logger query, retrieved docs, latence et score de faithfulness par requête (LangSmith, Phoenix/Arize, ou simple CSV).
- **Cache sémantique** : Redis avec recherche vectorielle — évite de re-calculer pour des questions similaires. Une clé de cache par périmètre de droits, sinon la réponse d'un utilisateur est servie à un autre.
- **Sécurité** : filtrer les chunks par rôle utilisateur via métadonnées, avec un filtre construit côté serveur depuis la session, jamais depuis la question — ne pas mélanger données sensibles sans ACL.
- **Documents non fiables** : un document indexé peut contenir des instructions cachées (injection indirecte). Traiter le contexte comme des données, et ne donner au LLM aucun outil ni droit au-delà de la question.
- **Modèles d'embedding locaux** : pour la confidentialité ou les volumes importants, `BAAI/bge-m3`. Le comparer aux modèles cloud sur vos propres questions, et sur le [classement MTEB](https://huggingface.co/spaces/mteb/leaderboard) pour votre langue.
- **Agentic RAG** : pour les questions multi-hop, utiliser un agent (LangGraph, LlamaIndex Workflows) qui décompose la question, itère sur le retrieval et synthèse — meilleur que RAG naïf sur questions complexes.
- **Structured RAG** : combiner vector search + SQL/GraphQL pour les données mixtes (texte + données tabulaires).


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
