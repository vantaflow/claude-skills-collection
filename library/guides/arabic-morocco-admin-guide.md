---
name: arabic-morocco-admin-guide
description: Guide des démarches administratives marocaines pour les professionnels et entrepreneurs (CNSS, impôts, registre de commerce, auto-entrepreneur). Se déclenche avec "démarches Maroc", "CNSS", "registre de commerce", "administration marocaine", "impôts Maroc", "auto-entrepreneur Maroc". Also triggers on "Morocco paperwork", "CNSS registration", "Moroccan tax procedure".
---

# Morocco Admin Guide

## 1. Identification du besoin

Avant toute réponse, qualifier précisément la demande :

| Type de demande | Organisme principal | Délai moyen |
|---|---|---|
| Création auto-entrepreneur | ae.gov.ma / CRI | 24-48 h |
| Création SARL | CRI / Tribunal | 3-5 jours ouvrés |
| Affiliation CNSS (société) | damancom.ma | 5-7 jours |
| Déclaration IS / IR | SIMPL (tax.gov.ma) | Selon échéance |
| Immatriculation registre de commerce | Tribunal de commerce | 2-3 jours |

## 2. Choix du statut juridique

**Critères de décision :**

- **Auto-entrepreneur** → CA annuel < 500 000 MAD (commerce/industrie) ou < 200 000 MAD (services). Pas de comptabilité formelle. Pas de salariés. Impôt libératoire : 0,5 % (commerce, industrie, artisanat), 1 % (services). Services : au-delà de 100 000 MAD de CA annuel avec un même client, l'excédent subit une retenue à la source de 20 % (LF 2027 ; 30 % au-delà de 80 000 MAD avant 2027). Inscription en ligne sur `ae.gov.ma`.
- **Personne physique commerçante (PPC)** → activité artisanale ou commerciale simple, RC obligatoire, IR sur bénéfice net réel.
- **SARL** → 1 associé minimum (SARL-AU), capital librement fixé, responsabilité limitée, IS.
- **SA** → 5 actionnaires minimum, capital ≥ 300 000 MAD (non coté). Gouvernance lourde. Réservé aux projets à financement externe.

**Anti-pattern** : choisir la SARL uniquement pour l'image sans évaluer les charges (expert-comptable obligatoire, tenue de comptabilité). Pour un freelance solo < 200 K MAD/an, auto-entrepreneur est souvent suffisant.

## 3. Création d'entreprise — Étapes détaillées

### 3a. Auto-entrepreneur
```
1. S'inscrire sur ae.gov.ma (CIN + photo + activité)
2. Recevoir attestation d'inscription (email + espace perso)
3. Ouvrir compte bancaire professionnel (optionnel mais recommandé)
4. Déclarer le CA mensuellement ou trimestriellement sur ae.gov.ma
   → Paiement impôt libératoire automatique à la déclaration
5. Cotiser à la CNSS comme travailleur non salarié (AMO obligatoire)
```

### 3b. SARL / SARL-AU
```
1. Certificat négatif         → OMPIC (ompic.ma) | ~230 MAD (à vérifier) | 24-48 h en ligne
2. Rédaction des statuts      → notaire ou fiduciaire | ~2 000-5 000 MAD
3. Dépôt du capital           → banque (blocage obligatoire si capital > 100 000 MAD)
4. Immatriculation au RC      → Tribunal de commerce | ~500-1 500 MAD
5. Publication au BO + JAL    → bulletin officiel (sgg.gov.ma) + journal annonces légales
6. Identifiant fiscal (IF)    → DGI, automatique via CRI
7. Affiliation CNSS           → damancom.ma (dès le 1er salarié ou gérant associé)
8. Patente / Taxe prof.       → DGI, déclaration dans les 30 j de démarrage
```

**Coût total indicatif SARL-AU 2025-2026 :** 5 000 – 12 000 MAD (hors capital social).

## 4. Obligations fiscales

