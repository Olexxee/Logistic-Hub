import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerTransportPartnersService } from "../src/modules/customer-transport-partners/customer-transport-partners.service.js";

test("platform administrator accounts cannot request partner public listings", async () => {
  let membershipQuery;
  const prismaClient = {
    $transaction: async callback => callback({
      transportPartnerMember: {
        findFirst: async args => { membershipQuery = args; return null; },
      },
    }),
  };
  const service = createCustomerTransportPartnersService({ prismaClient });
  const result = await service.requestListing({
    partnerId: "partner-1", userId: "admin-1",
    input: { displayName: "Partner", description: "Description" },
  });
  assert.equal(result.forbidden, true);
  assert.deepEqual(membershipQuery.where.user.role.notIn, ["ADMIN", "PLATFORM_OWNER"]);
});

test("platform administrator accounts cannot withdraw partner listing consent through partner membership", async () => {
  let membershipQuery;
  const prismaClient = {
    $transaction: async callback => callback({
      transportPartnerMember: {
        findFirst: async args => { membershipQuery = args; return null; },
      },
    }),
  };
  const service = createCustomerTransportPartnersService({ prismaClient });
  const result = await service.withdrawListing({ partnerId: "partner-1", userId: "admin-1" });
  assert.equal(result.notFound, true);
  assert.deepEqual(membershipQuery.where.user.role.notIn, ["ADMIN", "PLATFORM_OWNER"]);
});
