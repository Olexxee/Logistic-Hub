# Osun administrative crosswalk — evidence review and disposition

**Review date:** 30 November 2026  
**Scope:** GRID3 Osun State + 30 LGA candidates against the canonical Nigeria administrative inventory  
**Disposition:** `HOLD — NO MAPPING APPROVALS`  
**Review class:** Evidence triage and spatial assessment; not a legal boundary certification or a production approval

## 1. Executive decision

The current evidence supports the existence and names of Osun's 30 Local Government Areas, and supports Osun as the parent State. It does **not** yet establish that the pinned GRID3 polygons and OCHA COD-AB polygons are legally authoritative or that their materially different internal LGA allocations represent the same feature-level administrative identities.

Therefore:

- Keep the Osun State mapping and all 30 LGA mappings `PENDING`.
- Do not submit mapping approval decisions through the review endpoint.
- Do not attest the national dataset.
- Do not apply the production operational-scope migration or enable `REVIEWED` scope as part of this review.
- Do not activate service zones, availability, route pricing, or tariffs.
- Obtain source-owner / custodian evidence and complete the independent human review before any mapping decision.

This is a positive evidence result with a constrained disposition: the State-level identity and the 30-LGA administrative inventory are corroborated, but the polygon-to-identity adjudication remains unresolved.

## 2. Evidence inventory and reproducibility

### 2.1 Production crosswalk snapshot

The production read-only audit records:

| Field | Observed value |
|---|---|
| Dataset ID | `cmwlpkm660000wbik0jxtj3do` |
| Source key | `GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES` |
| GRID3 State source SHA-256 | `78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4` |
| GRID3 LGA source SHA-256 | `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9` |
| Canonical snapshot | `NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06` |
| Canonical snapshot SHA-256 | `4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1` |
| Dataset verification status | `PENDING` |
| Verification revision | `812` |

The production audit reports 811/811 mapping rows present, all 811 pending, zero approved, zero rejected, no duplicate source identities or canonical targets, and no invalid LGA parent relationships. The canonical snapshot digest matched the recomputed production snapshot. The 31 Osun source feature identities, canonical candidates, and geometry hashes matched the Osun worklist.

### 2.2 GIS audit artifact

The spatial review used the GitHub Actions artifact `nigeria-lga-spatial-overlay-audit`:

