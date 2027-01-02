import { createOutboxService } from "../../shared/jobs/outbox.service.js";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function createRecipientAuthorizationEmailService({ prismaClient, encryptionKey }) {
  const outbox = createOutboxService({ prismaClient, encryptionKey });

  return Object.freeze({
    enqueueInTransaction(tx, {
      challengeId, deliveryAttemptId, deliveryVersion, recipientEmail, code, bookingReference, hubName, expiresAt,
    }) {
      if (typeof challengeId !== "string" || !challengeId.trim()) throw new TypeError("A challenge ID is required.");
      if (typeof deliveryAttemptId !== "string" || !deliveryAttemptId.trim()) throw new TypeError("A delivery attempt ID is required.");
      if (!Number.isInteger(deliveryVersion) || deliveryVersion < 1) throw new TypeError("A positive delivery version is required.");
      if (typeof recipientEmail !== "string" || !recipientEmail.trim()) throw new TypeError("A recipient email is required.");
      if (!/^\d{6}$/.test(code ?? "")) throw new TypeError("A six-digit authorization code is required.");
      if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) throw new TypeError("A valid challenge expiry is required.");

      const safeReference = escapeHtml(bookingReference);
      const safeHubName = escapeHtml(hubName);
      const expiry = expiresAt.toISOString();
      const text = [
        `Your Logistic Hub collection code is: ${code}`,
        `Booking: ${bookingReference}`,
        `Collection hub: ${hubName}`,
        `This code expires at ${expiry}.`,
        "Give this code only to the authorized hub operator when collecting your parcel.",
        "If you did not request this code, do not share it and contact Logistic Hub support.",
      ].join("\n");
      const html = `<h1>Your parcel collection code</h1><p>Use this code at the selected Logistic Hub collection point:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Booking: ${safeReference}</p><p>Collection hub: ${safeHubName}</p><p>This code expires at ${expiry}.</p><p>Give this code only to the authorized hub operator when collecting your parcel.</p><p>If you did not request this code, do not share it and contact Logistic Hub support.</p>`;
      return outbox.enqueueEmailInTransaction(tx, {
        to: recipientEmail.trim().toLowerCase(),
        subject: "Your Logistic Hub parcel collection code",
        text,
        html,
        tags: [{ name: "category", value: "recipient_authorization" }],
        recipientAuthorizationChallengeId: challengeId,
        recipientAuthorizationDeliveryAttemptId: deliveryAttemptId,
        recipientAuthorizationDeliveryVersion: deliveryVersion,
        sensitiveAuthorizationCode: true,
      }, `recipient-hub-collection-${deliveryAttemptId}`);
    },
  });
}
