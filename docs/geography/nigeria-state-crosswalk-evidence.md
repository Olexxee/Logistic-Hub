# Nigeria State crosswalk evidence attachment

## Purpose

This step attaches a reproducible evidence package to the 37 paired State decisions in the Nigeria GRID3–OCHA adjudication register. It does not approve decisions, verify polygon legal status, persist mappings, modify canonical geography, modify ServiceZones, or change booking behaviour.

## Evidence attached per State

Each pending State decision receives five evidence records:

1. The Constitution of the Federal Republic of Nigeria, 1999. Section 3(1) enumerates the 36 States; the First Schedule Part I identifies the States and their areas; Part II defines the Federal Capital Territory.
2. GRID3 State dataset metadata, identifying the operational administrative level 1 dataset and its eHealth Africa / Proxy Logics attribution.
3. OCHA COD-AB State layer metadata, identifying the ADM1 polygon layer and its source fields.
4. A feature-specific GRID3 query locator for the source `uniq_id`.
5. A feature-specific OCHA query locator for the source `fid`.

All evidence items support the `IDENTITY` claim. The constitutional source supports the legal identity and official name of the administrative entity. The feature-level locators connect each frozen source record to its publisher's service. The source snapshot hashes in the adjudication register remain the reproducible inputs; live service locators may change after capture.

## State review findings

The generated review plan contains 37 unique GRID3 administrative-level-1 features, 37 unique OCHA administrative-level-1 features and 37 unique canonical administrative-area candidates (36 States plus the FCT). Every pair is classified `EXACT_NAME_AND_HIERARCHY`, has matching source labels, and has a `CONSISTENT` spatial screening result at or above IoU 0.90. The canonical identity comparison explicitly recognizes only `FCT` and `Federal Capital Territory` as equivalent designations; it does not treat `Abuja` as a synonym.

The observed State IoU range is 0.928770–0.997045. IoU is a screening metric only. It is not a legal-boundary certification or proof that the two polygon sources are geometrically identical.

The OCHA layer attribution includes OSGOF, eHealth Africa and the United Nations Cartographic Section. Do not treat GRID3 and OCHA as wholly independent geometry lineages merely because they are separately hosted datasets.

## Guardrails

- All 37 State decisions must remain `PENDING`.
- No reviewer identity, review timestamp, final rationale or approval is fabricated.
- No LGA evidence or decision is changed by this step.
- A State that is not a unique exact-name pair, has a non-consistent spatial status, or has IoU below 0.90 is rejected by this standard attachment path and requires manual research.
- The script validates the complete register against 811 features per source before writing output.
- The generated register is a research artifact only. A human reviewer must make the final disposition. Database persistence and dataset attestation remain separate later gates.

## Commands

```bash
npm run test:nigeria-state-crosswalk-evidence
npm run geography:attach:nigeria-state-crosswalk-evidence
```

Optional paths:

```bash
node scripts/attach-nigeria-state-crosswalk-evidence.js --input=path/to/register.json --output=path/to/enriched-register.json --validation=path/to/validation.json
```

Default output files:

- `data/reference/nigeria/nigeria-crosswalk-adjudication-register-state-evidence.json`
- `data/reference/nigeria/nigeria-crosswalk-adjudication-register-state-evidence-validation.json`
