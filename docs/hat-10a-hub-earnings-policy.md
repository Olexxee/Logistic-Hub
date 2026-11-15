# HAT-10A — Hub partner earnings and platform commission policy

**Status:** Architecture and commercial-policy baseline. Documentation only. No schema, runtime, collection, ledger, payable, payout, settlement or migration changes are authorized by this phase.

**Prerequisites:** HAT-09C and HAT-09D are merged. HAT-09C provides immutable package-attributed additional-operation assessments; HAT-09D records why those assessments are not yet collectible.

## 1. Purpose

Define how a partner-operated hub earns money for verified operational services, how Logistic Hub earns its customer platform fee and partner commission, and how direct hub collection is reconciled without confusing operational evidence with financial settlement.

The model is event-driven: a partner earns only when a defined, attributable operational event satisfies its evidence and contractual rules. A hub visit, route plan, booking creation, unconfirmed handover or button click is not by itself an earning event.

This phase establishes the commercial and domain boundaries. It does not activate billing or authorize live financial records.

## 2. Locked commercial decisions

1. **Partner service money belongs to the contracted partner.** A physical HubPoint is a location, not automatically the legal payee. The payee is the verified contracting TransportPartner or other explicitly approved legal entity.
2. **Platform-defined, versioned tariff governance with partner-specific negotiated terms.** Logistic Hub controls the tariff catalogue and publication rules; the active partner agreement determines the contracted rate applicable to that partner/hub and service.
3. **Partner commission is 5% (500 basis points) of eligible gross partner service earnings**, subject to an explicit partner agreement. It is not silently netted into the service tariff.
4. **Customer platform fee is separate platform revenue.** It is disclosed and collected by Logistic Hub separately from the partner's service collection. A direct payment to a hub does not discharge the customer's separate platform-fee obligation.
5. **Direct hub collection is supported as a commercial collection path.** Where the hub collects its service charge directly, the partner account accrues the 5% commission owed to Logistic Hub. The balance is reconciled periodically and remitted by the partner; it is not a per-parcel bank transfer.
6. **Multi-leg intermediate storage is not separately charged to the sender.** The intermediate hub still earns its contracted custody entitlement. That cost is incorporated into the agreed multi-leg operational pricing / commercial arrangement.
7. **Driver compensation is separate.** A hub's driver-assignment service entitlement is not the driver's delivery fare or payout.
8. **Company-operated hubs do not create an external partner payable.** Internal cost/revenue allocation is not a partner settlement.
9. All money is represented in integer minor units (NGN kobo for the initial market); commission rate is stored as basis points, not floating-point percentages.

## 3. Earning categories and event evidence

HAT-10 treats these as distinct earning categories. A later implementation slice must define each category's exact rate unit and state transition.

| Category | Earning trigger | Minimum source evidence | Key exclusion |
|---|---|---|---|
| Receiving | A hub formally accepts custody of the parcel/package | Confirmed HubIntakeRecord with matching booking, delivery leg, hub, receiver and received timestamp | Rejected, cancelled, duplicate or unconfirmed intake |
| Custody / storage | A qualifying custody interval is completed or otherwise becomes contractually payable | Matched intake and release/handover timestamps, hub identity and exception/delay attribution | Sender storage charge is suppressed for intermediate multi-leg custody |
| Hub driver assignment | A qualifying hub-originated driver assignment is committed under the agreed service definition | Authoritative assignment and delivery-leg records, hub actor and assignment outcome | Offer creation, failed/rejected assignment, retries or duplicate assignment events |
| Additional handling | A separately authorized additional operation is completed and assessed | HubAdditionalOperation plus HAT-09C immutable assessment | Ordinary intake, routine custody, normal release or unsupported operation |

### 3.1 Receiving

The baseline unit is one entitlement per accepted package at a partner-operated hub, not one entitlement per API request or retry. If the intake model only records booking-level evidence, the implementation must prove package-level attribution before using a per-package tariff; it must not multiply a booking-level intake row by package count without evidence.

