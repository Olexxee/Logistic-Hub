import { Router } from "express";
import { requireAuth,requireRole } from "../auth/auth.middleware.js";
import { prisma } from "../../db/prisma.js";
import { createGeographyAdminController } from "./geography.admin.controller.js";
import { createNigeriaBoundaryMappingReviewController } from "./nigeria-boundary-mapping-review.controller.js";
import { createNigeriaBoundaryAttestationController } from "./nigeria-boundary-attestation.controller.js";
import { createNigeriaProvisionalOperationalScopeController } from "./nigeria-provisional-operational-scope.controller.js";
export function createGeographyAdminRouter({prismaClient=prisma,authMiddleware=requireAuth,roleMiddleware=requireRole}={}) {
 const router=Router(), c=createGeographyAdminController({prismaClient}), mappingReview=createNigeriaBoundaryMappingReviewController({prismaClient}), attestation=createNigeriaBoundaryAttestationController({prismaClient}), provisionalScope=createNigeriaProvisionalOperationalScopeController({prismaClient}), admin=roleMiddleware("ADMIN","PLATFORM_OWNER");
 router.use(authMiddleware,admin);
 router.post("/boundary-identity-mappings/:level/review",mappingReview.review);
 router.post("/boundary-datasets/nigeria/provisional-operational-scopes",provisionalScope.enable);
 router.post("/boundary-datasets/nigeria/provisional-operational-scopes/disable",provisionalScope.disable);
 router.get("/boundary-datasets/nigeria/attestation-overview",attestation.getOverview);
 router.get("/boundary-datasets/nigeria/attestation-report",attestation.getReport);
 router.post("/boundary-datasets/nigeria/attest",attestation.attest);
 router.get("/countries",c.listCountries); router.post("/countries",c.createCountry); router.patch("/countries/:id",c.updateCountry); router.patch("/countries/:id/status",c.setCountryActive);
 router.get("/states",c.listStates); router.post("/states",c.createState); router.patch("/states/:id",c.updateState); router.patch("/states/:id/status",c.setStateActive);
 router.get("/lgas",c.listLgas); router.get("/lgas/:id/reference-boundary",c.getLgaReferenceBoundary); router.post("/lgas",c.createLga); router.patch("/lgas/:id",c.updateLga); router.delete("/lgas/:id",c.deleteLga);
 return router;
}
export const geographyAdminRouter=createGeographyAdminRouter();