import { ConflictError, NotFoundError, ValidationError } from "../../shared/http/app-error.js";
import { createCustomerAddressesRepository } from "./customer-addresses.repository.js";

const MAX_CUSTOMER_SAVED_ADDRESSES = 20;

function view(address) {
  return {
    id: address.id,
    label: address.label,
    formattedAddress: address.formattedAddress,
    latitude: Number(address.latitude),
    longitude: Number(address.longitude),
    stateId: address.stateId,
    lgaId: address.lgaId,
    apartmentOrUnit: address.apartmentOrUnit,
    floor: address.floor,
    deliveryInstructions: address.deliveryInstructions,
    isPreferredPickup: address.isPreferredPickup,
    createdAt: address.createdAt,
    updatedAt: address.updatedAt,
  };
}

function assertRegionPair(stateId, lgaId) {
  if (Boolean(stateId) !== Boolean(lgaId)) {
    throw new ValidationError("Provide both the State and LGA references, or omit both.", [{ field: "stateId", message: "State and LGA must be supplied together." }]);
  }
}

async function assertCanonicalRegionPair(repo, tx, stateId, lgaId) {
  assertRegionPair(stateId, lgaId);
  if (!stateId && !lgaId) return;
  const lga = await repo.findActiveLgaInState(tx, { stateId, lgaId });
  if (!lga) {
    throw new ValidationError(
      "The selected LGA does not belong to the selected active Nigerian State.",
      [{ field: "lgaId", message: "Select an active LGA belonging to the selected State." }],
    );
  }
}

function dbData(input) {
  const data = { ...input };
  if (data.latitude !== undefined) data.latitude = String(data.latitude);
  if (data.longitude !== undefined) data.longitude = String(data.longitude);
  return data;
}

export function createCustomerAddressesService({ prismaClient, repository }) {
  const repo = repository ?? createCustomerAddressesRepository({ prismaClient });
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async list({ userId }) {
      return (await repo.list(userId)).map(view);
    },

    async create({ userId, input }) {
      const result = await prismaClient.$transaction(async tx => {
        await assertCanonicalRegionPair(repo, tx, input.stateId, input.lgaId);
        const existingCount = await tx.savedCustomerAddress.count({ where: { userId } });
        if (existingCount >= MAX_CUSTOMER_SAVED_ADDRESSES) {
          throw new ConflictError(`A customer can save at most ${MAX_CUSTOMER_SAVED_ADDRESSES} addresses.`, "CUSTOMER_ADDRESS_LIMIT_REACHED");
        }
        const makePreferred = input.isPreferredPickup === true || existingCount === 0;
        if (makePreferred) await repo.clearPreferred(tx, userId);
        const created = await repo.create(tx, userId, {
          ...dbData(input),
          isPreferredPickup: makePreferred,
        });
        return created;
      }, { isolationLevel: "Serializable" });
      return view(result);
    },

    async update({ userId, addressId, input }) {
      const result = await prismaClient.$transaction(async tx => {
        const existing = await repo.findOwned(tx, userId, addressId);
        if (!existing) throw new NotFoundError("Saved address was not found.", "CUSTOMER_ADDRESS_NOT_FOUND");
        const data = dbData(input);
        const changesAdministrativeIdentity =
          Object.hasOwn(data, "stateId") || Object.hasOwn(data, "lgaId");
        if (changesAdministrativeIdentity) {
          await assertCanonicalRegionPair(
            repo,
            tx,
            data.stateId === undefined ? existing.stateId : data.stateId,
            data.lgaId === undefined ? existing.lgaId : data.lgaId,
          );
        }
        if (data.isPreferredPickup === true) await repo.clearPreferred(tx, userId, addressId);
        const updated = await repo.update(tx, userId, addressId, data);
        if (updated.count !== 1) throw new NotFoundError("Saved address was not found.", "CUSTOMER_ADDRESS_NOT_FOUND");
        return tx.savedCustomerAddress.findFirst({ where: { id: addressId, userId } });
      }, { isolationLevel: "Serializable" });
      return view(result);
    },

    async remove({ userId, addressId }) {
      return prismaClient.$transaction(async tx => {
        const existing = await repo.findOwned(tx, userId, addressId);
        if (!existing) throw new NotFoundError("Saved address was not found.", "CUSTOMER_ADDRESS_NOT_FOUND");
        await repo.delete(tx, userId, addressId);
        if (existing.isPreferredPickup) {
          const next = await repo.findNextPreferred(tx, userId);
          if (next) {
            await repo.clearPreferred(tx, userId);
            await repo.setPreferred(tx, userId, next.id);
          }
        }
        return { id: addressId, deleted: true };
      }, { isolationLevel: "Serializable" });
    },
  };
}