A receiving entitlement is earned once for the relevant accepted custody event. Re-intake after a genuine, separately evidenced new custody transfer may be a distinct event only where the agreement and event identity explicitly allow it. Duplicate intake/replay is never a second earning.

### 3.2 Custody and storage

Customer billing and partner compensation are separate decisions:

- For a multi-leg shipment, the sender is not charged a separate storage fee for intermediate hub custody.
- The intermediate partner still earns the contracted custody entitlement. The amount is incorporated into the agreed multi-leg operational pricing/commercial arrangement.
- For a shipment where storage is customer-billable, the customer tariff may apply only after the agreed free-storage allowance and only for a verified custody period.
- Customer storage charges stop when custody is formally transferred/released; no charge is inferred from an unclosed or inconsistent timestamp.
- Platform-caused delay must not be passed to the sender as an unexpected storage charge. The partner's entitlement and the internal party bearing that exception cost must be determined by the agreement/exception policy.
- Partner-caused avoidable delay, negligence, missing evidence or unauthorized retention must not automatically create additional payable days. It is subject to operational review and contractual adjustment.

The customer multi-leg storage exemption does **not** mean that partner custody is unpaid. Conversely, partner entitlement does **not** authorize a separate sender storage line item.

### 3.3 Hub driver assignment

The hub assignment fee compensates the partner for a contracted coordination/dispatch service. It is not a driver payout.

The implementation must define whether the contractual unit is per parcel, per delivery leg, per qualifying assignment or another explicit unit. The event must be idempotent. Failed offers, repeated API calls and administrative retries do not earn duplicate fees. Reassignment must not automatically create another entitlement; it is chargeable only if the agreement explicitly defines a distinct completed service.

### 3.4 Additional handling

HAT-09C remains the source calculation for completed, authorized, package-attributed additional operations. HAT-10 does not reinterpret customerChargeMinor, platformChargeMinor or totalCustomerChargeMinor from those snapshots as proof of legal beneficiary or settlement allocation. Their commercial semantics must be reconciled in a later, explicit collection design before any collection or posting.

Routine receiving, storage, custody handover and release must not be reclassified as SPECIAL_SORTING or REPACKAGING to create a second fee.

## 4. Customer charge versus partner entitlement versus platform revenue

These are separate financial facts:

- **Customer service charge:** what the sender is charged for the disclosed service, if the applicable commercial model charges the sender.
- **Gross partner entitlement:** the contractual amount earned by the partner for the verified event.
- **Customer platform fee:** a separately disclosed amount collected by Logistic Hub.
- **Partner commission:** 5% of eligible gross partner entitlement, owed by the partner to Logistic Hub under the partner agreement.
- **Net partner amount after commission:** gross entitlement less the commission obligation. This is an analytical net amount; it must not overwrite the gross earning record.
- **Driver compensation:** separate contractual amount owed to the driver for executing a delivery leg.
- **Provider processing fee, taxes, refunds and chargebacks:** separate amounts and obligations; their payer/recognition policy is not settled by this document.

Example (illustrative only):

| Item | Amount |
|---|---:|
| Directly collected hub service charge / gross partner entitlement | ₦2,000 |
| Customer platform fee collected separately by Logistic Hub | ₦300 |
| Partner commission at 5% | ₦100 |
| Partner's amount after commission | ₦1,900 |
| Logistic Hub gross platform revenue before costs | ₦400 |

The ₦100 commission is not another customer charge. The ₦300 platform fee is not part of the partner's service entitlement. The partner's direct collection of ₦2,000 does not prove that Logistic Hub received either the ₦300 platform fee or the ₦100 commission.

This example does not settle merchant-of-record, tax, processing-fee or revenue-recognition treatment. Those require legal/accounting review and confirmation of the selected payment-provider product.

## 5. Partner commission account and direct collection

The selected operating model is a running partner commission account, not one transfer per parcel.

At a conceptual level, the account is an append-only subledger:

