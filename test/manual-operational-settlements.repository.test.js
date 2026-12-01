import test from "node:test";
import assert from "node:assert/strict";
import { createManualOperationalSettlementsRepository } from "../src/modules/partner-pricing/manual-operational-settlements.repository.js";

test("manual settlement repository locks the funds account row with SELECT FOR UPDATE", async () => {
  let statement;
  let parameters;
  const tx = {
    $queryRaw: async (strings, ...values) => {
      statement = strings.join("?");
      parameters = values;
      return [{ id: "funds-1" }];
    },
  };
  const repository = createManualOperationalSettlementsRepository({ prismaClient: {} });
  const result = await repository.lockLedgerAccount("funds-1", tx);
  assert.deepEqual(result, [{ id: "funds-1" }]);
  assert.match(statement, /SELECT "id" FROM "ledger_accounts" WHERE "id" = \? FOR UPDATE/);
  assert.deepEqual(parameters, ["funds-1"]);
});

test("manual settlement repository calculates the account balance from ledger sides", async () => {
  let query;
  const tx = {
    ledgerEntry: {
      groupBy: async input => {
        query = input;
        return [{ side: "CREDIT", _sum: { amountMinor: 100n } }];
      },
    },
  };
  const repository = createManualOperationalSettlementsRepository({ prismaClient: {} });
  const result = await repository.getLedgerBalance("funds-1", tx);
  assert.deepEqual(result, [{ side: "CREDIT", _sum: { amountMinor: 100n } }]);
  assert.deepEqual(query, {
    by: ["side"],
    where: { accountId: "funds-1" },
    _sum: { amountMinor: true },
  });
});
