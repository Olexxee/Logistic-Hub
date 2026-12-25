import test from "node:test";
import assert from "node:assert/strict";
import { validateListParcelBookings } from "../src/modules/parcels/parcel-bookings.validators.js";

test("parcel booking list accepts AWAITING_PARTNER_ASSIGNMENT", () => {
  const req = { query: { status: "AWAITING_PARTNER_ASSIGNMENT" } };
  let nextError = null;

  validateListParcelBookings(req, {}, error => { nextError = error ?? null; });

  assert.equal(nextError, null);
  assert.equal(req.validated.query.status, "AWAITING_PARTNER_ASSIGNMENT");
});

test("parcel booking list rejects unknown lifecycle statuses", () => {
  const req = { query: { status: "UNKNOWN_STATUS" } };
  let nextError = null;

  validateListParcelBookings(req, {}, error => { nextError = error ?? null; });

  assert.ok(nextError);
  assert.equal(req.validated, undefined);
});
