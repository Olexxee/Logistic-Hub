import { createHubAdditionalOperationChargesRepository } from "./hub-additional-operation-charges.repository.js";

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const conflict = (code, message) => fail(409, code, message);

function dimensionFits(tariff, item) {
  return [
    ["lengthMmSnapshot", tariff.maxLengthMm],
    ["widthMmSnapshot", tariff.maxWidthMm],
    ["heightMmSnapshot", tariff.maxHeightMm],
  ].every(([field, limit]) => limit == null
    || (Number.isInteger(item[field]) && item[field] > 0 && item[field] <= limit));
}

function tariffSnapshot(tariff) {
  return {
    id: tariff.id,
    version: tariff.version,
    scope: tariff.scope,
    serviceType: tariff.serviceType,
    operationType: tariff.operationType,
    hubPointId: tariff.hubPointId,
    parcelCategory: tariff.parcelCategory,
    minWeightGrams: tariff.minWeightGrams,
    maxWeightGrams: tariff.maxWeightGrams,
    maxLengthMm: tariff.maxLengthMm,
    maxWidthMm: tariff.maxWidthMm,
    maxHeightMm: tariff.maxHeightMm,
    currency: tariff.currency,
    customerChargeMinor: tariff.customerChargeMinor.toString(),
    platformChargeMinor: tariff.platformChargeMinor.toString(),
    effectiveFrom: tariff.effectiveFrom.toISOString(),
    effectiveUntil: tariff.effectiveUntil?.toISOString() ?? null,
  };
}

async function serializable(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code === "P2034" && attempt < 2) continue;
      throw error;
    }
  }
}

