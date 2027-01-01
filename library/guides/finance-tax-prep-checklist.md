---
name: finance-tax-prep-checklist
description: Aide à préparer sa déclaration d'impôts avec une checklist de documents et étapes, adaptée au profil fiscal (salarié, freelance, auto-entrepreneur, SCI, mixte). À utiliser quand l'utilisateur veut préparer ses impôts ou organiser ses documents fiscaux. Se déclenche aussi avec "impôts", "déclaration fiscale", "documents pour les impôts", "préparer mes impôts", "saison fiscale". Also triggers on "tax return checklist", "prepare my taxes", "tax documents".
---

# Tax Prep Checklist

## Étape 1 — Qualifier le profil fiscal

Demander :
- **Pays** (France par défaut si non précisé)
- **Statut** : salarié seul / salarié + revenus annexes / freelance / auto-entrepreneur / gérant de société / SCI / mixte
- **Situation familiale** : célibataire, pacsé, marié, enfants à charge
- **Changements N-1** : mariage, naissance, achat immobilier, déménagement, licenciement, héritage

Ce profil détermine quelles sections de la checklist sont pertinentes.

---

## Étape 2 — Checklist documents par catégorie

### Identité & situation
- [ ] Avis d'imposition N-2 (pour pré-remplissage et comparaison)
- [ ] Justificatif de domicile récent (< 3 mois)
- [ ] Changement de situation : acte de mariage/PACS, livret de famille, jugement de divorce

### Revenus salariés
- [ ] Dernière fiche de paie de l'année (décembre N-1) — récapitulatif annuel brut/net
- [ ] Attestation de l'employeur si différente des fiches
- [ ] Indemnités chômage (ARE) : relevé annuel Pôle Emploi / France Travail
- [ ] Indemnités journalières maladie : relevé CPAM

### Revenus d'activité indépendante (freelance / AE)
- [ ] Relevé CA annuel (plateforme AE, logiciel compta, export bancaire)
- [ ] Déclarations CA mensuelles/trimestrielles déposées (URSSAF)
- [ ] Charges réelles déductibles si régime réel : factures fournisseurs, loyer pro, matériel, logiciels, déplacements
- [ ] Relevé cotisations sociales payées (URSSAF, CIPAV, SSI)

### Revenus fonciers (SCI / location nue ou meublée)
- [ ] Bail(s) en cours + montant loyers perçus
- [ ] Charges : intérêts d'emprunt, taxe foncière, charges de copropriété, travaux
- [ ] Relevé de prêt immobilier (part intérêts vs capital)
- [ ] Statut LMNP/LMP si meublé : bilan comptable ou liasse fiscale

### Revenus financiers
- [ ] IFU (Imprimé Fiscal Unique) de chaque établissement bancaire / courtier
- [ ] Relevés PEA, assurance-vie : rachats, dividendes, plus-values réalisées
- [ ] Cryptomonnaies : export CSV des transactions de l'année N-1 (Koinly, CoinTracking, ou export brut)

### Charges déductibles & réductions d'impôt
- [ ] Dons associations loi 1901 / cultuelles : reçus fiscaux
- [ ] Emploi à domicile (garde enfant, ménage) : attestation CESU ou Pajemploi
- [ ] Frais réels salariés (si option frais réels) : km pro, repas, double résidence — tous justificatifs
- [ ] Investissement Pinel / Denormandie / Malraux : attestation promoteur
- [ ] Versements PER (Plan Épargne Retraite) : attestation déductible
- [ ] Frais de scolarité enfants : attestation établissement

---

## Étape 3 — Timeline France (repère : campagne 2026, revenus 2025)

| Date | Action |
|------|--------|
| 9 avril 2026 | Ouverture du service en ligne impots.gouv.fr |
| 19 mai 2026 | Date limite de la déclaration papier |
| 21 mai 2026 | Date limite zone 1 (dép. 01–19 + non-résidents) |
| 28 mai 2026 | Date limite zone 2 (dép. 20–54, Corse comprise) |
| 4 juin 2026 | Date limite zone 3 (dép. 55–976, DOM compris) |
| Juillet–août | Avis d'imposition disponibles, ajustement taux PAS |

> Les dates changent chaque année. Le calendrier 2027 (revenus 2026) n'était pas publié au 01/01/2027 : le vérifier sur impots.gouv.fr avant de donner une échéance.

> Pour les autres pays, demander à l'utilisateur ou consulter le site de l'administration fiscale locale.

---

## Étape 4 — Tableau de suivi (à personnaliser)

```markdown
| Document              | Statut     | Source                        | Notes              |
|-----------------------|------------|-------------------------------|--------------------|
| Fiche de paie déc.    | ✅ Reçu    | Espace RH / coffre-fort RH    |                    |
| IFU BoursoBank        | ⏳ Attente | Espace client > Fiscalité     | Disponible fév.    |
| Attestation dons      | ✅ Reçu    | Email association             | Montant : 150 €    |
| Export crypto         | ❌ Manque  | Koinly export CSV N-1         | À faire            |
```

---

## Étape 5 — Points à clarifier avec un comptable

Orienter vers un expert-comptable ou l'administration (impots.gouv.fr) pour :
- Choix régime micro vs réel (freelance / foncier)
- Optimisation PER, déficits fonciers, moins-values reportables
- Impatrié / expatrié : convention fiscale applicable
- Indivision, SCI IS vs IR
- Régularisation taux PAS après changement de situation

---

## Garde-fous et pièges fréquents

- **IFU manquant** : disponible mi-février ; ne pas déclarer avant réception sinon correction obligatoire.
- **Frais réels** : option à refaire chaque année ; vérifier si gain > abattement 10 % avant de choisir (modifiable ensuite par le service de correction en ligne).
- **Cryptomonnaies** : cessions contre euros imposables, sauf si leur total de l'année ne dépasse pas 305 € (art. 150 VH bis CGI) ; un échange crypto/crypto sans soulte n'est pas imposé l'année de l'échange. Comptes ouverts sur une plateforme étrangère à déclarer chaque année (formulaire 3916-bis, amende de 750 € par compte omis). Règles à revérifier sur impots.gouv.fr.
- **Déclaration pré-remplie ≠ déclaration juste** : toujours vérifier les cases pré-remplies (revenus étrangers, AEA, frais réels oubliés).
- **Délai de reprise** : l'administration peut redresser jusqu'à 3 ans (N+3) ; conserver tous justificatifs au moins 3 ans après l'avis.
- **Pénalités de retard** : 10 % sans mise en demeure, 20 % si dépôt dans les 30 jours d'une mise en demeure, 40 % au-delà ; plus intérêts de retard 0,2 %/mois.
- **Option frais réels déclarée en ligne** : saisir le montant en case 1AK/1BK ; sans montant, l'abattement de 10 % s'applique.

---

## Règles du skill

- Ne calcule PAS l'impôt dû (trop de variables).
- Ne donne pas de conseil d'optimisation fiscale (orienter vers un comptable).
- Adapter au pays si précisé ; sinon France par défaut.
- Pour tout cas complexe (SCI, expatrié, succession), orienter vers un expert-comptable.

> Cette checklist est un outil d'organisation. Pour toute question spécifique, consultez impots.gouv.fr ou un expert-comptable agréé.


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
