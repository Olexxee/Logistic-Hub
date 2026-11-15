import { createPublicGeographyRepository } from "./geography.public.repository.js";

export function createPublicGeographyService({ prismaClient }) {
  const repository = createPublicGeographyRepository({ prismaClient });

  return {
    listStates: ({ countryCode = "NG" }) => repository.listStates({ countryCode }),
    listLgas: ({ countryCode = "NG", stateId }) => repository.listLgas({ countryCode, stateId }),
  };
}
