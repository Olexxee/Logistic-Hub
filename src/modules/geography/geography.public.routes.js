import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { createPublicGeographyController } from "./geography.public.controller.js";

export function createPublicGeographyRouter({ prismaClient = prisma } = {}) {
  const router = Router();
  const controller = createPublicGeographyController({ prismaClient });

  router.get("/states", controller.listStates);
  router.get("/lgas", controller.listLgas);

  return router;
}

export const publicGeographyRouter = createPublicGeographyRouter();
