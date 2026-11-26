import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsRepository } from "../src/modules/parcels/parcel-bookings.repository.js";
import { createRideBookingsRepository } from "../src/modules/rides/ride-bookings.repository.js";

function transactionClient(modelName) {
  const calls = { booking: null, event: null, options: null, transactionClient: null };
  const tx = {
    [modelName]: {
      create: async ({ data, include }) => {
        calls.booking = { data, include };
        return { id: "created-booking", ...data };
      },
    },
    bookingEvent: {
      create: async ({ data }) => { calls.event = data; },
    },
  };
  const prismaClient = {
    $transaction: async (callback, options) => {
      calls.options = options;
      calls.transactionClient = tx;
      return callback(tx);
    },
  };
  return { prismaClient, tx, calls };
}

test("parcel booking preparation runs on the transaction client at serializable isolation", async () => {
  const fixture = transactionClient("parcelBooking");
  const repository = createParcelBookingsRepository({ prismaClient: fixture.prismaClient });
  let preparedWith;
  const result = await repository.createWithEvent(
    { idempotencyKey: "outside-data" },
    {
      actorUserId: "sender-1",
      metadata: { source: "outside" },
      prepare: async tx => {
        preparedWith = tx;
        return {
          data: { idempotencyKey: "fresh-data" },
          metadata: { source: "fresh" },
          packages: [],
        };
      },
    },
  );

  assert.equal(preparedWith, fixture.tx);
  assert.deepEqual(fixture.calls.options, { isolationLevel: "Serializable" });
  assert.equal(fixture.calls.booking.data.idempotencyKey, "fresh-data");
  assert.equal(fixture.calls.event.metadata.source, "fresh");
  assert.equal(result.id, "created-booking");
});

test("ride booking preparation runs on the transaction client at serializable isolation", async () => {
  const fixture = transactionClient("rideBooking");
  const repository = createRideBookingsRepository({ prismaClient: fixture.prismaClient });
  let preparedWith;
  const result = await repository.createWithEvent(
    { idempotencyKey: "outside-data" },
    {
      actorUserId: "passenger-1",
      metadata: { source: "outside" },
      prepare: async tx => {
        preparedWith = tx;
        return {
          data: { idempotencyKey: "fresh-data" },
          metadata: { source: "fresh" },
        };
      },
    },
  );

  assert.equal(preparedWith, fixture.tx);
  assert.deepEqual(fixture.calls.options, { isolationLevel: "Serializable" });
  assert.equal(fixture.calls.booking.data.idempotencyKey, "fresh-data");
  assert.equal(fixture.calls.event.metadata.source, "fresh");
  assert.equal(result.id, "created-booking");
});

for (const [label, modelName, makeRepository] of [
  ["parcel", "parcelBooking", createParcelBookingsRepository],
  ["ride", "rideBooking", createRideBookingsRepository],
]) {
  test(`${label} booking does not write a booking or event when preparation fails`, async () => {
    const fixture = transactionClient(modelName);
    const repository = makeRepository({ prismaClient: fixture.prismaClient });
    const assessmentError = new Error("location assessment failed");

    await assert.rejects(
      repository.createWithEvent(null, {
        actorUserId: "actor-1",
        prepare: async tx => {
          assert.equal(tx, fixture.tx);
          throw assessmentError;
        },
      }),
      error => error === assessmentError,
    );

    assert.equal(fixture.calls.booking, null);
    assert.equal(fixture.calls.event, null);
    assert.deepEqual(fixture.calls.options, { isolationLevel: "Serializable" });
  });
}
