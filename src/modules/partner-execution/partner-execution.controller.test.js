import test from "node:test";
import assert from "node:assert/strict";
import { createPartnerExecutionController } from "./partner-execution.controller.js";

function response() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

test("partner member creation maps actor-target self-management blocker to HTTP 409", async () => {
  const controller = createPartnerExecutionController({
    addMember: async () => ({ blocker: "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED" }),
  });
  const res = response();
  await controller.addMember({
    body: { userId: "admin-1", role: "OWNER", reason: "Self assignment" },
    params: { partnerId: "partner-1" },
    user: { id: "admin-1" },
  }, res, error => { throw error; });

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED");
});

test("partner member update maps actor-target self-management blocker to HTTP 409", async () => {
  const controller = createPartnerExecutionController({
    setMemberStatus: async () => ({ blocker: "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED" }),
  });
  const res = response();
  await controller.setMemberStatus({
    body: { isActive: false, reason: "Self deactivation" },
    params: { partnerId: "partner-1", memberId: "member-1" },
    user: { id: "admin-1" },
  }, res, error => { throw error; });

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED");
});


test("partner member creation maps platform administrator eligibility blocker to HTTP 409", async () => {
  const controller = createPartnerExecutionController({
    addMember: async () => ({ blocker: "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED" }),
  });
  const res = response();
  await controller.addMember({
    body: { userId: "admin-target", role: "OWNER", reason: "Prohibited membership" },
    params: { partnerId: "partner-1" },
    user: { id: "different-admin" },
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED");
});

test("partner member update maps platform administrator eligibility blocker to HTTP 409", async () => {
  const controller = createPartnerExecutionController({
    setMemberStatus: async () => ({ blocker: "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED" }),
  });
  const res = response();
  await controller.setMemberStatus({
    body: { isActive: true, reason: "Prohibited membership" },
    params: { partnerId: "partner-1", memberId: "member-1" },
    user: { id: "different-admin" },
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.code, "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED");
});
