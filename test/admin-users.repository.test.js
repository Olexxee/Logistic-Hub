import test from "node:test";
import assert from "node:assert/strict";
import { createAdminUsersRepository } from "../src/modules/admin-users/admin-users.repository.js";

test("Admin user directory combines filters, bounds pagination, and selects only safe fields", async () => {
  let received;
  const prismaClient = {
    user: {
      findMany: async args => { received = args; return []; },
    },
  };
  const repository = createAdminUsersRepository({ prismaClient });
  await repository.listUsers({
    search: "ada", role: "CUSTOMER", status: "ACTIVE", skip: 25, take: 25,
  });

  assert.deepEqual(received.where, {
    role: "CUSTOMER",
    status: "ACTIVE",
    OR: [
      { fullName: { contains: "ada", mode: "insensitive" } },
      { email: { contains: "ada", mode: "insensitive" } },
      { phone: { contains: "ada" } },
    ],
  });
  assert.deepEqual(received.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.equal(received.skip, 25);
  assert.equal(received.take, 25);
  assert.deepEqual(received.select, {
    id: true,
    fullName: true,
    email: true,
    phone: true,
    role: true,
    status: true,
    emailVerifiedAt: true,
    phoneVerifiedAt: true,
    createdAt: true,
  });
  for (const field of ["passwordHash", "refreshToken", "resetToken", "verificationToken"]) {
    assert.equal(received.select[field], undefined);
  }
});

test("Admin user directory count applies the same search, role, and status filters", async () => {
  let received;
  const prismaClient = {
    user: { count: async args => { received = args; return 7; } },
  };
  const repository = createAdminUsersRepository({ prismaClient });
  const count = await repository.countUsers({
    search: "ada", role: "CUSTOMER", status: "ACTIVE",
  });

  assert.equal(count, 7);
  assert.deepEqual(received.where, {
    role: "CUSTOMER",
    status: "ACTIVE",
    OR: [
      { fullName: { contains: "ada", mode: "insensitive" } },
      { email: { contains: "ada", mode: "insensitive" } },
      { phone: { contains: "ada" } },
    ],
  });
});
