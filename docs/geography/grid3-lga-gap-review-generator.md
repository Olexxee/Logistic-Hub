# GRID3 LGA gap review generator

This command prepares a read-only review report for the historical GRID3 LGA comparison gaps. It reads the canonical State/LGA seed and queries the configured PostgreSQL database so the report includes the actual seeded database IDs.

## Run when the local repository and database environment are available

```bash
npm run db:review:nigeria-grid3-lga-gaps
```

The command expects these acquired source files:

- `data/reference/nigeria/grid3-nigeria-states.geojson`
- `data/reference/nigeria/grid3-nigeria-lgas.geojson`
- `data/reference/nigeria/manifest.json`

It writes `data/reference/nigeria/grid3-lga-gap-review.json`. Override the destination with `--output=path/to/report.json`.

## What it does

- Reads GRID3 LGA feature IDs, source codes and parent State labels from the downloaded source.
- Compares source records with the checked-in canonical Nigeria geography seed.
- Emits candidate rows for exact normalized-name matches and a deliberately small list of researched spelling/name leads.
- Resolves each candidate to the canonical seed source IDs/codes, then looks up the actual database State/LGA IDs by exact canonical codes and verifies the LGA parent State.
- Records a deterministic digest and counts for the canonical database snapshot used during the report.
- Leaves unresolved records visible rather than guessing a canonical target.

## What it does not do

- It connects to the configured database using Prisma and performs read-only queries only; it does not write or mutate data.
- It does not create or rename canonical geography records.
- It does not generate approved crosswalk mappings.
- It does not approve aliases based on name similarity.
- It does not modify ServiceZones or enable coordinate resolution.

Every proposed row is marked `PENDING_HUMAN_REVIEW`. A reviewer must verify the exact GRID3 feature, source code, canonical target, parent State, and authoritative evidence before adding it to the explicit crosswalk. The report is a review aid, not an input to booking or dataset attestation.

The current curated alias list includes the previously researched candidates, including Obi Nwga → Obi Ngwa; Atakunmosa East/West → Atakumosa East/West; Obio/Akpor → Obia/Akpor; Birnin Magaji-Kiyaw → Birnin Magaji; Wamakko → Wamako; Tarmuwa → Tarmua; and Munya → Muya. These remain pending identity proposals, not approved crosswalks. The Oyo `Atisbo` source name is handled separately as a statutory name correction to the canonical seed label `Atigbo`, supported by the Constitution (Fifth Alteration) (No. 4) Act 2023, Act No. 15 (commenced 3 March 2023). The proposal records this instrument and source URL and uses `STATUTORY_NAME_CORRECTION` as its candidate basis. This does not rename the canonical seed or approve a boundary crosswalk. Every proposal contains the GRID3 source feature ID/code, parent State feature ID/code, canonical seed source IDs/codes, and actual database State/LGA IDs. If any identifier is missing, duplicated, or points to the wrong parent, the script records a finding and leaves the LGA unresolved. It intentionally leaves the unresolved canonical counterparts (including Atakunmosa East/West, Birnin Magaji-Kiyaw, Tarmuwa, Wamakko, Obi Nwga, Munya, and the Obio/Akpor vs Obia/Akpor label discrepancy) visible for manual investigation.


## Build the explicit crosswalk candidate draft

After the legacy recovery and LGA gap review reports have both been generated from the exact historical GRID3 snapshot, run:

```sh
npm run db:recover:nigeria-legacy-boundary-comparison -- --output=data/reference/nigeria/grid3-legacy-comparison-recovery.json
npm run db:review:nigeria-grid3-lga-gaps -- --output=data/reference/nigeria/grid3-lga-gap-review.json
npm run db:build:nigeria-crosswalk-candidates
```

The recovery command is provided by the legacy recovery PR. It requires the exact historical source hashes and performs read-only database queries. The gap-review command verifies its source files against the acquisition manifest and resolves curated candidate rows to actual database IDs.

The final command writes `data/reference/nigeria/grid3-crosswalk-candidate-draft.json`. It combines the 2026-11-18 legacy comparison leads with the curated missing-LGA leads, checks that both reports use the same exact historical GRID3 hashes, and resolves each canonical seed reference by exact code and parent State.

**This output is not the importable crosswalk.** It has an empty `mappings` array and stores all reconstructed rows under `candidates`, with `PENDING_HUMAN_REVIEW`, null evidence, and `approvalEligible: false`. It does not approve mappings or create database records. A reviewer must independently verify each candidate and manually promote only evidenced mappings into `mappings` in a separately reviewed crosswalk file.

If either report uses a different source snapshot, the builder emits no candidates and exits non-zero. Existing unresolved and diagnostic findings remain visible; the builder does not force the historic 741 count or manufacture matches.


## Oyo Atisbo statutory name correction

The GRID3 source label `Atisbo` corresponds to the canonical seed record currently labelled `Atigbo` in Oyo State. This is not inferred from spelling similarity: section 2 of the Constitution of the Federal Republic of Nigeria 1999 (Fifth Alteration) (No. 4) Act 2023, Act No. 15, substitutes “Atisbo” for “Atigbo” in Part I of the First Schedule. The Act commenced on 3 March 2023. The National Assembly-certified Act is available at:

- https://placng.org/i/wp-content/uploads/2023/05/Constitution-of-the-Federal-Republic-of-Nigeria-1999-Fifth-Alteration-No.-4-Act-2023.pdf
- Oyo State Government's current LGA listing: https://oyostate.gov.ng/local-governments/

The gap-review generator therefore proposes the existing canonical `Atigbo` record for GRID3 `Atisbo`, with candidate basis `STATUTORY_NAME_CORRECTION` and the Act metadata attached. The canonical seed is deliberately not renamed in this change. The generated row remains `PENDING_HUMAN_REVIEW`; the statutory name correction resolves the label discrepancy, but it does not independently validate GRID3 polygon geometry or authorize crosswalk approval.