- **Accrual:** create a 5% commission obligation when an eligible gross partner earning is finalized under its source evidence and active agreement.
- **Remittance:** record a partner remittance only after independently verified receipt by Logistic Hub.
- **Reversal/adjustment:** use a new, reasoned, authorized compensating entry linked to the original earning/commission record. Never edit or delete the original.
- **Balance:** derive outstanding commission from posted accruals, verified remittances and approved reversals/adjustments. Do not maintain a mutable balance as the only source of truth.
- **Reconciliation:** periodically issue a partner statement showing opening balance, source earnings, commission accruals, remittances, adjustments and closing balance.
- **Overdue treatment:** any account restriction or escalation requires a documented partner policy and notice; it must not silently erase legitimate partner earnings.

Commission must be calculated once from the immutable gross entitlement snapshot. Use integer arithmetic and an explicit rounding rule (to be finalized before implementation); do not use floating-point math. The commission policy version and rate basis points must be snapshotted per earning.

For a directly collected hub service:
1. The hub collects the contracted service charge from the sender.
2. Logistic Hub separately collects its disclosed customer platform fee.
3. The partner's commission obligation accrues against the eligible gross partner entitlement.
4. The partner remits the accumulated commission balance periodically.
5. Logistic Hub reconciles the platform-fee collection and partner commission remittance as separate streams.

Where Logistic Hub itself collects the partner service amount, the collection/settlement design must still preserve gross partner entitlement and commission separately. Any withholding/netting mechanics require an explicit agreement and must not be inferred from the direct-collection model.

A partner account is not a bank account, wallet, escrow or proof that money has moved. The subledger records contractual obligations and verified remittances; it does not hold funds or claim provider settlement capability.

## 6. Beneficiary resolution and hub ownership

HubPoint.partnerId is nullable. Therefore:
- If the hub is linked to an active, verified partner and an effective approved agreement covers the event, the partner can be the beneficiary.
- If the hub has no partner, do not create a partner payable or commission balance by guessing the beneficiary. Route it to the company-operated/internal accounting policy or operational review.
- If the hub's partner changes, historical earnings retain the beneficiary/agreement snapshot effective at the event time. Do not redirect old earnings to the new hub partner.
- The physical operator, hub manager, partner owner and contracting legal entity are not interchangeable identities.

The current PartnerAgreement.custodyClaimsTerms is a JSON field, not a complete typed earning/commission contract. The existing PartnerRate/PartnerRateCard model is oriented to directed delivery pricing, and the current PartnerPayable is uniquely tied to PartnerDeliveryAssignment. None should be overloaded without a dedicated design and integrity review.

## 7. Existing code and data boundaries verified

Source inspection on main confirms:

- HubPoint has an optional partnerId.
- HubIntakeRecord records booking, delivery leg, hub, receiver, status, measured dimensions/weight, evidence, receivedAt and optional releasedAt.
- DeliveryLeg records hub endpoints and has relations to assignments, partner assignments, hub intake records and custody handovers.
- PartnerAgreement has effective dates and custodyClaimsTerms; PartnerRateCard/PartnerRate currently describe directed zone-to-zone partner rates.
- PartnerPayable.partnerDeliveryAssignmentId is unique and required. It is assignment-scoped, not a generic hub-operation payable.
- PartnerSettlementBatch aggregates existing partner payables through PartnerSettlementBatchItem.
- HAT-09C assessment rows are immutable calculation snapshots with per-package tariff snapshots; they have no collection/payable/ledger relationship.

Consequences:
1. Do not attach receiving/storage/assignment earnings to a fabricated PartnerDeliveryAssignment.
2. Do not use DriverPayout for hub earnings.
3. Do not treat HubIntakeRecord itself as a financial posting; it is source evidence.
4. Do not assume custodyClaimsTerms is sufficiently typed or versioned for an auditable rate calculation.
5. Do not assume existing partner settlement batches can include a new payable type without changes to their source identity, integrity constraints and reconciliation rules.

## 8. Target domain shape (design, not schema authorization)

The implementation design should separate:

