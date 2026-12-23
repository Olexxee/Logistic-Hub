import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerAddressesService } from "./customer-addresses.service.js";
import { ConflictError, NotFoundError, ValidationError } from "../../shared/http/app-error.js";

function fixture(initial = []) {
  const rows = initial.map(row => ({ ...row }));
  const lgas = [
    { id: "ikeja", stateId: "lagos" },
    { id: "surulere", stateId: "lagos" },
    { id: "abeokuta", stateId: "ogun" },
  ];
  const tx = {
    lGA: {
      findFirst: async ({ where }) => lgas.find(lga =>
        lga.id === where.id && lga.stateId === where.stateId
      ) ?? null,
    },
    savedCustomerAddress: {
      count: async ({ where }) => rows.filter(row => row.userId === where.userId).length,
      findMany: async ({ where }) => rows.filter(row => row.userId === where.userId),
      findFirst: async ({ where }) => {
        const matches = rows.filter(row => row.userId === where.userId && (!where.id || row.id === where.id));
        if (where.id) return matches[0] ?? null;
        return matches.sort((a,b) => a.createdAt - b.createdAt)[0] ?? null;
      },
      create: async ({ data }) => {
        const row = { id: `address-${rows.length+1}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        rows.push(row);
        return row;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of rows) {
          if (row.userId !== where.userId) continue;
          if (where.id && typeof where.id === "string" && row.id !== where.id) continue;
          if (where.id?.not && row.id === where.id.not) continue;
          if (where.isPreferredPickup !== undefined && row.isPreferredPickup !== where.isPreferredPickup) continue;
          Object.assign(row, data); count += 1;
        }
        return { count };
      },
      deleteMany: async ({ where }) => {
        const index = rows.findIndex(row => row.id === where.id && row.userId === where.userId);
        if (index < 0) return { count: 0 };
        rows.splice(index, 1); return { count: 1 };
      },
    },
  };
  const prismaClient = { $transaction: async (work) => work(tx), savedCustomerAddress: tx.savedCustomerAddress };
  return { service: createCustomerAddressesService({ prismaClient }), rows };
}

const input = (overrides = {}) => ({
  label: "Home", formattedAddress: "12 Test Road, Ikeja, Lagos", latitude: 6.6, longitude: 3.35,
  stateId: "lagos", lgaId: "ikeja", isPreferredPickup: false, ...overrides,
});

test("first saved address becomes the preferred pickup address", async () => {
  const { service } = fixture();
  const address = await service.create({ userId: "customer-1", input: input() });
  assert.equal(address.isPreferredPickup, true);
  assert.equal(address.latitude, 6.6);
});

test("setting a new preferred address clears the previous preference", async () => {
  const { service, rows } = fixture();
  await service.create({ userId: "customer-1", input: input() });
  const second = await service.create({ userId: "customer-1", input: input({ label: "Office", isPreferredPickup: true }) });
  assert.equal(rows.filter(row => row.userId === "customer-1" && row.isPreferredPickup).length, 1);
  assert.equal(second.label, "Office");
  assert.equal(second.isPreferredPickup, true);
});

test("address updates are owner scoped", async () => {
  const { service } = fixture();
  const address = await service.create({ userId: "customer-1", input: input() });
  await assert.rejects(
    service.update({ userId: "customer-2", addressId: address.id, input: { label: "Other" } }),
    error => error instanceof NotFoundError && error.code === "CUSTOMER_ADDRESS_NOT_FOUND",
  );
});

test("deleting a preferred address promotes the oldest remaining address", async () => {
  const { service, rows } = fixture();
  const first = await service.create({ userId: "customer-1", input: input() });
  const second = await service.create({ userId: "customer-1", input: input({ label: "Office" }) });
  await service.remove({ userId: "customer-1", addressId: first.id });
  assert.equal(rows.find(row => row.id === second.id).isPreferredPickup, true);
});

test("customers cannot exceed the saved address limit", async () => {
  const initial = Array.from({ length: 20 }, (_, index) => ({
    id: `address-${index+1}`, userId: "customer-1", label: `Place ${index+1}`,
    formattedAddress: "12 Test Road, Ikeja, Lagos", latitude: 6.6, longitude: 3.35,
    isPreferredPickup: index === 0, createdAt: new Date(index), updatedAt: new Date(index),
  }));
  const { service } = fixture(initial);
  await assert.rejects(
    service.create({ userId: "customer-1", input: input({ label: "Twenty first" }) }),
    error => error instanceof ConflictError && error.code === "CUSTOMER_ADDRESS_LIMIT_REACHED",
  );
});

test("saved addresses reject an incomplete State/LGA reference pair", async () => {
  const { service } = fixture();
  await assert.rejects(
    service.create({ userId: "customer-1", input: input({ lgaId: null }) }),
    error => error instanceof ValidationError,
  );
});

test("saved addresses reject an LGA that belongs to a different State", async () => {
  const { service } = fixture();
  await assert.rejects(
    service.create({ userId: "customer-1", input: input({ stateId: "ogun", lgaId: "ikeja" }) }),
    error => error instanceof ValidationError && error.details?.[0]?.field === "lgaId",
  );
});

test("administrative identity updates validate the merged State/LGA pair", async () => {
  const { service } = fixture();
  const address = await service.create({ userId: "customer-1", input: input() });
  await assert.rejects(
    service.update({
      userId: "customer-1",
      addressId: address.id,
      input: { stateId: "ogun" },
    }),
    error => error instanceof ValidationError,
  );
});

test("non-geographic updates do not block legacy addresses with old invalid pairs", async () => {
  const { service } = fixture([{
    id: "legacy-address", userId: "customer-1", label: "Legacy",
    formattedAddress: "Old address", latitude: "6.6", longitude: "3.35",
    stateId: "ogun", lgaId: "ikeja", isPreferredPickup: false,
    createdAt: new Date(), updatedAt: new Date(),
  }]);
  const updated = await service.update({
    userId: "customer-1",
    addressId: "legacy-address",
    input: { label: "Legacy updated" },
  });
  assert.equal(updated.label, "Legacy updated");
});
