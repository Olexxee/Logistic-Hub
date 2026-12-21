import { resolveDeliveryRoute } from "../delivery-legs/delivery-route-planner.js";
import { routeSnapshotFor } from "../parcels/customer-shipment-quotes.service.js";
import { rateFitsPackage } from "../platform-route-pricing/platform-route-tariff-assessment.service.js";
import { buildPartnerRateEligibilityWhere, isPositiveMinorAmount } from "./partner-pricing.quote.helpers.js";
import { createPartnerQuoteRepository } from "./partner-pricing.quote.repository.js";
import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";

export function createPartnerQuoteService({
  prismaClient,
  repository = createPartnerQuoteRepository({ prismaClient }),
  clock = () => new Date(),
  resolveRoute = resolveDeliveryRoute,
  buildRouteSnapshot = routeSnapshotFor,
  fitsPackage = rateFitsPackage,
}) {
  return {
    async issueQuote({ bookingId, input }) {
      return repository.transaction(async tx => {
        const booking = await repository.findBookingForQuote(bookingId, tx);
        if (!booking) return { notFound: true };
        if (booking.status !== "DRAFT") {
          return { conflict: "A partner quote can only be issued while the booking is still a draft." };
        }
        const packages = (booking.parcelPackages ?? []).map(pkg => ({
          id: pkg.id,
          externalPackageRef: pkg.externalPackageRef,
          packageCategory: pkg.packageCategory,
          weightGrams: pkg.weightGrams,
          lengthMm: pkg.lengthMm,
          widthMm: pkg.widthMm,
          heightMm: pkg.heightMm,
        }));

        // Serialize quote version allocation against concurrent quote creation and
        // fulfilment-path transitions for this booking.
        const now = clock();
        const bookingLock = await repository.lockDraftBooking(booking.id, now, tx);
        if (bookingLock.count !== 1) {
          return { conflict: "The booking changed while the partner quote was being issued." };
        }

        let rate = null;
        let manualAgreement = null;
        let geographicResolution = null;
        if (input.partnerRateId) {
          if (input.partnerAgreementId) return { invalidRate: true };
          const endpointIds = [booking.pickupStateId, booking.pickupLgaId, booking.destinationStateId, booking.destinationLgaId];
          const endpointCount = endpointIds.filter(value => typeof value === "string" && value.trim()).length;
          if (endpointCount > 0 && endpointCount !== 4) return { invalidRate: true };
          if (endpointCount === 4) {
            geographicResolution = await resolveGeographicCorridor({
              tx, serviceType: "PARCEL_DELIVERY",
              originStateId: booking.pickupStateId, originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId, destinationLgaId: booking.destinationLgaId,
              now,
            });
            if (geographicResolution.status !== "RESOLVED"
              || !geographicResolution.endpointServiceAvailability.originServiceZoneIds.includes(booking.pickupServiceZoneId)
              || !geographicResolution.endpointServiceAvailability.destinationServiceZoneIds.includes(booking.destinationServiceZoneId)) {
              return { invalidRate: true };
            }
          }
          rate = await repository.findEligiblePartnerRate({
            partnerRateId: input.partnerRateId,
            where: buildPartnerRateEligibilityWhere(booking, now, geographicResolution?.corridor?.id ?? null),
          }, tx);
          if (!rate || packages.length !== 1 || !fitsPackage(rate, packages[0])) {
            return { invalidRate: true };
          }
        } else {
          manualAgreement = await repository.findPartnerAgreement(input.partnerAgreementId, tx);
          if (!manualAgreement ||
            manualAgreement.status !== "ACTIVE" ||
            manualAgreement.partner.status !== "ACTIVE" ||
            manualAgreement.partner.verificationStatus !== "VERIFIED" ||
            manualAgreement.currency !== booking.currency ||
            manualAgreement.effectiveFrom > now ||
            (manualAgreement.effectiveUntil && manualAgreement.effectiveUntil <= now)) {
            return { invalidManualAgreement: true };
          }
        }

        const transport = BigInt(rate ? rate.transportChargeMinor.toString() : input.transportChargeMinor);
        const collection = BigInt(input.collectionChargeMinor);
        const handling = BigInt(input.hubHandlingChargeMinor);
        const destination = BigInt(input.destinationDeliveryChargeMinor);
        const platform = BigInt(input.platformChargeMinor);
        const other = BigInt(input.otherChargesMinor);
        if (!isPositiveMinorAmount(transport)) return { invalidTransport: true };
        const total = transport + collection + handling + destination + platform + other;

        const previous = await repository.findLatestQuoteVersion(booking.id, tx);
        await repository.supersedeOfferedQuotes(booking.id, tx);
        const route = await resolveRoute({ tx, booking: { ...booking, packages } });
        const routeSnapshot = buildRouteSnapshot(booking, route);
        const partnerAgreementId = rate?.rateCard.agreementId ?? manualAgreement.id;
        const partnerId = rate?.rateCard.agreement.partnerId ?? manualAgreement.partnerId;
        const quoteSource = rate ? "ADMIN_PARTNER_RATE_QUOTE" : "ADMIN_MANUAL_PARTNER_QUOTE";
        const partnerRateSnapshot = rate ? {
          rateId: rate.id,
          rateCardId: rate.rateCardId,
          rateCardVersion: rate.rateCard.version,
          partnerAgreementId: rate.rateCard.agreementId,
          partnerId: rate.rateCard.agreement.partnerId,
          parcelCategory: rate.parcelCategory,
          minWeightGrams: rate.minWeightGrams,
          maxWeightGrams: rate.maxWeightGrams,
          transportChargeMinor: rate.transportChargeMinor.toString(),
          estimatedTransitMinutes: rate.estimatedTransitMinutes,
          ...(geographicResolution ? { geographicResolution } : {}),
        } : null;

        const quote = await repository.createShipmentQuote({
          parcelBookingId: booking.id,
          version: (previous?.version ?? 0) + 1,
          status: "OFFERED",
          partnerAgreementId,
          partnerRateId: rate?.id ?? null,
          currency: rate?.rateCard.currency ?? manualAgreement.currency,
          transportChargeMinor: transport,
          collectionChargeMinor: collection,
          hubHandlingChargeMinor: handling,
          destinationDeliveryChargeMinor: destination,
          platformChargeMinor: platform,
          otherChargesMinor: other,
          totalCustomerChargeMinor: total,
          chargeBreakdown: {
            transportChargeMinor: transport.toString(),
            collectionChargeMinor: collection.toString(),
            hubHandlingChargeMinor: handling.toString(),
            destinationDeliveryChargeMinor: destination.toString(),
            platformChargeMinor: platform.toString(),
            otherChargesMinor: other.toString(),
            manualQuoteReason: rate ? null : input.reason,
            partnerRateSnapshot,
          },
          inputSnapshot: {
            source: quoteSource,
            routeSnapshot,
            pickupServiceZoneId: booking.pickupServiceZoneId,
            destinationServiceZoneId: booking.destinationServiceZoneId,
            parcelCategory: booking.parcelCategory,
            parcelSize: booking.parcelSize,
            partnerRateId: rate?.id ?? null,
            partnerRateCardVersion: rate?.rateCard.version ?? null,
            partnerAgreementId,
            partnerId,
            manualQuoteReason: rate ? null : input.reason,
            partnerRateSnapshot,
          },
          expiresAt: new Date(now.getTime() + input.expiresInMinutes * 60_000),
        }, tx);
        return { quote };
      });
    },
  };
}
