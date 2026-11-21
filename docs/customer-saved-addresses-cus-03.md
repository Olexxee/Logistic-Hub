# Customer saved addresses — CUS-03

## Scope

Customer-owned saved addresses are reusable booking conveniences. They are not proof of service coverage and do not replace server-side route resolution.

## Data and invariants

- Up to 20 addresses per customer, each with a customer-defined label.
- Store a Maps-verified formatted Nigerian address and selected coordinates.
- Optional state/LGA references, apartment or unit, floor, and delivery instructions.
- At most one preferred pickup address per customer, enforced by a partial unique database index.
- The first saved address becomes preferred unless the customer explicitly marks another address preferred. Up to 20 addresses are allowed per customer.
- Deleting a preferred address promotes the oldest remaining address.
- All reads and mutations are scoped to the authenticated CUSTOMER user.
- Historical ParcelBooking pickup/destination snapshots are never updated when an address changes or is deleted.
- Quote assessment and booking creation continue to re-resolve route coverage and pricing from the booking's confirmed coordinates.

## API

| Method | Path | Behavior |
|---|---|---|
| GET | /api/v1/customer/addresses | List the authenticated customer's addresses, preferred first |
| POST | /api/v1/customer/addresses | Create a saved address |
| PATCH | /api/v1/customer/addresses/:addressId | Update an owned saved address |
| DELETE | /api/v1/customer/addresses/:addressId | Delete an owned saved address |

The API returns the selected coordinates and optional address metadata. It does not return route coverage, quote values, or serviceability guarantees. The booking API separately stores pickup and destination instructions so saved apartment/floor/access details remain attached to the correct stop.

## Customer UX

- Address book lives under the customer workspace.
- Booking may suggest the preferred pickup address, but the customer must confirm it before continuing.
- Manual State/LGA selection remains available; Maps location permission is not required.
- Apartment/floor and delivery instructions are stored separately from the canonical formatted address.
- Quote pricing remains backend-authoritative and is shown as a customer breakdown (transport/fulfilment components, platform charge, total). Internal driver payout is never exposed.

## Verification boundary

Implementation code and unit tests are included in this workstream. Production migration and customer acceptance are separate deployment/acceptance steps; no production data was changed by this branch.