- Workflow run: [46501545036](https://github.com/Olexxee/Logistic-Hub/actions/runs/46501545036)
- Artifact ID: `15419541365`
- Artifact ZIP SHA-256: `9ea0fc19f9912543347a2f53b6823774e220bef93d6dec502bf511e54dec1457`
- Spatial overlay JSON SHA-256: `e1e779fb8b4f4fccc2abb10ae5dffe6451098db3ceee3d77e6d107a7b62a8ef2`
- Osun neighbour-partition JSON SHA-256: `b677414a3919bb363b84cfda96af7647024bb203d95cccfa77a13fe7589657f5`
- Human-review package manifest SHA-256 for GRID3 LGA geometry: `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`
- Human-review package manifest SHA-256 for OCHA LGA geometry: `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c`

The artifact is diagnostic only. Its manifest explicitly records that no mapping approvals, canonical geography changes, dataset attestation, service-zone changes, production database writes, or legal boundary certification were performed.

### 2.3 Source limitations

**GRID3:** The public catalogue lists the Nigeria LGA and State boundary products as December 2020 releases. The LGA FeatureServer describes the LGA layer as released in March 2021. Its service metadata has later edit timestamps, but no feature-level change log was found to establish which features, if any, had geometry changes. The repository's source manifest pins the exact downloaded bytes and records the dataset's intended use as administrative reference and reconciliation, not a gazetted legal boundary.

**OCHA COD-AB:** The pinned source layer version is `2019-04-17`; the catalogue review date is `2025-10-30`. The OCHA source manifest records that the historical acquisition manifest is absent and that the repository snapshot cannot prove a transactional source-service capture. OSGOF is listed among the source contributors/publishers, so the OCHA layer must not be counted as independent corroboration from OSGOF without resolving that lineage.

**OSGOF / National Geospatial Repository:** The Federal Government circular dated 24 January 2024 directs relevant MDAs, including OSGOF, to liaise with the National Population Commission and use the National Geospatial Repository as baseline geospatial data. This is a strong source-owner evidence lead, but the circular is not the repository export, a feature-level crosswalk, or a legal boundary instrument.

## 3. Official Osun administrative identity evidence

The Osun State Government's *State Development Plan 2023–2050* provides useful primary State-government evidence:

- Section 2.5 states that Osun has 30 LGAs and distinguishes those LGAs from LCDAs, Area Councils, and Administrative Offices.
- The same section states that the 30 LGAs were created by the 1999 Constitution, while the other local administrative divisions were created by the State Government.
- Appendix 9 lists local administrative divisions and identifies LGA, LCDA, Area Council, and Administrative Office categories.
- Appendix 10 separately lists the 30 LGAs and their population data, with the source attributed to the Osun Ministry of Local Government and Chieftaincy Affairs.

Source: [Osun State Development Plan 2023–2050](https://www.osunstate.gov.ng/wp-content/uploads/2023/03/OSUN-PLAN-2023-2050-COMPLETE-FINAL-DOCUMENT-1.pdf), section 2.5 (printed page 24; PDF page 25) and Appendices 9–10 (printed pages 178–179; PDF pages 198–199).

This official State publication supports the 30-LGA inventory and helps distinguish statutory LGAs from additional State-created administrative units. It does **not** provide georeferenced LGA polygons, feature identifiers, a GRID3/OCHA code crosswalk, or a signed boundary-change history. It is identity/name evidence, not polygon certification.

A second, more recent State-government record supports the operational count: the Ministry of Local Government and Chieftaincy Affairs' 26 August 2025 budget-call circular is addressed to the heads of the **30 Local Councils and the Area Office**. The Ministry's official page describes its responsibility for local-government administration and compliance with local-government laws. The Office of the Surveyor General's official mandate includes producing authoritative geospatial data and maps for determining boundaries. These sources identify the correct State-level custodians to approach; they still do not supply a feature-level polygon crosswalk. Sources: [2025 Ministry circular](https://www.osunstate.gov.ng/wp-content/uploads/2026/07/BUDGET-CALL-CIRCULAR-FOR-THE-PREPARATION-OF-YEAR-2026-LOCAL-GOVT.pdf), [Ministry mandate](https://www.osunstate.gov.ng/mdas/ministries-2/local-government-and-chieftaincy-affairs/), [Office of the Surveyor General](https://www.osunstate.gov.ng/ministries/office-of-surveyor-general/).

### 3.1 Candidate-by-candidate inventory

The table below joins the current GRID3 candidate draft to the pinned Osun overlay review and the State Government's Appendix 10 names. IoU values are screening metrics from the GRID3–OCHA polygon overlay, not confidence scores or approval criteria.

| GRID3 code / name | Canonical candidate | Osun Plan Appendix 10 name | Spatial finding |
|---|---|---|---|
| `30003` Atakunmosa East | `NG030003` Atakumosa East | Atakumosa East | Reciprocal different-name lead; IoU 0.652 |
| `30004` Atakunmosa West | `NG030004` Atakumosa West | Atakumosa West | Reciprocal different-name lead; IoU 0.696 |
| `30001` Ayedade | `NG030001` Aiyedade | Ayedaade | Reciprocal different-name lead; IoU 0.670 |
| `30002` Ayedire | `NG030002` Aiyedire | Ayedire | Reciprocal different-name lead; IoU 0.733 |
| `30005` Boluwaduro | `NG030005` Boluwaduro | Boluwaduro | Same-name IoU 0.653 |
| `30006` Boripe | `NG030006` Boripe | Boripe | Low-IoU same-name; 0.367 |
| `30007` Ede North | `NG030007` Ede North | Ede North | Low-IoU same-name; 0.371 |
| `30008` Ede South | `NG030008` Ede South | Ede South | Same-name IoU 0.661 |
| `30009` Egbedore | `NG030009` Egbedore | Egbedore | Same-name IoU 0.731 |
| `30010` Ejigbo | `NG030010` Ejigbo | Ejigbo | Same-name IoU 0.768 |
| `30011` Ife Central | `NG030011` Ife Central | Ife Central | Same-name IoU 0.655 |
| `30012` Ife East | `NG030012` Ife East | Ife East | Same-name IoU 0.518 |
| `30013` Ife North | `NG030013` Ife North | Ife North | Low-IoU same-name; 0.442 |
| `30014` Ife South | `NG030014` Ife South | Ife South | Same-name IoU 0.591 |
| `30015` Ifedayo | `NG030015` Ifedayo | Ifedayo | Same-name IoU 0.701 |
| `30016` Ifelodun | `NG030016` Ifelodun | Ifelodun | Same-name IoU 0.517 |
| `30017` Ila | `NG030017` Ila | Ila | Same-name IoU 0.732 |
| `30018` Ilesha East | `NG030018` Ilesha East | Ilesa East | Low-IoU same-name; 0.479 |
| `30019` Ilesha West | `NG030019` Ilesha West | Ilesa West | Low-IoU same-name; 0.424 |
| `30020` Irepodun | `NG030020` Irepodun | Irepodun | Low-IoU same-name; 0.214 |
| `30021` Irewole | `NG030021` Irewole | Irewole | Same-name IoU 0.809 |
| `30022` Isokan | `NG030022` Isokan | Isokan | Same-name IoU 0.544 |
| `30023` Iwo | `NG030023` Iwo | Iwo | Same-name IoU 0.720 |
| `30024` Obokun | `NG030024` Obokun | Obokun | Same-name IoU 0.812 |
| `30025` Odo Otin | `NG030025` Odo-Otin | Odo-Otin | Reciprocal punctuation/name lead; IoU 0.730 |
| `30026` Ola Oluwa | `NG030026` Ola-oluwa | Ola-Oluwa | Reciprocal punctuation/name lead; IoU 0.760 |
| `30027` Olorunda | `NG030027` Olorunda | Olorunda | Low-IoU same-name; 0.423 |
| `30028` Oriade | `NG030028` Oriade | Oriade | Same-name IoU 0.884 |
| `30029` Orolu | `NG030029` Orolu | Orolu | Same-name IoU 0.586 |
| `30030` Osogbo | `NG030030` Osogbo | Osogbo | Same-name IoU 0.529 |

All 30 candidate rows remain `PENDING_HUMAN_REVIEW` and `approvalEligible=false` in the candidate draft. The canonical codes shown above are proposed candidates, not approved crosswalk decisions.

### 3.2 Name evidence requiring reconciliation

The State Plan itself contains spelling differences between Appendix 9 and Appendix 10:

- Appendix 9 uses “Atakunmosa East/West”; Appendix 10 uses “Atakumosa East/West”.
- Both appendices use “Ayedaade”; GRID3 uses “Ayedade” and OCHA uses “Aiyedade”.
- The State Plan uses “Ayedire”; OCHA uses “Aiyedire”.
- The State Plan uses “Ilesa East/West”; GRID3 and OCHA candidate labels use “Ilesha East/West”.

The State Plan is useful corroboration that these are known Osun LGA names, but its internal spelling variation means the source owner should confirm the official display name and aliases. Do not use punctuation or spelling normalization to approve a feature mapping by itself.

## 4. Spatial findings

### 4.1 State-level comparison

| Metric | GRID3 | OCHA |
|---|---:|---:|
| Osun State area | 8,598.879 km² | 8,654.749 km² |
| State area covered by the other source | 99.583% | 98.940% |

- State polygon intersection-over-union: **0.985326**.
- GRID3's 30 LGA polygons union exactly to its State polygon in the audit: zero uncovered area, zero outside-State area, zero within-source positive-area overlap pairs.
- OCHA's 30 LGA polygons union exactly to its State polygon in the audit: zero uncovered area, zero outside-State area, zero within-source positive-area overlap pairs.

This establishes strong State-outline agreement and internally complete source partitions. It does not establish that the two sources assign every internal boundary to the same LGA.

### 4.2 LGA allocation divergence

The Osun neighbour-partition audit found:

- All 30 GRID3 LGAs intersect at least one differently named OCHA LGA.
- 29 of 30 OCHA LGAs intersect at least one differently named GRID3 LGA.
- Median same-name coverage is 80.60% GRID3-to-OCHA and 81.26% OCHA-to-GRID3.
- 27 GRID3 LGAs have more than 5% of their area intersecting differently named OCHA LGAs; 13 exceed 25%.
- Seven same-name pairs have IoU below 0.50: Boripe, Ede North, Ife North, Ilesha East, Ilesha West, Irepodun, and Olorunda.
- Six reciprocal different-name spatial leads are present: Ayedade/Aiyedade, Ayedire/Aiyedire, Atakunmosa East/Atakumosa East, Atakunmosa West/Atakumosa West, Odo Otin/Odo-Otin, and Ola Oluwa/Ola-oluwa.

The strongest GRID3-to-OCHA differently named allocation signals include:

| GRID3 LGA | Total area intersecting differently named OCHA polygons | Largest different-name overlap |
|---|---:|---|
| Irepodun | 75.30% | Orolu 38.95% |
| Ilesha West | 57.55% | Atakumosa West 26.78% |
| Olorunda | 48.44% | Boripe 29.59% |
| Ede North | 44.58% | Ede South 32.53% |
| Osogbo | 42.78% | Ede North 27.09% |
| Ife East | 41.78% | Ife South 21.45% |
| Ilesha East | 41.09% | Atakumosa East 36.08% |
| Ifelodun | 40.04% | Odo-Otin 32.39% |
| Ife South | 36.61% | Ife North 31.89% |
| Ife Central | 29.82% | Ife North 13.38% |
| Ayedade | 29.05% | Isokan 18.28% |
| Boluwaduro | 25.71% | Ila 12.15% |
| Boripe | 25.06% | Obokun 8.99% |

These are intersection allocations, not confirmed boundary errors or identity swaps. They warrant visual inspection of the original polygons and authoritative source change records. IoU is not a vote, score, or automatic acceptance threshold.

## 5. Review disposition by level

### Osun State

- Candidate: GRID3 feature `1156`, source code `OS`, name `Osun` → canonical candidate `NG-OS`.
- State name and parent context are supported by the Osun State Government publication and the 37-State source inventories.
- State polygon agreement is high (IoU 0.985326).
- **Disposition:** `PENDING`. State geometry source lineage and authoritative boundary status remain unverified; reviewer identity and signed decision are absent.

### 30 LGAs

- The Osun State Plan Appendix 10 corroborates a 30-LGA inventory and supplies a State-government name list.
- The candidate draft contains 30 unique source identities and 30 unique canonical target candidates, with no duplicate targets in the production audit.
- The spatial evidence identifies seven material same-name divergence cases and six reciprocal different-name leads.
- The official State Plan does not identify the GRID3 source feature IDs or certify the GRID3/OCHA polygons.
- **Disposition:** all 30 remain `PENDING`. No item is approved by this report.

## 6. Evidence still required before approval

The following evidence is a hard prerequisite, not optional polish:

1. **Osun State source confirmation:** a dated written response from the Osun State Ministry of Local Government and Chieftaincy Affairs and/or the Office of the Surveyor-General of Osun State confirming the official 30-LGA name/code register, official spelling/aliases, and the relevant boundary edition.
2. **Federal repository evidence:** obtain the actual National Geospatial Repository administrative-boundary export through the National Population Commission / OSGOF custodian, including dataset identifier, version, CRS, feature IDs/codes, publication date, validity date, source lineage, and change history. The 24 January 2024 SGF circular is not a substitute for this data.
3. **GRID3 source-owner evidence:** obtain the source owner's confirmation of the pinned LGA layer version and a feature-level change log or explicit statement that the Osun features have not changed since the relevant source edition.
4. **OCHA source lineage:** obtain the 30 October 2025 COD-AB review outcome and a verifiable source capture/version manifest. Resolve the OSGOF contributor lineage before treating OCHA and OSGOF as independent publishers.
5. **Feature-level adjudication:** visually compare all 30 original GRID3 and OCHA polygons, with priority review of the seven low-IoU and six reciprocal-lead cases. Record the exact feature IDs/codes, neighbouring LGAs, geometry evidence, source vintage, and any supported alias or conflict disposition.
6. **Independent human review:** an authorized reviewer must record evidence URL/reference, rationale, identity, and timestamp. Disputed or high-impact decisions require a second independent reviewer. The State decision must precede dependent LGA decisions.
7. **Production preconditions:** separately verify the operational-scope migration, the pre-existing enabled availability/route flags against inactive Osun service zones, and all service-zone readiness/pricing constraints. This report authorizes none of those actions.

If the source owners cannot supply sufficient evidence, retain the affected mapping as unresolved/pending. Do not force a complete 31-row approval simply to unblock a workflow.

## 7. Controlled next steps

1. Keep production unchanged.
2. Send the evidence request to the Osun State and federal source custodians; record replies as immutable evidence artifacts.
3. Complete the GIS review of the seven low-IoU and six reciprocal-lead cases, then review the remaining 17 cases for consistency.
4. Have an authorized independent reviewer make the State decision first.
5. Only after the State decision, review the 30 LGA decisions individually through the existing authenticated review endpoint.
6. Re-run the Osun verification report. Require `OSUN_SCOPE_VERIFIED` and retain `NATIONAL_DATASET_REVIEW_REQUIRED`.
7. Treat reviewed operational-scope enablement as a separate, explicitly authorized operation. Do not infer authorization from this report.

## 8. Decision record

| Control | Result |
|---|---|
| Osun State candidate approved | No |
| LGA candidates approved | 0 / 30 |
| Candidate target uniqueness | Pass in current audit |
| Parent-State integrity | Pass in current audit |
| GRID3/OCHA State outline agreement | High; not legal certification |
| GRID3/OCHA LGA allocation agreement | Material divergence; human review required |
| Source-owner feature confirmation | Outstanding |
| Independent reviewer decisions | Outstanding |
| National dataset attestation | Not performed |
| Production database mutation | Not performed |
| Operational scope enabled | No |
| Service zones / availability / tariffs changed | No |

**Final disposition: keep all 31 Osun mappings pending. The next blocking dependency is authoritative source-owner evidence and named human adjudication, not another importer or deployment change.**