export function createHubAdditionalOperationChargesService({ prismaClient, clock = () => new Date() }) {
  const repo = createHubAdditionalOperationChargesRepository({ prismaClient });

  return {
    async assess({ operationId, actorUserId }) {
      try {
        return await serializable(prismaClient, async tx => {
          const operation = await repo.findOperation(operationId, tx);
          if (!operation) throw fail(404, "ADDITIONAL_OPERATION_NOT_FOUND", "Additional operation not found.");
          if (operation.chargeAssessment) return { assessment: operation.chargeAssessment, replay: true };

          if (operation.status !== "COMPLETED"
            || !operation.authorizedByUserId || !operation.authorizedAt
            || !operation.customerAuthorizedByUserId || !operation.customerAuthorizedAt
            || !operation.completedByUserId || !operation.completedAt
            || operation.authorizedAt > operation.completedAt
            || operation.customerAuthorizedAt > operation.completedAt) {
            throw conflict("ADDITIONAL_OPERATION_NOT_BILLABLE", "Only a completed operation with recorded manager approval and sender consent can be assessed.");
          }
          if (operation.hubPoint?.status !== "ACTIVE") {
            throw conflict("HANDLING_HUB_NOT_ACTIVE", "The handling hub must remain active when the additional charge is assessed.");
          }
          if (!operation.parcelBooking?.id || !/^[A-Z]{3}$/.test(operation.parcelBooking.currency ?? "")) {
            throw conflict("BOOKING_CURRENCY_INVALID", "The booking must have a valid three-letter currency code.");
          }
          if (!Array.isArray(operation.packages) || operation.packages.length === 0) {
            throw conflict("PACKAGE_ATTRIBUTION_MISSING", "The completed operation has no immutable package attribution.");
          }

          const assessedAt = clock();
          const serviceAt = operation.completedAt;
          const acceptedQuotes = (operation.parcelBooking.quotes ?? []).filter(quote => quote.acceptedAt && quote.acceptedAt < serviceAt);
          if (acceptedQuotes.length !== 1 || acceptedQuotes[0].currency !== operation.parcelBooking.currency) {
            throw conflict(acceptedQuotes.length > 1 ? "ACCEPTED_SHIPMENT_QUOTE_AMBIGUOUS" : "ACCEPTED_SHIPMENT_QUOTE_REQUIRED",
              "Exactly one accepted shipment quote in the booking currency must predate the additional operation completion.");
          }
          if (!(assessedAt instanceof Date) || Number.isNaN(assessedAt.getTime()) || assessedAt < serviceAt) {
            throw conflict("ASSESSMENT_TIME_INVALID", "The assessment timestamp must be valid and cannot predate service completion.");
          }
          const acceptedShipmentQuote = acceptedQuotes[0];
          const acceptedShipmentQuoteSnapshot = {
            id: acceptedShipmentQuote.id,
            version: acceptedShipmentQuote.version,
            currency: acceptedShipmentQuote.currency,
            totalCustomerChargeMinor: acceptedShipmentQuote.totalCustomerChargeMinor.toString(),
            acceptedAt: acceptedShipmentQuote.acceptedAt.toISOString(),
          };
          const availability = await repo.findAvailability({
            hubPointId: operation.hubPointId,
            operationType: operation.operationType,
          }, serviceAt, tx);
          if (availability.length !== 1) {
            throw conflict(availability.length > 1 ? "HANDLING_AVAILABILITY_AMBIGUOUS" : "HANDLING_NOT_AVAILABLE",
              availability.length > 1
                ? "More than one effective availability record matches this exact hub and operation."
                : "No enabled availability record covers this exact hub and operation at completion time.");
          }

          const categories = [...new Set(operation.packages.map(item => item.packageCategorySnapshot.trim()))];
          const tariffs = await repo.findTariffs({
            hubPointId: operation.hubPointId,
            operationType: operation.operationType,
            parcelCategories: categories,
            currency: operation.parcelBooking.currency,
          }, serviceAt, tx);

          let customerChargeMinor = 0n;
          let platformChargeMinor = 0n;
          const items = [];
          for (const item of operation.packages) {
            const weight = item.weightGramsSnapshot;
            if (!Number.isInteger(weight) || weight <= 0) {
              throw conflict("PACKAGE_MEASUREMENT_INVALID", "Every attributed package must have a positive immutable measured weight.");
            }
            const matches = tariffs.filter(tariff =>
              tariff.parcelCategory === item.packageCategorySnapshot.trim()
              && Number.isInteger(tariff.minWeightGrams)
              && weight >= tariff.minWeightGrams
              && (tariff.maxWeightGrams == null || weight <= tariff.maxWeightGrams)
              && dimensionFits(tariff, item));
            if (matches.length !== 1) {
              throw conflict(matches.length > 1 ? "HANDLING_TARIFF_AMBIGUOUS" : "HANDLING_TARIFF_MISSING",
                matches.length > 1
                  ? `More than one handling tariff matches package ${item.packageId}.`
                  : `No effective handling tariff covers package ${item.packageId}. No fallback price is permitted.`);
            }
            const tariff = matches[0];
            const customer = BigInt(tariff.customerChargeMinor);
            const platform = BigInt(tariff.platformChargeMinor);
            if (customer <= 0n || platform < 0n) {
              throw conflict("HANDLING_TARIFF_INVALID", "The matching handling tariff contains an invalid monetary amount.");
            }
            customerChargeMinor += customer;
            platformChargeMinor += platform;
            items.push({
              packageId: item.packageId,
              tariffId: tariff.id,
              customerChargeMinor: customer,
              platformChargeMinor: platform,
              totalCustomerChargeMinor: customer + platform,
              packageCategorySnapshot: item.packageCategorySnapshot,
              weightGramsSnapshot: weight,
              lengthMmSnapshot: item.lengthMmSnapshot,
              widthMmSnapshot: item.widthMmSnapshot,
              heightMmSnapshot: item.heightMmSnapshot,
              tariffSnapshot: tariffSnapshot(tariff),
            });
          }

          const assessment = await repo.createAssessment({
            operationId,
            parcelBookingId: operation.parcelBookingId,
            hubPointId: operation.hubPointId,
            operationType: operation.operationType,
            serviceCompletedAt: serviceAt,
            acceptedShipmentQuoteSnapshot,
            currency: operation.parcelBooking.currency,
            customerChargeMinor,
            platformChargeMinor,
            totalCustomerChargeMinor: customerChargeMinor + platformChargeMinor,
            assessedAt,
            items,
          }, tx);

          await repo.createAudit({
            actorUserId,
            entityType: "HUB_ADDITIONAL_OPERATION_CHARGE_ASSESSMENT",
            entityId: assessment.id,
            action: "HUB_ADDITIONAL_OPERATION_CHARGE_ASSESSED",
            reason: "Completed, authorized, package-attributed hub handling assessed against the effective exact-hub tariff.",
            before: null,
            after: {
              operationId,
              parcelBookingId: operation.parcelBookingId,
              hubPointId: operation.hubPointId,
              operationType: operation.operationType,
              acceptedShipmentQuoteSnapshot,
              currency: operation.parcelBooking.currency,
              customerChargeMinor: customerChargeMinor.toString(),
              platformChargeMinor: platformChargeMinor.toString(),
              totalCustomerChargeMinor: (customerChargeMinor + platformChargeMinor).toString(),
              packageCount: items.length,
              serviceAt: serviceAt.toISOString(),
              assessedAt: assessedAt.toISOString(),
            },
          }, tx);

          return { assessment, replay: false };
        });
      } catch (error) {
        if (error?.code !== "P2002") throw error;
        const persisted = await repo.findOperation(operationId);
        if (persisted?.chargeAssessment) return { assessment: persisted.chargeAssessment, replay: true };
        throw error;
      }
    },
  };
}