### Impôt sur les Sociétés (IS)
- Taux (réforme LF 2023, achevée en 2026) : 20 % si bénéfice net < 100 M MAD, 35 % à partir de 100 M MAD, 40 % pour banques et assurances (et, selon la LF 2027, ciment et certains distributeurs d'hydrocarbures) — à revérifier sur tax.gov.ma
- Cotisation minimale (CM) : 0,25 % du CA HT (taux 2026), minimum 3 000 MAD, non due les 36 premiers mois d'activité
- **Acomptes provisionnels** : 4 versements trimestriels (mars, juin, sept, déc) sur SIMPL
- Déclaration annuelle IS : avant le 31 mars (clôture 31/12)

### Impôt sur le Revenu (IR)
- Barème progressif 0-37 % en 2027 (LF 2027 : tranche exonérée portée de 40 000 à 60 000 MAD/an, taux maximal abaissé par étapes jusqu'en 2031 — à revérifier sur tax.gov.ma)
- Déclaration annuelle IR : avant le 1er mai (revenus professionnels RNR/RNS), avant le 1er avril (CPU), avant le 1er mars (revenus fonciers, salariés à plusieurs revenus)

### TVA
| Situation | Régime |
|---|---|
| Personne physique, services ou fabrication, CA ≤ 500 K MAD | Exonération sans droit à déduction |
| Personne physique, commerce de détail, CA < 2 M MAD | Non assujetti |
| Au-delà de ces seuils, et sociétés | TVA de droit commun (20 % / 10 % ; 14 % et 7 % supprimés au 01/01/2026) |
- Déclaration mensuelle (CA ≥ 1 M MAD) ou trimestrielle
- Plateforme : SIMPL-TVA, via `tax.gov.ma`

### Taxe Professionnelle
- Déclaration dans les 30 jours suivant le démarrage d'activité
- Base : valeur locative des locaux professionnels × coefficient
- Exonération 5 ans pour nouvelles entreprises (hors certaines activités)

### Pénalités clés
- Retard de déclaration IS/IR : 5 % (dépôt dans les 30 jours), 15 % au-delà, 20 % en cas de taxation d'office
- Retard de paiement : pénalité de 5 % (dans les 30 jours) ou 10 %, plus 5 % le premier mois et 0,5 % par mois suivant
- Défaut de facturation TVA : amende 2 000-50 000 MAD par infraction
- Non-paiement CNSS : majoration 3 % + frais de recouvrement

## 5. CNSS — Affiliation et cotisations

### Affiliation
```
1. Créer compte employeur sur damancom.ma
2. Uploader : statuts ou RC, CIN du gérant, formulaire d'affiliation
3. Obtenir numéro d'affilié (5-7 jours)
```

### Taux de cotisations (au 01/01/2026 — à revérifier sur cnss.ma)
| Branche | Part patronale | Part salariale |
|---|---|---|
| Prestations familiales | 6,40 % | — |
| Prestations courtes (maladie, perte d'emploi) — plafond 6 000 MAD/mois | 1,05 % | 0,52 % |
| Prestations longues (retraite) — plafond 6 000 MAD/mois | 7,93 % | 3,96 % |
| AMO (base + solidarité) | 4,11 % | 2,26 % |
| Taxe de formation professionnelle | 1,60 % | — |
| **Total** (hors accidents du travail, 0,5 à 5 %) | **21,09 %** | **6,74 %** |

- Déclaration mensuelle : avant le 10 du mois suivant sur `damancom.ma`
- Paiement en ligne (virement ou CMI)
- **Anti-pattern** : déclarer le gérant majoritaire associé comme salarié CNSS — il cotise en tant que gérant (régime indépendant) sauf si minoritaire ou tiers.

## 6. Plateformes officielles (2026)

| Plateforme | Usage | URL |
|---|---|---|
| SIMPL (DGI) | IS, IR, TVA, taxe prof. | https://www.tax.gov.ma (rubrique téléservices SIMPL) |
| damancom.ma | CNSS déclarations, AMO | https://www.damancom.ma |
| ae.gov.ma | Auto-entrepreneur | https://www.ae.gov.ma |
| ompic.ma | Certificat négatif, marques | https://www.ompic.ma |
| directentreprise.ma (OMPIC) | Certificat négatif, création en ligne | https://www.directentreprise.ma |
| CRI-Invest (CRI) | Dossiers d'investissement | https://www.cri-invest.ma |
| sgg.gov.ma | Bulletin officiel (BO) | https://www.sgg.gov.ma |

> Plusieurs de ces sites (CNSS, auto-entrepreneur, SGG) ne répondent pas toujours depuis l'étranger : réessayer depuis le Maroc avant de conclure qu'une adresse est morte.

## 7. Garde-fous et pièges fréquents

- **Domiciliation fictive** : adresse non occupée → risque redressement fiscal + refus ouverture compte bancaire. Utiliser un centre de gestion agréé si pas de local.
- **Confusion auto-entrepreneur / société** : un auto-entrepreneur ne peut pas récupérer la TVA ni déduire les charges réelles. Arbitrer dès que CA > 150 K MAD/an ou que les charges déductibles sont significatives.
- **Gérant non affilié CNSS** : le gérant majoritaire (> 50 %) est affilié en tant qu'indépendant ; oublier cette affiliation génère des pénalités CNSS rétroactives.
- **Délai de publication BO** : compter 7-15 jours supplémentaires après dépôt — ne pas promettre une immatriculation express.
- **Loi de finances annuelle** : les taux IS, seuils TVA et cotisations CNSS changent chaque janvier. Vérifier la LF en vigueur avant toute simulation chiffrée.
- **Clôture ≠ 31/12** : une SARL peut avoir une clôture décalée — adapter les échéances IS en conséquence.

## 8. Bonnes pratiques 2026

- Toujours mentionner la source réglementaire (numéro d'article LF ou circulaire DGI).
- Pour toute simulation fiscale, indiquer explicitement l'année de référence de la LF utilisée.
- Recommander un expert-comptable agréé (OEC Maroc) dès qu'il y a des salariés ou un CA > 500 K MAD.
- Orienter vers le CRI local (12 CRI, un par région) pour les questions spécifiques à une wilaya ou un secteur réglementé (BTP, santé, éducation).
- Pour les non-résidents marocains souhaitant créer : vérifier les règles d'investissement en devises auprès de l'Office des Changes (oc.gov.ma) : financement, déclaration de l'investissement ou dispense, justificatifs à garder pour pouvoir retransférer les fonds.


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
