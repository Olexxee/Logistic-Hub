import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createMapsRouter } from "../src/modules/maps/maps.routes.js";
import { GoogleMapsProvider } from "../src/modules/maps/google-maps.provider.js";
import { errorHandler } from "../src/shared/http/error-handler.js";

async function requestGeocode(provider) {
  const app = express();
  app.use(express.json());
  app.use("/maps", createMapsRouter({
    provider,
    rateLimitMiddleware: (_req, _res, next) => next(),
  }));
  app.use(errorHandler);

  const server = app.listen(0);
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/maps/geocode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "Ikeja, Lagos" }),
    });
    return { status: response.status, payload: await response.json() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test("maps provider failures return a sanitized 502 response", async () => {
  const response = await requestGeocode({
    geocode: async () => { throw new Error("upstream failure containing a secret key"); },
  });

  assert.equal(response.status, 502);
  assert.deepEqual(response.payload, {
    success: false,
    error: {
      code: "MAPS_PROVIDER_ERROR",
      message: "Maps provider request failed. Please retry.",
    },
  });
});

test("invalid provider response data is not misreported as client validation failure", async () => {
  const provider = new GoogleMapsProvider({
    apiKey: "test-key",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        status: "OK",
        results: [{
          formatted_address: "Ikeja, Lagos, Nigeria",
          place_id: "test-place",
          address_components: [{
            long_name: "Nigeria",
            short_name: "NG",
            types: ["country"],
          }],
          geometry: {
            location: { lat: 999, lng: 3.3515 },
          },
        }],
      }),
    }),
  });
  const response = await requestGeocode(provider);

  assert.equal(response.status, 502);
  assert.equal(response.payload.error.code, "MAPS_PROVIDER_ERROR");
  assert.notEqual(response.payload.error.code, "VALIDATION_ERROR");
});