1. **Operational source event** — immutable reference to the verified intake, custody interval, qualifying hub assignment or HAT-09 assessment.
2. **Partner earning assessment** — one immutable gross entitlement per eligible source event, with event type, source identity, partner/legal beneficiary, hub, booking/leg/package attribution where relevant, currency, amount, tariff/agreement/version snapshot, effective timestamp and idempotency identity.
3. **Platform fee assessment** — separate customer-facing platform fee with disclosure, payer, amount, currency, policy version and collection state.
4. **Commission accrual** — immutable 500-basis-point obligation tied to the gross partner earning and partner agreement version.
5. **Commission account entries** — append-only accrual, verified remittance, reversal and adjustment records; balance derived from entries.
6. **Collection and settlement records** — distinct lifecycles for direct hub collection, platform fee collection, partner remittance and any platform-collected partner settlement.
7. **Ledger journals** — immutable balanced postings after the appropriate authoritative financial event, not merely when an operational event is recorded.

The exact Prisma models, relations, indexes, constraints and migration sequence are intentionally deferred to a separate implementation design. A single polymorphic source ID without a type-safe or otherwise integrity-enforced reference is not acceptable as the only duplicate-prevention mechanism.

## 9. Required invariants

- One source event can create at most one earning per earning category and policy version, unless the contract explicitly models separate units.
- Replayed or concurrent event processing cannot duplicate an earning or commission accrual.
- An earning must reference a verified event, active hub, approved effective agreement, legal beneficiary and exact tariff/policy snapshot.
- Partner commission is exactly 500 basis points of the eligible gross earning under the snapshotted rounding policy.
- The customer platform fee is separate from partner entitlement and commission.
- A direct hub collection does not mark the platform fee as paid.
- A partner commission accrual is not marked remitted until Logistic Hub verifies receipt.
- A customer multi-leg storage exemption never deletes the partner's custody earning.
- A customer storage charge cannot be created for an intermediate multi-leg custody interval.
- A driver assignment earning cannot be confused with driver fare or payout.
- No earning is inferred from an operational event that is cancelled, rejected, duplicated, unsupported or missing required evidence.
- Original earning, commission and remittance entries are immutable; corrections use linked compensating records.
- All money is integer minor units and all calculations are deterministic.
- No original accepted shipment quote or booking payable is mutated to retrofit a later earning or charge.

## 10. Scope boundaries and next slices

HAT-10A establishes the earning/commission policy and source-event mapping. HAT-10B defines the typed partner hub-service tariff and agreement snapshot design in [HAT-10B](hat-10b-hub-service-rate-design.md); implementation remains gated.

| Slice | Scope | Not authorized by HAT-10A |
|---|---|---|
| HAT-10B | Typed partner hub-service rate-card and agreement snapshot design (documented in a separate phase) | No schema/API/runtime implementation or tariff publication |
| HAT-10C | Source-event earning assessment and idempotent gross partner entitlement records | No collection, payout or settlement |
| HAT-10D | 5% commission subledger, direct-collection remittance and partner statements | No bank transfer or automatic account restriction |
| HAT-10E | Customer platform-fee disclosure/assessment and collection boundary | No live payment-provider calls |
| HAT-10F | Unified partner payable/settlement integration and balanced ledger design | No production migration or settlement activation |

HAT-09 additional-operation collection remains separately gated by its disclosure, consent, merchant-of-record, refund, tax, provider and ledger decisions. HAT-10A does not resolve those gates.

## 11. Explicit non-goals

This phase does not:
- add or alter Prisma models, enums, indexes, constraints or migrations;
- call Paystack or another payment provider;
- create or activate customer charges, payment attempts, refunds, ledger entries, partner payables, commission balances, payouts or settlement batches;
- change PAYMENTS_ENABLED or REFUNDS_ENABLED;
- enable direct hub collections or partner remittances in runtime;
- authorize staging or production migration/deployment;
- declare that Paystack supports a particular marketplace, split-settlement, delayed-settlement or transfer arrangement;
- provide legal, tax or accounting advice.

A passing documentation PR or CI check is not evidence of payment-provider eligibility, operational acceptance or production financial readiness.
