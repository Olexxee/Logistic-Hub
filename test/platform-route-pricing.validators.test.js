import test from "node:test";
import assert from "node:assert/strict";
import { availabilitySchema, availabilityListSchema, listSchema, rateSchema, updateRateSchema } from "../src/modules/platform-route-pricing/platform-route-pricing.validators.js";

test("platform route rate requires independent customer and driver amounts in minor units",()=>{
 const base={originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b",parcelCategory:"other",minWeightGrams:1,maxWeightGrams:1000,customerTransportChargeMinor:"250000",driverPayoutMinor:"160000",platformChargeMinor:"30000",reason:"Approved commercial tariff"};
 assert.equal(rateSchema.safeParse(base).success,true);
 assert.equal(rateSchema.safeParse({...base,driverPayoutMinor:undefined}).success,false);
 assert.equal(rateSchema.safeParse({...base,customerTransportChargeMinor:"2500.50"}).success,false);
 assert.equal(rateSchema.safeParse({...base,destinationServiceZoneId:"zone-a"}).success,false);
});

test("route availability requires explicit directed route and valid effective window",()=>{
 const base={originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b",isEnabled:true,reason:"Operations approved this corridor"};
 assert.equal(availabilitySchema.safeParse(base).success,true);
 assert.equal(availabilitySchema.safeParse({...base,destinationServiceZoneId:"zone-a"}).success,false);
 assert.equal(availabilitySchema.safeParse({...base,startsAt:"2026-11-12T00:00:00Z",endsAt:"2026-11-11T00:00:00Z"}).success,false);
});

test("platform route tariffs reject unsupported package categories", () => {
 const base={originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b",parcelCategory:"other",minWeightGrams:1,maxWeightGrams:1000,customerTransportChargeMinor:"250000",driverPayoutMinor:"160000",platformChargeMinor:"30000",reason:"Approved commercial tariff"};
 for (const parcelCategory of ["food", "fragile", "STANDARD", "Documents"]) {
  assert.equal(rateSchema.safeParse({...base, parcelCategory}).success, false, parcelCategory);
 }
 assert.equal(rateSchema.safeParse({...base, parcelCategory: " documents "}).data.parcelCategory, "documents");
});

test("draft tariff updates can explicitly clear optional limits and effective end date", () => {
 const base={originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b",parcelCategory:"other",minWeightGrams:1,maxWeightGrams:1000,customerTransportChargeMinor:"250000",driverPayoutMinor:"160000",platformChargeMinor:"30000",reason:"Updated commercial tariff"};
 assert.equal(updateRateSchema.safeParse({...base,maxLengthMm:null,maxWidthMm:null,maxHeightMm:null,estimatedTransitMinutes:null,effectiveUntil:null}).success,true);
 assert.equal(rateSchema.safeParse({...base,maxLengthMm:null}).success,true);
});


test("canonical corridor rate and availability accept a single corridor locator", () => {
 const rate={geographicCorridorId:"corridor-1",parcelCategory:"other",minWeightGrams:1,maxWeightGrams:1000,customerTransportChargeMinor:"250000",driverPayoutMinor:"160000",platformChargeMinor:"30000",reason:"Approved canonical tariff"};
 const availability={geographicCorridorId:"corridor-1",isEnabled:true,reason:"Enable canonical corridor pricing"};
 assert.equal(rateSchema.safeParse(rate).success,true);
 assert.equal(availabilitySchema.safeParse(availability).success,true);
 assert.equal(rateSchema.safeParse({...rate,originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b"}).success,false);
 assert.equal(availabilitySchema.safeParse({...availability,originServiceZoneId:"zone-a",destinationServiceZoneId:"zone-b"}).success,false);
});

test("canonical corridor filters cannot be combined with legacy zone filters", () => {
 assert.equal(listSchema.safeParse({geographicCorridorId:"corridor-1",status:"ACTIVE"}).success,true);
 assert.equal(listSchema.safeParse({geographicCorridorId:"corridor-1",originServiceZoneId:"zone-a"}).success,false);
 assert.equal(availabilityListSchema.safeParse({geographicCorridorId:"corridor-1"}).success,true);
 assert.equal(availabilityListSchema.safeParse({geographicCorridorId:"corridor-1",destinationServiceZoneId:"zone-b"}).success,false);
});
