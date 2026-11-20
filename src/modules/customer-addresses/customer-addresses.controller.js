export function createCustomerAddressesController({ service }) {
  return {
    list: async (req, res) => res.status(200).json({ success: true, data: await service.list({ userId: req.user.id }) }),
    create: async (req, res) => res.status(201).json({ success: true, data: await service.create({ userId: req.user.id, input: req.validatedBody }) }),
    update: async (req, res) => res.status(200).json({ success: true, data: await service.update({ userId: req.user.id, addressId: req.validatedParams.addressId, input: req.validatedBody }) }),
    remove: async (req, res) => res.status(200).json({ success: true, data: await service.remove({ userId: req.user.id, addressId: req.validatedParams.addressId }) }),
  };
}
