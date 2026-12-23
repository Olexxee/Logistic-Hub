export function createCustomerAddressesRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    list(userId) {
      return prismaClient.savedCustomerAddress.findMany({
        where: { userId },
        orderBy: [{ isPreferredPickup: "desc" }, { createdAt: "asc" }, { id: "asc" }],
      });
    },
    findActiveLgaInState(tx, { stateId, lgaId }) {
      return tx.lGA.findFirst({
        where: {
          id: lgaId,
          stateId,
          state: {
            isActive: true,
            country: { isActive: true, code: "NG" },
          },
        },
        select: { id: true, stateId: true },
      });
    },
    create(tx, userId, data) {
      return tx.savedCustomerAddress.create({ data: { ...data, userId } });
    },
    findOwned(tx, userId, addressId) {
      return tx.savedCustomerAddress.findFirst({ where: { id: addressId, userId } });
    },
    clearPreferred(tx, userId, exceptId) {
      return tx.savedCustomerAddress.updateMany({
        where: { userId, isPreferredPickup: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
        data: { isPreferredPickup: false },
      });
    },
    update(tx, userId, addressId, data) {
      return tx.savedCustomerAddress.updateMany({
        where: { id: addressId, userId },
        data,
      });
    },
    delete(tx, userId, addressId) {
      return tx.savedCustomerAddress.deleteMany({ where: { id: addressId, userId } });
    },
    findNextPreferred(tx, userId) {
      return tx.savedCustomerAddress.findFirst({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
    },
    setPreferred(tx, userId, addressId) {
      return tx.savedCustomerAddress.updateMany({
        where: { id: addressId, userId },
        data: { isPreferredPickup: true },
      });
    },
  };
}
