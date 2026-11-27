import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHubPointsRouter } from "../src/modules/hub-points/hub-points.routes.js";

async function withHubPointsServer(run) {
  const app = express();
  app.use("/api/v1/hub-points", createHubPointsRouter({
    prismaClient: {
      hubPoint: {
        findMany: async () => [],
      },
    },
    authMiddleware: (_req, _res, next) => next(),
    roleMiddleware: () => (_req, _res, next) => next(),
  }));
  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}/api/v1/hub-points`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

test("hub discovery validates query parameters without mutating Express 5 req.query", async () => {
  await withHubPointsServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/discover?countryCode=NG&limit=10`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: { items: [], nextCursor: null, searchMode: "DIRECTORY" },
    });
  });
});

test("hub discovery returns a validation response for incomplete nearby coordinates", async () => {
  await withHubPointsServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/discover?latitude=6.5`);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.error.code, "VALIDATION_ERROR");
    assert.ok(body.error.details.some(detail => detail.path === "longitude"));
  });
});
