export function createCustomerOverviewController({ service }) {
  return {
    get: async (req, res) => {
      const data = await service.getOverview({ userId: req.user.id });
      return res.status(200).json({ success: true, data });
    },
  };
}
