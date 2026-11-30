# Osun administrative-boundary adjudication worklist

**Snapshot date:** 2026-11-30  
**Scope:** GRID3 Osun State + 30 GRID3 Osun LGAs  
**Outcome:** `PENDING_HUMAN_ADJUDICATION`  
**Approval performed:** No

## Evidence provenance

The Render production service's startup log records a successful PostgreSQL connection to the Neon endpoint whose base host and endpoint ID match Neon project `logistic-hub`, primary/default branch `production`. The production database was queried read-only on 2026-11-30; all 31 Osun source-feature rows below were confirmed there.

- Current spatial overlay CI run: [run 46501545036](https://github.com/Olexxee/Logistic-Hub/actions/runs/46501545036).
- Spatial overlay JSON SHA-256: `e1e779fb8b4f4fccc2abb10ae5dffe6451098db3ceee3d77e6d107a7b62a8ef2`.
- GRID3 LGA source SHA-256: `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`.
- OCHA LGA source SHA-256: `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c`.
- Canonical snapshot key: `NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06`.
- Canonical snapshot digest: `4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1`.
- Production dataset: `cmwlpkm660000wbik0jxtj3do` (Render-to-Neon binding verified by runtime host match).
- Canonical Osun State ID: `cmwg86inq00idwb5s4dwg9w6b`; canonical code `NG-OS`.
- GRID3 source State code is `OS`; its source feature ID is `1156`.

The State geometry hash and all 30 LGA geometry hashes below were independently recomputed from the current CI GeoJSON review package using the same recursively key-sorted geometry SHA-256 algorithm as the importer. All 31 hashes matched the corresponding production source-feature geometry hashes. The Render runtime host matches the Neon endpoint and primary/default production branch.

## State decision

| Source feature ID | GRID3 code | Source name | Canonical State ID | Canonical code/name | Geometry SHA-256 | Status |
|---|---|---|---|---|---|---|
| 1156 | OS | Osun | cmwg86inq00idwb5s4dwg9w6b | NG-OS / Osun | 01e5ac085fb8696edd2ca58a3760a2fc35ef91f346001e35dba17ead8cfad725 | PENDING |

The current overlay audit does not provide a State polygon IoU. State spatial status is therefore `NOT_ASSESSED`. The State mapping must be human-reviewed first; an LGA must not be approved before it.

## LGA decisions

Every row is a candidate only. All production mappings remain PENDING, all candidate confidence values are NOT SCORED, and no row is approved by this worklist.

The canonical parent for every LGA below is Osun (`NG-OS`, ID `cmwg86inq00idwb5s4dwg9w6b`). Duplicate source identity and duplicate canonical target checks are clear in the production database across the 31-row Osun subset. A spatial/name conflict flag identifies a review priority, not a confirmed identity error.

| GRID3 feature ID | GRID3 code | GRID3 name | Canonical LGA ID | Canonical code / name | IoU | Classification / priority | Geometry SHA-256 |
|---|---|---|---|---|---:|---|---|
| 28660 | 30003 | Atakunmosa East | cmwg86ivu00igwb5su1e9rieg | NG030003 / Atakumosa East | 0.652355 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | f4edf5b60c1967b49186ce298acb1bed80b31c95fdd67cbda34fd812dec0ab75 |
| 28641 | 30004 | Atakunmosa West | cmwg86ivu00ihwb5sm3fcah6i | NG030004 / Atakumosa West | 0.696392 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | 6ab6891b7e9a1652620585688b374dc781cc1ad0b588c1ddea3848f4833e2a0d |
| 28147 | 30001 | Ayedade | cmwg86ivu00iewb5sa4rcwwmy | NG030001 / Aiyedade | 0.669691 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | 6da9df99f5a1bfffc440a6fd16db043440d946670da11b7cc6767870d22a09a2 |
| 28148 | 30002 | Ayedire | cmwg86ivu00ifwb5se8rre64c | NG030002 / Aiyedire | 0.732969 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | c1512a52cc2a2d54169c67bdfe30097e91c63523b35bc7904225d3f777dfe043 |
| 28564 | 30005 | Boluwaduro | cmwg86ivu00iiwb5sjummwygj | NG030005 / Boluwaduro | 0.652633 | EXACT_NAME_PARENT_CANDIDATE / P2 | 49824e2c0357b3ea45cd0895f37a5eeaf380c4d31b20c425939047d91a8da0c8 |
| 28590 | 30006 | Boripe | cmwg86ivu00ijwb5sox6medg5 | NG030006 / Boripe | 0.366933 | EXACT_NAME_LOW_IOU / P1 | da4321a9c52f21596c054138dc19a8bddc3c8364274d8f90b92177278fc53399 |
| 28637 | 30007 | Ede North | cmwg86ivu00ikwb5ssmyatoec | NG030007 / Ede North | 0.371362 | EXACT_NAME_LOW_IOU / P1 | 337443d047a154e20ec43367394bc97b7b638fea8f18cfc47af61f3ed9434e89 |
| 28497 | 30008 | Ede South | cmwg86ivu00ilwb5sowwrxlu4 | NG030008 / Ede South | 0.661237 | EXACT_NAME_PARENT_CANDIDATE / P2 | 49dc822e825fb7b350c7447d53ceab7a59676b62011b8cd5e34e3ed9e54ca04b |
| 28543 | 30009 | Egbedore | cmwg86ivu00imwb5sdclhmjit | NG030009 / Egbedore | 0.730658 | EXACT_NAME_PARENT_CANDIDATE / P2 | 68eac62955d5a7116e03a14828e79cbf3821284c3331a05e7a08e8f000ba9cdb |
| 28629 | 30010 | Ejigbo | cmwg86ivu00inwb5sdqek8ght | NG030010 / Ejigbo | 0.767850 | EXACT_NAME_PARENT_CANDIDATE / P2 | 6c68789ef621e8b16f786d3379898bbbd5c7ef0da8069d2f4ffbd7a7da4deb54 |
| 28583 | 30011 | Ife Central | cmwg86ivu00iowb5sy52phx06 | NG030011 / Ife Central | 0.655060 | EXACT_NAME_PARENT_CANDIDATE / P2 | 340348fdfcdc221fc8a74a43a6062b4b69cba67f761790ce17d04c28f6db55f0 |
| 28559 | 30012 | Ife East | cmwg86ivu00ipwb5s4iq41i8x | NG030012 / Ife East | 0.518387 | EXACT_NAME_PARENT_CANDIDATE / P2 | 5b62df97ce9505b900023e5fbe943fad33a10f85e80d2fc15bba3f087f50b43b |
| 28149 | 30013 | Ife North | cmwg86ivu00iqwb5spjd7b3tv | NG030013 / Ife North | 0.442491 | EXACT_NAME_LOW_IOU / P1 | f61628be393372179d86fb0404eed2cc86d7cd3e18bb357f59810326e3e8153d |
| 28526 | 30014 | Ife South | cmwg86ivu00irwb5s7pzbnvhs | NG030014 / Ife South | 0.591370 | EXACT_NAME_PARENT_CANDIDATE / P2 | 25373a70f332ee17fefde14b08fed65f21e7f154094e65222ae2b245805f93f5 |
| 28576 | 30015 | Ifedayo | cmwg86ivu00iswb5sjiyx3hbf | NG030015 / Ifedayo | 0.700898 | EXACT_NAME_PARENT_CANDIDATE / P2 | a5851c1c4fa7cb2e1e20fadd49be17d7657577c243dffe252ffae638f14da65d |
| 28597 | 30016 | Ifelodun | cmwg86ivu00itwb5stmdk4ioe | NG030016 / Ifelodun | 0.516823 | EXACT_NAME_PARENT_CANDIDATE / P2 | dc581a9bdccfe092c94e8b59e817d144d8cf0b2b47473454540ca368d27a494c |
| 28649 | 30017 | Ila | cmwg86ivu00iuwb5s5p1hia7n | NG030017 / Ila | 0.732390 | EXACT_NAME_PARENT_CANDIDATE / P2 | 9b61b6f7449baab2e52b876cf2a4d4d4bc87ee5ab0a671373507b4c61a31cae3 |
| 28570 | 30018 | Ilesha East | cmwg86ivv00ivwb5s0chl1kkp | NG030018 / Ilesha East | 0.479441 | EXACT_NAME_LOW_IOU / P1 | 0d1a8cc6122912177456212fe135af0154e48b107b3902fa21b6841d14fd7ff7 |
| 28619 | 30019 | Ilesha West | cmwg86ivv00iwwb5sorfoaqoa | NG030019 / Ilesha West | 0.424484 | EXACT_NAME_LOW_IOU / P1 | e0e8381420cfac0007defd5817dee2897b7ee5f21b854a5d274e4f88162e9664 |
| 28773 | 30020 | Irepodun | cmwg86ivv00ixwb5s3ofimowo | NG030020 / Irepodun | 0.213967 | EXACT_NAME_LOW_IOU / P1 | 276ff607da45608841e429c27ac101b520af485cbcb71ab861081a01a99b5c7e |
| 28146 | 30021 | Irewole | cmwg86ivv00iywb5s2tz7l7zx | NG030021 / Irewole | 0.809344 | EXACT_NAME_PARENT_CANDIDATE / P2 | 5d53b0773e64939a268286f2ef40062c9883c97a8eea0a446d91c74134e5a2b0 |
| 28145 | 30022 | Isokan | cmwg86ivv00izwb5sbyd3uqyq | NG030022 / Isokan | 0.544016 | EXACT_NAME_PARENT_CANDIDATE / P2 | 515d3dddcecf4ffd3b897f2cf2ca65dadd5625fad2adda0319f3483e2a2e4fbd |
| 28657 | 30023 | Iwo | cmwg86ivv00j0wb5sfw4j8yja | NG030023 / Iwo | 0.720441 | EXACT_NAME_PARENT_CANDIDATE / P2 | 790b2a370573ef48506d97e8e619f788e1c6894229aa907c7f91f1ea04707e05 |
| 28496 | 30024 | Obokun | cmwg86ivv00j1wb5sijgdyj0p | NG030024 / Obokun | 0.812155 | EXACT_NAME_PARENT_CANDIDATE / P2 | 832d0f75f0d316b8817ceabac8c30819f8175dd794f77e6d78e69ee35900c6c4 |
| 28617 | 30025 | Odo Otin | cmwg86ivv00j2wb5sh1sjpi5f | NG030025 / Odo-Otin | 0.729578 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | 2434f6d54942b10c474413352763bca43683a341324f59e7dcb86d16e8d92a99 |
| 28588 | 30026 | Ola Oluwa | cmwg86ivv00j3wb5szf62ngrd | NG030026 / Ola-oluwa | 0.760368 | DIFFERENT_NAME_SPATIAL_LEAD / P0 | e2e81b56bebd11ee5a4c4f3753b1fd7df6c8e9abb5d031d69ed55be53adb19db |
| 28635 | 30027 | Olorunda | cmwg86ivv00j4wb5sr1uu877u | NG030027 / Olorunda | 0.423239 | EXACT_NAME_LOW_IOU / P1 | 6a1f8b63cbb91743ccb3745364afc47f599d28cdb21d374764fb407909826751 |
| 28557 | 30028 | Oriade | cmwg86ivv00j5wb5snibss0df | NG030028 / Oriade | 0.883582 | EXACT_NAME_PARENT_CANDIDATE / P2 | f8bf07a94f7e9776a8c5e88fea29af627491128784236d77dd31d3a48686da05 |
| 28605 | 30029 | Orolu | cmwg86ivv00j6wb5s0fuudr2s | NG030029 / Orolu | 0.585938 | EXACT_NAME_PARENT_CANDIDATE / P2 | 3485466e2f88d70e68d7731bbd08ab41efc3c1244e5adc2dc6b905c0ffdca20f |
| 28654 | 30030 | Osogbo | cmwg86ivv00j7wb5saj20j9ky | NG030030 / Osogbo | 0.528556 | EXACT_NAME_PARENT_CANDIDATE / P2 | af43868efc6f84e8a3b004997f491c53dca8b9dba69f0caf559cae15b35ddb7c |

## Review instructions

1. Review the Osun State mapping first. Its State spatial status is currently `NOT_ASSESSED`; obtain authoritative evidence and complete the spatial review.
2. Do not approve an LGA until the State mapping is approved.
3. For the six P0 different-name leads, establish identity independently. Do not assume the GRID3/OCHA candidate pair is correct because the IoU is high.
4. For the seven P1 low-IoU exact-name cases, inspect full polygons and parent relationships. A matching normalized name does not override material geometry divergence.
5. For all other LGAs, retain pending status until independent authoritative evidence, rationale, and spatial assessment are recorded.
6. Each approval must use the existing review endpoint. Reviewer identity and timestamp must be recorded. Final decisions require controlled audited supersession.

## Decision safeguards

- Candidate confidence: `NOT_SCORED` for every row.
- Source identity duplicates: 0.
- Canonical target duplicates: 0.
- All 31 production mappings: `PENDING`.
- No human approval or rejection has been performed.
- No operational scope has been enabled.
- IoU and normalized names are research signals only, not identity proof or legal-boundary certification.
- The OCHA historical acquisition manifest is absent; the pinned repository snapshot is not proof of a transactional historical OCHA capture.

This file is a read-only snapshot worklist. The reproducible builder command remains the source for refreshed worklists after downloading the pinned CI overlay artifact and running the adjudication-register builder.
