openapi: 3.1.0
info:
  title: Logistic Hub API
  version: 1.0.0
  description: |
    Versioned backend contract for Logistic Hub. Planned endpoints are specifications,
    not proof of implementation. Monetary amounts are decimal strings representing
    integer minor units (kobo for NGN).
servers:
  - url: /api/v1
    description: Configure the host for each environment.
tags:
  - name: Health
  - name: Geography
  - name: Maps
  - name: Authentication
  - name: Parcel bookings
  - name: Driver offers
  - name: Delivery legs
  - name: Partner execution
  - name: Platform execution costs
  - name: Partner settlement
  - name: Payments
  - name: Drivers
  - name: Admin
  - name: Hub points
  - name: Notifications
  - name: Webhooks
  - name: Platform route pricing
  - name: Hub additional operations
paths:
  /health:
    get:
      tags: [Health]
      operationId: getHealth
      summary: Check process health
      security: []
      x-implementation-status: implemented
      responses:
        '200':
          description: Process health only; database readiness is reported separately.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/HealthResponse'
  /health/ready:
    get:
      tags: [Health]
      operationId: getReadiness
      summary: Check database readiness
      security: []
      x-implementation-status: implemented
      responses:
        '200':
          description: PostgreSQL readiness confirmed.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [service, status, dependencies, timestamp]
                    properties:
                      service: { const: logistic-hub-api }
                      status: { const: ready }
                      dependencies:
                        type: object
                        required: [database]
                        properties:
                          database:
                            type: object
                            required: [status, latencyMs]
                            properties:
                              status: { type: string, const: ok }
                              latencyMs: { type: integer, minimum: 0 }
                      timestamp: { type: string, format: date-time }
        '503':
          description: PostgreSQL is unavailable.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ReadinessErrorResponse'
  /geography/states:
    get:
      tags: [Geography]
      operationId: listPublicStates
      summary: List active states for a country
      description: Public read-only administrative reference data. This endpoint does not indicate service-zone coverage or parcel availability.
      x-implementation-status: implemented
      security: []
      parameters:
        - in: query
          name: countryCode
          required: false
          description: ISO 3166-1 alpha-2 country code. Defaults to NG.
          schema:
            type: string
            pattern: '^[A-Z]{2}$'
            default: NG
      responses:
        '200':
          description: Active states under an active country, sorted by name.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          additionalProperties: false
                          required: [id, code, name]
                          properties:
                            id: { type: string }
                            code: { type: string }
                            name: { type: string }
        '400':
          $ref: '#/components/responses/ValidationError'
  /geography/lgas:
    get:
      tags: [Geography]
      operationId: listPublicLgas
      summary: List LGAs or FCT Area Councils for a selected state
      description: Public read-only reference data scoped to one active state in an active country. An LGA's presence does not imply serviceability.
      x-implementation-status: implemented
      security: []
      parameters:
        - in: query
          name: stateId
          required: true
          schema:
            type: string
            minLength: 1
            maxLength: 128
        - in: query
          name: countryCode
          required: false
          description: ISO 3166-1 alpha-2 country code. Defaults to NG.
          schema:
            type: string
            pattern: '^[A-Z]{2}$'
            default: NG
      responses:
        '200':
          description: LGAs belonging only to the selected active state, sorted by name.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          additionalProperties: false
                          required: [id, stateId, code, name]
                          properties:
                            id: { type: string }
                            stateId: { type: string }
                            code: { type: [string, 'null'] }
                            name: { type: string }
        '400':
          $ref: '#/components/responses/ValidationError'
  /service-zones:
    get:
      tags: [Geography]
      operationId: listActiveServiceZones
      summary: List active service zones and service availability
      x-implementation-status: implemented
      parameters:
        - in: query
          name: countryCode
          schema:
            type: string
            pattern: '^[A-Z]{2}$'
            default: NG
        - in: query
          name: stateCode
          description: ISO 3166-2 subdivision code, such as NG-LA.
          schema:
            type: string
            pattern: '^NG-[A-Z]{2}$'
        - in: query
          name: lgaCode
          schema:
            type: string
        - in: query
          name: serviceType
          schema:
            $ref: '#/components/schemas/ServiceType'
      responses:
        '200':
          description: Active zones only; reference geography without active service is excluded.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    type: array
                    items:
                      $ref: '#/components/schemas/ServiceZone'
        '400':
          $ref: '#/components/responses/ValidationError'
  /maps/autocomplete:
    post:
      tags: [Maps]
      operationId: autocompleteNigerianLocations
      summary: Find Nigerian address and place suggestions
      description: Uses Places Autocomplete (New). Suggestions are transient provider results and do not establish operational serviceability.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [input]
              properties:
                input: { type: string, minLength: 2, maxLength: 200 }
                sessionToken: { type: string, minLength: 1, maxLength: 36, pattern: "^[A-Za-z0-9_-]+$" }
      responses:
        '200':
          description: Up to five normalized place predictions.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/PlacesAutocompleteResult'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '429':
          $ref: '#/components/responses/RateLimited'
        '502':
          description: The upstream Maps provider failed or returned an invalid response.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Maps provider is disabled for this environment.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /maps/place-details:
    post:
      tags: [Maps]
      operationId: getNigerianPlaceDetails
      summary: Resolve a selected place prediction
      description: Returns normalized coordinates and address components only when the selected place is in Nigeria. Provider content must be used and retained in accordance with Google Maps Platform policies.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [placeId]
              properties:
                placeId: { type: string, minLength: 1, maxLength: 256 }
                sessionToken: { type: string, minLength: 1, maxLength: 36, pattern: "^[A-Za-z0-9_-]+$" }
      responses:
        '200':
          description: Selected Nigerian place details.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/PlaceDetailsResult'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          description: Place was not found or is outside Nigeria.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '429':
          $ref: '#/components/responses/RateLimited'
        '502':
          description: The upstream Maps provider failed or returned an invalid response.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Maps provider is disabled for this environment.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /maps/geocode:
    post:
      tags: [Maps]
      operationId: geocodeAddress
      summary: Convert an address to candidate coordinates
      description: Geocoding does not establish service-zone eligibility.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [address]
              properties:
                address:
                  type: string
                  minLength: 3
                  maxLength: 500
      responses:
        '200':
          description: Normalized geocoding result.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/GeocodeResult'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          description: No candidate location was found.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '429':
          $ref: '#/components/responses/RateLimited'
        '502':
          description: The upstream Maps provider failed or returned an invalid response.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Maps provider is disabled for this environment.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /maps/routes:
    post:
      tags: [Maps]
      operationId: computeRoute
      summary: Estimate route distance and duration
      description: Route distance and duration are estimates, not fare guarantees.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [origin, destination]
              properties:
                origin:
                  $ref: '#/components/schemas/Coordinates'
                destination:
                  $ref: '#/components/schemas/Coordinates'
                travelMode:
                  type: string
                  enum: [DRIVE, TWO_WHEELER, WALK, BICYCLE]
                  default: DRIVE
      responses:
        '200':
          description: Normalized route estimate.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/RouteResult'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '429':
          $ref: '#/components/responses/RateLimited'
        '502':
          description: The upstream Maps provider failed or returned an invalid response.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Maps provider is disabled for this environment.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /auth/register:
    post:
      tags: [Authentication]
      operationId: registerCustomer
      summary: Register a customer and queue an email verification link
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [fullName, email, password]
              properties:
                fullName: { type: string, minLength: 2, maxLength: 160 }
                email: { type: string, format: email, maxLength: 254 }
                password: { type: string, minLength: 10, maxLength: 128 }
      responses:
        '201':
          description: Account created and verification email durably queued for background delivery.
        '400':
          $ref: '#/components/responses/ValidationError'
        '409':
          description: Email is already registered.
  /auth/verify-email:
    post:
      tags: [Authentication]
      operationId: verifyEmail
      summary: Verify an email address using a one-time token
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [token]
              properties:
                token: { type: string, minLength: 64, maxLength: 64 }
      responses:
        '200':
          description: Email verified and account activated.
        '400':
          $ref: '#/components/responses/ValidationError'
  /auth/verify-email/resend:
    post:
      tags: [Authentication]
      operationId: resendVerificationEmail
      summary: Queue a fresh verification email for an unverified account
      description: Returns the same generic response for unknown, active, and pending accounts to avoid disclosing account existence. Requests are rate limited.
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [email]
              properties:
                email: { type: string, format: email, maxLength: 254 }
      responses:
        '202':
          description: Generic response; a message is queued only when an unverified account exists.
        '400':
          $ref: '#/components/responses/ValidationError'
        '429':
          $ref: '#/components/responses/RateLimited'
  /auth/login:
    post:
      tags: [Authentication]
      operationId: login
      summary: Authenticate a verified active account
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [email, password]
              properties:
                email: { type: string, format: email }
                password: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: 'Short-lived bearer access token and public account profile. Refresh token is set in an HttpOnly cookie and is not returned in JSON. Browser requests require an allowlisted Origin and X-Auth-CSRF: 1.'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          description: Account is not active or email is not verified.
        '503':
          description: Authentication signing is not configured.
  /auth/password/forgot:
    post:
      tags: [Authentication]
      operationId: requestPasswordReset
      summary: Request a password reset email
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [email]
              properties:
                email: { type: string, format: email }
      responses:
        '202':
          description: Generic response that does not disclose whether the account exists.
        '400':
          $ref: '#/components/responses/ValidationError'
  /auth/password/reset:
    post:
      tags: [Authentication]
      operationId: resetPassword
      summary: Set a new password using a one-time reset token
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [token, password]
              properties:
                token: { type: string, minLength: 64, maxLength: 64 }
                password: { type: string, minLength: 10, maxLength: 128 }
      responses:
        '200':
          description: Password reset successfully.
        '400':
          $ref: '#/components/responses/ValidationError'
  /auth/me:
    get:
      tags: [Authentication]
      operationId: getCurrentAccount
      summary: Return the authenticated account and canonical primary workspace
      description: Returns the current database-backed primary role and a server-resolved workspace readiness state. Partner and Hub readiness requires at least one active membership in an ACTIVE and VERIFIED resource. Driver readiness reflects the DriverProfile verification and suspension state; it does not authorize individual execution actions. Missing or inactive operational memberships are reported as blocked within the assigned workspace and never cause Customer fallback.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Current account profile.
        '401':
          $ref: '#/components/responses/Unauthorized'
  /assignments/mine:
    get:
      tags: [Drivers]
      operationId: listMyParcelAssignments
      summary: List paid parcel assignments belonging to the authenticated driver
      description: Returns only parcel assignments owned by the authenticated driver profile and whose booking payment is verified as succeeded. Exact pickup, destination, recipient and handling details are disclosed only after assignment and payment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200':
          description: Driver-owned paid parcel assignments and pagination metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, status, agreedFareMinor, currency, booking, deliveryLeg]
                          properties:
                            id: { type: string }
                            status: { type: string, enum: [AWAITING_PAYMENT, ACCEPTED, ARRIVED_AT_PICKUP, PICKUP_CONFIRMED, IN_PROGRESS, ARRIVED_AT_DESTINATION, COMPLETED, CANCELLED, FAILED] }
                            agreedFareMinor: { $ref: '#/components/schemas/MinorAmount' }
                            currency: { type: string, minLength: 3, maxLength: 3 }
                            acceptedAt: { type: [string, 'null'], format: date-time }
                            pickupAt: { type: [string, 'null'], format: date-time }
                            startedAt: { type: [string, 'null'], format: date-time }
                            completedAt: { type: [string, 'null'], format: date-time }
                            failureReason: { type: [string, 'null'] }
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
                            booking:
                              type: object
                              required: [id, publicReference, status, paymentStatus, pickupAddress, destinationAddress, recipientName, recipientPhone, parcelCategory, parcelSize]
                              properties:
                                id: { type: string }
                                publicReference: { type: string }
                                status: { type: string }
                                paymentStatus: { type: string, const: SUCCEEDED }
                                pickupAddress: { type: string }
                                pickupInstructions: { type: [string, 'null'] }
                                destinationAddress: { type: string }
                                recipientName: { type: string }
                                recipientPhone: { type: string }
                                parcelCategory: { type: string }
                                parcelDescription: { type: [string, 'null'] }
                                parcelSize: { type: string }
                                handlingInstructions: { type: [string, 'null'] }
                            deliveryLeg:
                              oneOf:
                                - type: object
                                  required: [id, sequence, type, status, origin, destination]
                                  properties:
                                    id: { type: string }
                                    sequence: { type: integer, minimum: 1 }
                                    type: { type: string }
                                    status: { type: string }
                                    origin: { $ref: '#/components/schemas/AssignmentLocation' }
                                    destination: { $ref: '#/components/schemas/AssignmentLocation' }
                                - type: 'null'
                      pagination:
                        type: object
                        required: [page, limit, total, totalPages]
                        properties:
                          page: { type: integer, minimum: 1 }
                          limit: { type: integer, minimum: 1, maximum: 100 }
                          total: { type: integer, minimum: 0 }
                          totalPages: { type: integer, minimum: 0 }
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
  /drivers/me:
    get:
      tags: [Drivers]
      operationId: getMyDriverProfile
      summary: Read the authenticated user's driver profile and onboarding status
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: "Driver profile, or null if onboarding has not started." }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /drivers/me/capabilities:
    get:
      tags: [Drivers]
      operationId: listMyDriverCapabilities
      summary: List the authenticated driver's requested and approved parcel-service capabilities
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Driver capability status list. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Drivers]
      operationId: requestMyDriverCapability
      summary: Request one parcel-service capability; approval is Admin-only
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [capability]
              properties:
                capability: { $ref: '#/components/schemas/DriverServiceCapability' }
      responses:
        '201': { description: Capability request created or resubmitted in REQUESTED state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /drivers/me/vehicles:
    get:
      tags: [Drivers]
      operationId: listMyVehicles
      summary: List vehicles registered to the authenticated driver
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Driver-owned vehicles and their independent service suitability decisions. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Drivers]
      operationId: registerMyVehicle
      summary: Register an additional vehicle for an existing driver profile
      description: New vehicles always begin inactive and PENDING review. A verified vehicle cannot be edited; register a replacement instead.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [type]
              properties:
                type: { type: string, enum: [BICYCLE, MOTORCYCLE, CAR, VAN, PICKUP, TRUCK] }
                make: { type: string, maxLength: 80 }
                model: { type: string, maxLength: 80 }
                registrationPlate: { type: string, minLength: 2, maxLength: 32 }
                parcelCapacity: { type: string, maxLength: 80 }
      responses:
        '201': { description: Vehicle registered in PENDING and inactive state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /drivers/me/vehicles/{vehicleId}:
    parameters:
      - in: path
        name: vehicleId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    patch:
      tags: [Drivers]
      operationId: updateMyVehicle
      summary: Update an unverified vehicle's submitted details
      description: Verified vehicle records are immutable. Unverified vehicle identity cannot be changed while pending or approved evidence is attached; register a replacement vehicle. Other permitted edits reset it to PENDING and inactive.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              minProperties: 1
              additionalProperties: false
              properties:
                type: { type: string, enum: [BICYCLE, MOTORCYCLE, CAR, VAN, PICKUP, TRUCK] }
                make: { type: [string, 'null'], maxLength: 80 }
                model: { type: [string, 'null'], maxLength: 80 }
                registrationPlate: { type: [string, 'null'], minLength: 2, maxLength: 32 }
                parcelCapacity: { type: [string, 'null'], maxLength: 80 }
      responses:
        '200': { description: Updated vehicle awaiting review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /drivers/me/vehicles/{vehicleId}/deactivate:
    post:
      tags: [Drivers]
      operationId: deactivateMyVehicle
      summary: Retire a vehicle from future driver dispatch
      description: A vehicle with an active assignment cannot be deactivated. Vehicles are retained for historical assignment and audit references.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: vehicleId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Vehicle deactivated; driver may be forced offline if no other verified active vehicle remains. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /drivers/me/vehicles/{vehicleId}/capabilities:
    parameters:
      - in: path
        name: vehicleId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    get:
      tags: [Drivers]
      operationId: listMyVehicleCapabilities
      summary: List service suitability requests for one vehicle owned by the authenticated driver
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Vehicle service suitability list. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Drivers]
      operationId: requestMyVehicleCapability
      summary: Request service suitability approval for one owned vehicle
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [capability]
              properties:
                capability: { $ref: '#/components/schemas/DriverServiceCapability' }
      responses:
        '201': { description: Vehicle suitability request created or resubmitted in REQUESTED state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /drivers/admin/drivers/{driverProfileId}/capabilities:
    parameters:
      - in: path
        name: driverProfileId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    get:
      tags: [Admin]
      operationId: listAdminDriverCapabilities
      summary: List capability requests and decisions for one driver
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Driver capability review list. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/drivers/{driverProfileId}/capabilities/{capability}:
    parameters:
      - in: path
        name: driverProfileId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
      - in: path
        name: capability
        required: true
        schema: { $ref: '#/components/schemas/DriverServiceCapability' }
    patch:
      tags: [Admin]
      operationId: reviewAdminDriverCapability
      summary: Approve, reject, suspend or revoke one driver capability
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [APPROVED, REJECTED, SUSPENDED, REVOKED] }
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Driver capability decision saved and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Invalid capability transition or driver is not eligible for approval. }
  /drivers/admin/vehicles/{vehicleId}/capabilities:
    parameters:
      - in: path
        name: vehicleId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    get:
      tags: [Admin]
      operationId: listAdminVehicleCapabilities
      summary: List service suitability requests and decisions for one vehicle
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Vehicle service suitability review list. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/vehicles/{vehicleId}/capabilities/{capability}:
    parameters:
      - in: path
        name: vehicleId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
      - in: path
        name: capability
        required: true
        schema: { $ref: '#/components/schemas/DriverServiceCapability' }
    patch:
      tags: [Admin]
      operationId: reviewAdminVehicleCapability
      summary: Approve, reject, suspend or revoke one vehicle's service suitability
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [APPROVED, REJECTED, SUSPENDED, REVOKED] }
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Vehicle suitability decision saved and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Invalid capability transition or vehicle/driver is not eligible for approval. }
  /drivers/onboarding:
    post:
      tags: [Drivers]
      operationId: submitDriverOnboarding
      summary: Submit a driver profile and vehicle for review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [vehicle]
              properties:
                serviceRadiusMeters: { type: integer, minimum: 500, maximum: 100000, default: 5000 }
                vehicle:
                  type: object
                  additionalProperties: false
                  required: [type]
                  properties:
                    type: { type: string, enum: [BICYCLE, MOTORCYCLE, CAR, VAN, PICKUP, TRUCK] }
                    make: { type: string, maxLength: 80 }
                    model: { type: string, maxLength: 80 }
                    registrationPlate: { type: string, minLength: 2, maxLength: 32 }
                    parcelCapacity: { type: string, maxLength: 80 }
      responses:
        '201': { description: Onboarding submitted; driver and vehicle await admin review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '409': { description: Driver profile or vehicle already exists. }
  /drivers/me/reapply:
    post:
      tags: [Drivers]
      operationId: reapplyDriverVerification
      summary: Resubmit a rejected driver application
      description: TEST mode permits a reason-only resubmission. STRICT mode requires newly uploaded pending evidence since the previous review.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Driver application returned to pending review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Application is not rejected or new evidence is required. }
  /drivers/me/documents:
    get:
      tags: [Drivers]
      operationId: listMyDriverVerificationDocuments
      summary: List private verification documents for the authenticated driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: Driver's submitted document metadata. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Drivers]
      operationId: uploadMyDriverVerificationDocument
      summary: Upload a private driver or vehicle verification document
      description: Accepts JPEG, PNG, WebP or PDF files up to 10 MB. The file is uploaded as an octet stream; document type and file metadata are supplied in headers.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: header
          name: X-File-Content-Type
          required: true
          schema: { type: string, enum: [image/jpeg, image/png, image/webp, application/pdf] }
        - in: header
          name: X-File-Name
          required: true
          schema: { type: string, maxLength: 160 }
        - in: header
          name: X-Document-Type
          required: true
          schema: { type: string, enum: [IDENTITY, DRIVER_LICENSE, VEHICLE_REGISTRATION, VEHICLE_INSURANCE, ROADWORTHINESS] }
        - in: header
          name: X-Vehicle-ID
          required: false
          schema: { type: string, maxLength: 128 }
        - in: header
          name: X-Document-Expires-At
          required: false
          description: Optional ISO 8601 expiry timestamp. Expired documents cannot be approved.
          schema: { type: string, format: date-time }
      requestBody:
        required: true
        content:
          application/octet-stream:
            schema: { type: string, format: binary }
      responses:
        '201': { description: Private document stored and queued for review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '404': { $ref: '#/components/responses/NotFound' }
        '413': { description: File exceeds the upload limit. }
        '415': { description: Unsupported upload content type. }
  /drivers/me/documents/{documentId}/download:
    get:
      tags: [Drivers]
      operationId: downloadMyDriverVerificationDocument
      summary: Download one of the authenticated driver's private verification documents
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: documentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Private document bytes with no-store cache policy. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/documents:
    get:
      tags: [Admin]
      operationId: listDriverVerificationDocuments
      summary: List driver verification documents for Admin review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
        - in: query
          name: reviewStatus
          schema: { type: string, enum: [PENDING, APPROVED, REJECTED] }
        - in: query
          name: driverProfileId
          schema: { type: string, maxLength: 128 }
        - in: query
          name: vehicleId
          schema: { type: string, maxLength: 128 }
      responses:
        '200': { description: Paginated private document metadata with driver and vehicle context. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /drivers/admin/documents/{documentId}/review:
    patch:
      tags: [Admin]
      operationId: reviewDriverVerificationDocument
      summary: Approve or reject a driver verification document
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: documentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reviewStatus, reason]
              properties:
                reviewStatus: { type: string, enum: [APPROVED, REJECTED] }
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Document review decision recorded and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Document has already been reviewed. }
  /drivers/admin/documents/{documentId}/download:
    get:
      tags: [Admin]
      operationId: downloadDriverVerificationDocumentForReview
      summary: Download private driver verification evidence for Admin review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: documentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Private document bytes; download is audited. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/availability:
    patch:
      tags: [Drivers]
      operationId: setDriverAvailability
      summary: Set online and available status for a verified driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isOnline, isAvailable]
              properties:
                isOnline: { type: boolean }
                isAvailable: { type: boolean }
      responses:
        '200': { description: Updated online and available state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Driver is not ready for dispatch. }
  /drivers/location:
    post:
      tags: [Drivers]
      operationId: recordDriverLocation
      summary: Record a location update for a verified online driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [latitude, longitude]
              properties:
                latitude: { type: number, minimum: -90, maximum: 90 }
                longitude: { type: number, minimum: -180, maximum: 180 }
                accuracyMeters: { type: number, minimum: 0, maximum: 10000 }
      responses:
        '201': { description: Location recorded; response includes timestamp. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/audit-events:
    get:
      tags: [Admin]
      operationId: listAdminOperationalAuditEvents
      summary: Query operational audit history across modules
      description: ADMIN-only paginated audit feed for driver, hub, transport partner, agreement, and rate-card lifecycle events.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: entityType
          description: Extensible entity type emitted by operational modules (for example DRIVER_PROFILE, HUB_POINT, REFUND_REQUEST or PARTNER_RATE_CARD).
          schema: { type: string, minLength: 1, maxLength: 80 }
        - in: query
          name: entityId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: action
          schema: { type: string, minLength: 1, maxLength: 100 }
        - in: query
          name: actorUserId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { description: Paginated audit events with actor and before/after state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /drivers/admin/{driverProfileId}/verification:
    patch:
      tags: [Admin]
      operationId: reviewDriverVerification
      summary: Approve or reject driver verification
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: driverProfileId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [verificationStatus, reason]
              properties:
                verificationStatus: { type: string, enum: [VERIFIED, REJECTED] }
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Driver verification updated. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/vehicles/{vehicleId}/verification:
    patch:
      tags: [Admin]
      operationId: reviewVehicleVerification
      summary: Approve or reject a driver's vehicle
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: vehicleId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [verificationStatus]
              properties:
                verificationStatus: { type: string, enum: [VERIFIED, REJECTED] }
      responses:
        '200': { description: Vehicle verification updated. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/coverage:
    put:
      tags: [Admin]
      operationId: setDriverCoverage
      summary: Enable or disable service-zone coverage for a driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [driverProfileId, serviceZoneId, serviceType, isEnabled, reason]
              properties:
                driverProfileId: { type: string }
                serviceZoneId: { type: string }
                serviceType: { $ref: '#/components/schemas/ServiceType' }
                isEnabled: { type: boolean }
                reason: { type: string, minLength: 10, maxLength: 500 }
      responses:
        '200': { description: Driver coverage upserted. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/drivers:
    get:
      tags: [Admin]
      operationId: listAdminDrivers
      summary: List driver onboarding and operational profiles
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: verificationStatus
          schema: { type: string, enum: [NOT_SUBMITTED, PENDING, VERIFIED, REJECTED, EXPIRED] }
        - in: query
          name: kycTier
          schema: { type: string, enum: [UNASSESSED, TEST_LIMITED, FULL] }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { description: "Paginated driver profiles with account, vehicle and service coverage summaries." }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /drivers/admin/drivers/{driverProfileId}/status:
    patch:
      tags: [Admin]
      operationId: setAdminDriverOperationalStatus
      summary: Suspend or reinstate a driver
      description: Suspension immediately disables online and available state. Reinstatement does not automatically put the driver online.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: driverProfileId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [SUSPENDED, ACTIVE] }
                reason: { type: string, minLength: 3, maxLength: 500 }
      responses:
        '200': { description: Driver operational status updated and audit event recorded. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Requested suspension or reinstatement is not a valid state transition. }
  /drivers/admin/drivers/{driverProfileId}/audit:
    get:
      tags: [Admin]
      operationId: listAdminDriverAuditEvents
      summary: List operational audit events for a driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: driverProfileId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { description: Paginated driver audit history including actor and before/after state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /drivers/admin/vehicles:
    get:
      tags: [Admin]
      operationId: listAdminDriverVehicles
      summary: List driver vehicles for verification and operations review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: verificationStatus
          schema: { type: string, enum: [NOT_SUBMITTED, PENDING, VERIFIED, REJECTED, EXPIRED] }
        - in: query
          name: isActive
          schema: { type: boolean }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { description: Paginated vehicles with owning driver and account summaries. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /partner/hub-applications:
    get:
      tags: [Partner]
      operationId: listMyHubApplications
      summary: List hub applications submitted by the authenticated partner representative
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: "Applications submitted by the authenticated user, including review status and created hub reference." }
        '401': { $ref: '#/components/responses/Unauthorized' }
    post:
      tags: [Partner]
      operationId: submitHubApplication
      summary: Submit a hub application for an existing transport partner
      description: Only an active, email-verified OWNER member of an ACTIVE and VERIFIED transport partner may apply. Approval creates a PENDING hub point owned by that partner and assigns the applicant as its initial MANAGER. Hub activation remains a separate administrative lifecycle action.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [partnerId, serviceZoneId, name, address, latitude, longitude, operatorName, operatorPhone, openingHours, acceptedParcelTypes, capacityConfig]
              properties:
                partnerId: { type: string, minLength: 1, maxLength: 128 }
                serviceZoneId: { type: string, minLength: 1, maxLength: 128 }
                name: { type: string, minLength: 2, maxLength: 120 }
                address: { type: string, minLength: 5, maxLength: 500 }
                latitude: { type: number, minimum: -90, maximum: 90 }
                longitude: { type: number, minimum: -180, maximum: 180 }
                operatorName: { type: string, minLength: 2, maxLength: 120 }
                operatorPhone: { type: string, minLength: 7, maxLength: 32 }
                openingHours: { $ref: '#/components/schemas/HubOpeningHours' }
                acceptedParcelTypes: { type: array, minItems: 1, maxItems: 30, items: { type: string, minLength: 1, maxLength: 60 } }
                capacityConfig: { $ref: '#/components/schemas/HubCapacityConfig' }
      responses:
        '200': { description: An identical pending application already exists; the existing application is returned. }
        '201': { description: Application submitted in PENDING status. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Partner or service zone is not eligible. }
  /partner/hub-applications/{applicationId}/withdraw:
    post:
      tags: [Partner]
      operationId: withdrawMyHubApplication
      summary: Withdraw a pending hub application submitted by the authenticated user
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: applicationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Application withdrawn. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Only pending applications can be withdrawn. }
  /admin/hub-applications:
    get:
      tags: [Admin]
      operationId: listAdminHubApplications
      summary: List hub applications for administrative review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: "Applications with partner, applicant, service-zone, reviewer and resulting hub details." }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/hub-applications/{applicationId}/approve:
    post:
      tags: [Admin]
      operationId: approveHubApplication
      summary: Approve a pending hub application and create its pending hub point
      description: Revalidates the applicant's active OWNER membership, partner status and service-zone geography. Creates a PENDING partner-owned hub and an active MANAGER membership for the applicant. Operator verification and hub activation remain separate.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: applicationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Application approved and hub point created. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Application is no longer pending or partner/applicant/geography is ineligible. }
  /admin/hub-applications/{applicationId}/reject:
    post:
      tags: [Admin]
      operationId: rejectHubApplication
      summary: Reject a pending hub application with a recorded reason
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: applicationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Application rejected and reason recorded. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Only pending applications can be rejected. }
  /hub-points:
    get:
      tags: [Hub points]
      operationId: listActiveHubPoints
      summary: List active parcel drop-off and collection points
      description: Active hub points in active zones with current parcel-service availability. This operational directory is not a customer-facing discovery or booking guarantee.
      x-implementation-status: implemented
      security: []
      parameters:
        - in: query
          name: countryCode
          schema: { type: string, minLength: 2, maxLength: 2, default: NG }
        - in: query
          name: stateCode
          schema: { type: string, minLength: 5, maxLength: 5 }
        - in: query
          name: lgaName
          schema: { type: string, minLength: 1, maxLength: 100 }
        - in: query
          name: serviceZoneId
          schema: { type: string }
        - in: query
          name: q
          schema: { type: string, minLength: 1, maxLength: 120 }
        - in: query
          name: latitude
          description: Supply together with longitude to enable nearby distance ranking.
          schema: { type: number, minimum: -90, maximum: 90 }
        - in: query
          name: longitude
          description: Supply together with latitude to enable nearby distance ranking.
          schema: { type: number, minimum: -180, maximum: 180 }
        - in: query
          name: radiusMeters
          description: Nearby search radius; defaults to 10000 when coordinates are supplied.
          schema: { type: integer, minimum: 1, maximum: 50000 }
        - in: query
          name: cursor
          schema: { type: string, maxLength: 512 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
      responses:
        '200':
          description: Active hub points and cursor metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, nextCursor]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, name, address, latitude, longitude, serviceZone]
                          properties:
                            id: { type: string }
                            name: { type: string }
                            address: { type: string }
                            latitude: { type: string }
                            longitude: { type: string }
                            serviceZone:
                              type: object
                              required: [id, code, name, lga, state]
                              properties:
                                id: { type: string }
                                code: { type: string }
                                name: { type: string }
                                lga: { type: [string, 'null'] }
                                state:
                                  type: object
                                  required: [code, name, countryCode, countryName]
                                  properties:
                                    code: { type: string }
                                    name: { type: string }
                                    countryCode: { type: string }
                                    countryName: { type: string }
                      nextCursor: { type: [string, 'null'] }
        '400':
          $ref: '#/components/responses/ValidationError'
  /hub-points/discover:
    get:
      tags: [Hub points]
      operationId: listDiscoverableHubPoints
      summary: List publicly discoverable parcel hubs
      description: Only active hubs explicitly configured for customer drop-off and/or collection, in active zones with current parcel-service availability and eligible partner ownership, are returned. Temporary service closures are excluded. Supply latitude and longitude together for database-ranked nearby results; radiusMeters defaults to 10000 and is capped at 50000. Nearby responses include distanceMeters and use a distance-bound cursor; without coordinates, results retain alphabetical ordering and ID cursors.
      x-implementation-status: implemented
      security: []
      parameters:
        - in: query
          name: countryCode
          schema: { type: string, minLength: 2, maxLength: 2, default: NG }
        - in: query
          name: stateCode
          schema: { type: string, minLength: 5, maxLength: 5 }
        - in: query
          name: lgaName
          schema: { type: string, minLength: 1, maxLength: 100 }
        - in: query
          name: serviceZoneId
          schema: { type: string }
        - in: query
          name: q
          schema: { type: string, minLength: 1, maxLength: 120 }
        - in: query
          name: latitude
          description: Latitude for nearby or address-specific serviceability search; must be supplied with longitude.
          schema: { type: number, minimum: -90, maximum: 90 }
        - in: query
          name: longitude
          description: Longitude for nearby or address-specific serviceability search; must be supplied with latitude.
          schema: { type: number, minimum: -180, maximum: 180 }
        - in: query
          name: radiusMeters
          description: Nearby search radius; requires latitude and longitude.
          schema: { type: integer, minimum: 1, maximum: 50000, default: 10000 }
        - in: query
          name: mode
          description: SERVICEABLE resolves the supplied coordinates against current parcel coverage; NEARBY performs geographic ranking. When omitted, coordinates imply NEARBY and no coordinates imply DIRECTORY.
          schema: { type: string, enum: [NEARBY, SERVICEABLE] }
        - in: query
          name: cursor
          schema: { type: string }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
      responses:
        '200':
          description: Active hub points and cursor metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, nextCursor, searchMode]
                    properties:
                      searchMode:
                        type: string
                        enum: [DIRECTORY, NEARBY, SERVICEABLE]
                        description: Effective discovery mode selected for this response.
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, name, address, latitude, longitude, serviceZone]
                          properties:
                            id: { type: string }
                            name: { type: string }
                            address: { type: string }
                            latitude: { type: string }
                            longitude: { type: string }
                            distanceMeters: { type: integer, minimum: 0, description: Present only for coordinate-based nearby searches. }
                            publicService:
                              type: object
                              additionalProperties: false
                              required: [acceptsDropOff, supportsCollection, customerInstructions, publicNotice]
                              properties:
                                acceptsDropOff: { type: boolean }
                                supportsCollection: { type: boolean }
                                customerInstructions: { type: [string, 'null'], maxLength: 500 }
                                publicNotice: { type: [string, 'null'], maxLength: 500 }
                            serviceZone:
                              type: object
                              required: [id, code, name, lga, state]
                              properties:
                                id: { type: string }
                                code: { type: string }
                                name: { type: string }
                                lga: { type: [string, 'null'] }
                                state:
                                  type: object
                                  required: [code, name, countryCode, countryName]
                                  properties:
                                    code: { type: string }
                                    name: { type: string }
                                    countryCode: { type: string }
                                    countryName: { type: string }
                      nextCursor: { type: [string, 'null'] }
        '400':
          $ref: '#/components/responses/ValidationError'
  /hub-points/admin/{hubPointId}/public-service:
    get:
      tags: [Admin]
      operationId: getAdminHubPublicService
      summary: Read customer-facing parcel hub settings
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Current public service settings; an unconfigured service is returned with all capabilities disabled. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    put:
      tags: [Admin]
      operationId: updateAdminHubPublicService
      summary: Configure customer-facing parcel hub visibility and actions
      description: Explicit opt-in is required. This does not change operational hub status or booking-time serviceability checks. Changes are audited.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isDiscoverable, acceptsDropOff, supportsCollection]
              properties:
                isDiscoverable: { type: boolean, default: false }
                acceptsDropOff: { type: boolean, default: false }
                supportsCollection: { type: boolean, default: false }
                customerInstructions: { type: [string, 'null'], maxLength: 500 }
                publicNotice: { type: [string, 'null'], maxLength: 500 }
                unavailableFrom: { type: [string, 'null'], format: date-time }
                unavailableUntil: { type: [string, 'null'], format: date-time }
                unavailableNotice: { type: [string, 'null'], maxLength: 500 }
      responses:
        '200': { description: Public service settings updated and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /hub-points/admin:
    get:
      tags: [Admin]
      operationId: listAdminHubPoints
      summary: List hub points for operational administration
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: Hub points with their service-zone and geography details. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Admin]
      operationId: createAdminHubPoint
      summary: Register a pending hub point
      description: Hub activation is blocked until operator contact, seven-day opening hours, accepted parcel types, capacity and active parcel service availability are configured.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [serviceZoneId, name, address, latitude, longitude]
              properties:
                partnerId: { type: string, minLength: 1, maxLength: 128, description: Optional existing active, verified transport partner; omit for a platform-operated hub. }
                serviceZoneId: { type: string }
                name: { type: string, minLength: 2, maxLength: 120 }
                address: { type: string, minLength: 5, maxLength: 500 }
                latitude: { type: number, minimum: -90, maximum: 90 }
                longitude: { type: number, minimum: -180, maximum: 180 }
                operatorName: { type: [string, "null"], maxLength: 120 }
                operatorPhone: { type: [string, "null"], maxLength: 32 }
                openingHours:
                  $ref: '#/components/schemas/HubOpeningHours'
                acceptedParcelTypes:
                  type: array
                  minItems: 1
                  maxItems: 30
                  items: { type: string, minLength: 1, maxLength: 60 }
                capacityConfig:
                  $ref: '#/components/schemas/HubCapacityConfig'
      responses:
        '201': { description: Hub registered in PENDING status. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /hub-points/admin/{hubPointId}/operators:
    get:
      tags: [Admin]
      operationId: listAdminHubOperators
      summary: List operators assigned to a hub
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - in: query
          name: search
          schema: { type: string, minLength: 1, maxLength: 160 }
        - in: query
          name: role
          schema: { type: string, enum: [MANAGER, OPERATOR] }
        - in: query
          name: isActive
          schema: { type: boolean }
      responses:
        '200': { description: Hub operator memberships and pagination metadata. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Admin]
      operationId: addAdminHubOperator
      summary: Add or reactivate a hub operator membership
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [userId, reason]
              properties:
                userId: { type: string, minLength: 1, maxLength: 128 }
                role: { type: string, enum: [MANAGER, OPERATOR], default: OPERATOR }
                canDispatch: { type: boolean, default: false }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Membership already active with the requested permissions. }
        '201': { description: Hub operator membership created or reactivated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-points/admin/{hubPointId}/operators/{memberId}:
    patch:
      tags: [Admin]
      operationId: updateAdminHubOperator
      summary: Update a hub operator role, dispatch permission or active status
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: memberId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              minProperties: 2
              properties:
                isActive: { type: boolean }
                role: { type: string, enum: [MANAGER, OPERATOR] }
                canDispatch: { type: boolean }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Hub operator membership updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-points/admin/{hubPointId}:
    patch:
      tags: [Admin]
      operationId: updateAdminHubPoint
      summary: Update hub operational details
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              minProperties: 2
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
                name: { type: string, minLength: 2, maxLength: 120 }
                address: { type: string, minLength: 5, maxLength: 500 }
                latitude: { type: number, minimum: -90, maximum: 90 }
                longitude: { type: number, minimum: -180, maximum: 180 }
                operatorName: { type: [string, "null"], maxLength: 120 }
                operatorPhone: { type: [string, "null"], maxLength: 32 }
                openingHours: { $ref: '#/components/schemas/HubOpeningHours' }
                acceptedParcelTypes: { type: array, minItems: 1, maxItems: 30, items: { type: string, minLength: 1, maxLength: 60 } }
                capacityConfig: { $ref: '#/components/schemas/HubCapacityConfig' }
      responses:
        '200': { description: Hub operational details updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /hub-points/admin/{hubPointId}/status:
    patch:
      tags: [Admin]
      operationId: setAdminHubPointStatus
      summary: Activate, suspend or close a hub point
      description: Activation requires active parent geography, current parcel availability, operator contact, valid opening hours, accepted parcel types and capacity configuration. Closed hubs cannot be reopened.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED, CLOSED] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Hub status updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Hub or its service zone is not operationally eligible. }
  /hub-points/admin/{hubPointId}/operator-verification:
    patch:
      tags: [Admin]
      operationId: reviewHubOperatorVerification
      summary: Review hub operator verification
      description: An administrator records a verification decision; only VERIFIED operators satisfy hub activation readiness.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [verificationStatus, reason]
              properties:
                verificationStatus: { type: string, enum: [PENDING, VERIFIED, REJECTED, EXPIRED] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
                notes: { type: string, maxLength: 500 }
      responses:
        '200': { description: Operator verification review saved. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Closed hubs cannot be reviewed. }
  /notifications:
    get:
      tags: [Notifications]
      operationId: listNotifications
      summary: List notifications for the authenticated account
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: cursor
          schema: { type: string }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
      responses:
        '200':
          description: Notification page and unread count for the authenticated account.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
  /notifications/{notificationId}/read:
    patch:
      tags: [Notifications]
      operationId: markNotificationRead
      summary: Mark one owned notification as read
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: notificationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Notification marked read; repeated requests are safe.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          $ref: '#/components/responses/NotFound'
  /notifications/read-all:
    post:
      tags: [Notifications]
      operationId: markAllNotificationsRead
      summary: Mark all notifications for the authenticated account as read
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Number of unread notifications marked read.
        '401':
          $ref: '#/components/responses/Unauthorized'
  /parcel-bookings/idempotency-recovery:
    get:
      tags: [Parcel bookings]
      operationId: recoverParcelBookingByIdempotencyKey
      summary: Recover a parcel draft created by the authenticated sender
      description: |
        Looks up a parcel booking using the Idempotency-Key from its original create
        request. The key is accepted only in a request header, never in the URL.
        Results are scoped to the authenticated sender. Missing and non-owned keys
        return the same not-found response. This endpoint is read-only and does not
        create, mutate, or replay a booking operation.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      responses:
        '200':
          description: The sender-owned booking created by this idempotency key.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/ParcelBookingCreated'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          $ref: '#/components/responses/NotFound'
  /parcel-bookings:
    get:
      tags: [Parcel bookings]
      operationId: listParcelBookings
      summary: List parcel bookings visible to the authenticated user
      description: |
        Customers receive only their own bookings. Admin and support roles may list
        all bookings. Results are ordered newest first and paginated. Admin/support may also filter
        by payment status, public reference, service zones and creation date range.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          required: false
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          required: false
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - in: query
          name: status
          required: false
          schema:
            type: string
            enum: [DRAFT, MATCHING, AWAITING_CUSTOMER_ACCEPTANCE, AWAITING_PAYMENT, PAYMENT_PENDING, AWAITING_PARTNER_ASSIGNMENT, DRIVER_ASSIGNED, PICKUP_VERIFICATION_PENDING, PICKED_UP, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, CANCELLATION_PENDING, CANCELLED, FAILED]
        - in: query
          name: paymentStatus
          schema: { type: string, enum: [INITIALIZED, PENDING, SUCCEEDED, FAILED, ABANDONED, REVERSED] }
        - in: query
          name: reference
          schema: { type: string, minLength: 2, maxLength: 64 }
        - in: query
          name: pickupServiceZoneId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: destinationServiceZoneId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: createdFrom
          schema: { type: string, format: date-time }
        - in: query
          name: createdTo
          schema: { type: string, format: date-time }
      responses:
        '200':
          description: Page of bookings visible to the caller.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items:
                          $ref: '#/components/schemas/ParcelBookingCreated'
                      pagination:
                        type: object
                        required: [page, limit, total, totalPages]
                        properties:
                          page: { type: integer, minimum: 1 }
                          limit: { type: integer, minimum: 1, maximum: 100 }
                          total: { type: integer, minimum: 0 }
                          totalPages: { type: integer, minimum: 0 }
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
    post:
      tags: [Parcel bookings]
      operationId: createParcelBooking
      summary: Create a draft parcel booking
      description: |
        The server resolves pickup and destination coordinates independently against active Nigerian parcel-zone boundaries and current parcel-service availability. Optional zone IDs are compatibility hints only and must match the server resolution. The client cannot select authoritative zones or set status, payment status, price snapshots or driver assignment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required:
                - pickupAddress
                - pickup
                - destinationAddress
                - destination
                - recipientName
                - recipientPhone
                - parcelCategory
                - parcelSize
              properties:
                pickupServiceZoneId:
                  type: string
                  minLength: 1
                  description: Optional legacy hint; the server resolves the zone from pickup coordinates and rejects mismatches.
                destinationServiceZoneId:
                  type: string
                  minLength: 1
                  description: Optional legacy hint; the server resolves the zone from destination coordinates and rejects mismatches.
                pickupStateId:
                  type: string
                  minLength: 1
                  description: Optional sender assertion. Must match the State of the pickup coordinate-resolved service zone.
                pickupLgaId:
                  type: string
                  minLength: 1
                  description: Must belong to pickupStateId. Compared with the resolved zone only when that zone has an explicit LGA association.
                destinationStateId:
                  type: string
                  minLength: 1
                  description: Optional sender assertion. Must match the State of the destination coordinate-resolved service zone.
                destinationLgaId:
                  type: string
                  minLength: 1
                  description: Must belong to destinationStateId. Compared with the resolved zone only when that zone has an explicit LGA association.
                pickupAddress:
                  type: string
                  minLength: 3
                  maxLength: 500
                pickup:
                  $ref: '#/components/schemas/Coordinates'
                pickupInstructions:
                  type: string
                  maxLength: 1000
                destinationAddress:
                  type: string
                  minLength: 3
                  maxLength: 500
                destinationInstructions:
                  type: string
                  maxLength: 1000
                destination:
                  $ref: '#/components/schemas/Coordinates'
                recipientName:
                  type: string
                  minLength: 1
                  maxLength: 160
                recipientPhone:
                  type: string
                  minLength: 7
                  maxLength: 32
                parcelCategory:
                  type: string
                  minLength: 1
                  maxLength: 80
                parcelDescription:
                  type: string
                  maxLength: 2000
                parcelSize:
                  type: string
                  minLength: 1
                  maxLength: 80
                declaredValueMinor:
                  $ref: '#/components/schemas/MinorAmount'
                handlingInstructions:
                  type: string
                  maxLength: 1000
      responses:
        '201':
          description: Draft booking created; payment has not been initiated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/ParcelBookingCreated'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '409':
          description: Idempotency conflict, no matching service zone, ambiguous overlapping zones, invalid stored boundary, stale zone hint, sender State/LGA mismatch, or missing service coverage.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /parcel-bookings/{bookingId}:
    get:
      tags: [Parcel bookings]
      operationId: getParcelBooking
      summary: Get a parcel booking and its current lifecycle state
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/BookingId'
      responses:
        '200':
          description: Booking resource visible to its sender or an authorized operator.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/ParcelBookingResource'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
  /parcel-bookings/{bookingId}/delivery-legs:
    get:
      tags: [Delivery legs]
      operationId: listParcelDeliveryLegs
      summary: List the delivery legs and latest assignment state for a parcel booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/BookingId'
      responses:
        '200':
          description: Ordered delivery-leg timeline visible to the booking sender or an authorized operator.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: array
                    items:
                      $ref: '#/components/schemas/DeliveryLegResource'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
  /parcel-bookings/{bookingId}/request-matching:
    post:
      tags: [Driver offers]
      operationId: requestParcelMatching
      summary: Request offers from eligible drivers for a draft parcel booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/BookingId'
      responses:
        '202':
          description: Matching requested; offers have a finite expiry window.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: Booking state conflict, no eligible drivers, unavailable service zone, or cross-state route requiring a transport-partner quote.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /parcel-bookings/{bookingId}/offers:
    get:
      tags: [Driver offers]
      operationId: listParcelFareOffers
      summary: List fare offers visible to the booking sender
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/BookingId'
      responses:
        '200':
          description: Offers for the caller's booking.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    type: array
                    items:
                      $ref: '#/components/schemas/FareOffer'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
  /driver/offers:
    get:
      tags: [Driver offers]
      operationId: listDriverOffers
      summary: List current offers for the authenticated driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Offers for the authenticated and eligible driver.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    type: array
                    items:
                      $ref: '#/components/schemas/DriverOfferResource'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
  /driver/offers/{offerId}/propose-fare:
    post:
      tags: [Driver offers]
      operationId: proposeDriverFare
      summary: Submit one fare proposal for an offer
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: offerId
          in: path
          required: true
          schema:
            type: string
            minLength: 1
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [proposedFareMinor]
              properties:
                vehicleId: { type: string, minLength: 1, maxLength: 128, description: Optional only when the driver has exactly one active verified vehicle; required when multiple are eligible. }
                proposedFareMinor:
                  $ref: '#/components/schemas/PositiveMinorAmount'
      responses:
        '200':
          description: Fare proposal recorded with server-generated expiry.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/FareProposalResult'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: Offer is expired, withdrawn, or no longer eligible for a proposal.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /parcel-bookings/{bookingId}/accept-fare:
    post:
      tags: [Parcel bookings]
      operationId: acceptParcelFare
      summary: Accept one valid driver fare proposal
      description: |
        Acceptance is transactional. The backend snapshots the agreed fare and
        fixed connection fee, reserves the selected driver while payment is pending,
        and withdraws competing offers. This does not initialize payment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/BookingId'
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [offerId]
              properties:
                offerId:
                  type: string
                  minLength: 1
      responses:
        '200':
          description: Fare accepted; booking awaits payment.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/AcceptedQuote'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: Offer expired, another offer was accepted, or booking is no longer payable.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /ride-bookings:
    post:
      tags: [Passenger rides]
      operationId: createRideBooking
      summary: Create an idempotent passenger ride draft
      description: The ride is not dispatched and no payment is collected until a driver fare is proposed and explicitly accepted by the passenger.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: header
          name: Idempotency-Key
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
      responses:
        '201':
          description: Ride draft created.
        '200':
          description: Existing ride returned for an identical idempotent retry.
        '400':
          $ref: '#/components/responses/ValidationError'
        '409':
          description: Service zone, pricing or idempotency conflict.
  /ride-bookings/{rideBookingId}:
    get:
      tags: [Passenger rides]
      operationId: getRideBooking
      summary: Get a ride booking visible to the authenticated passenger
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: rideBookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Ride booking details.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
  /ride-bookings/{rideBookingId}/request-matching:
    post:
      tags: [Passenger rides]
      operationId: requestRideMatching
      summary: Request driver offers for a draft passenger ride
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: rideBookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '202':
          description: Matching request accepted.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: Ride state or driver availability conflict.
  /ride-bookings/{rideBookingId}/offers:
    get:
      tags: [Passenger rides]
      operationId: listRideOffers
      summary: List fare proposals for a passenger ride
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: rideBookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Driver fare proposals.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '404':
          $ref: '#/components/responses/NotFound'
  /driver/ride-offers:
    get:
      tags: [Passenger rides]
      operationId: listDriverRideOffers
      summary: List current passenger ride offers for the authenticated driver
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: cursor
          schema: { type: string }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
      responses:
        '200':
          description: Driver ride offer page.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
  /driver/ride-offers/{offerId}/propose-fare:
    post:
      tags: [Passenger rides]
      operationId: proposeRideFare
      summary: Submit a fare proposal for a passenger ride
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: offerId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: header
          name: Idempotency-Key
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
      responses:
        '200':
          description: Fare proposal recorded.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '409':
          description: Offer expired or idempotency conflict.
  /ride-bookings/{rideBookingId}/accept-fare:
    post:
      tags: [Passenger rides]
      operationId: acceptRideFare
      summary: Accept one driver fare proposal before payment
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: rideBookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: header
          name: Idempotency-Key
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
      responses:
        '200':
          description: Fare accepted and payable total snapshotted.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '409':
          description: Offer expired or ride state conflict.
  /auth/refresh:
    post:
      tags: [Authentication]
      operationId: refreshAuthSession
      summary: Rotate the HttpOnly refresh cookie and issue a new access token
      description: 'No request body. The browser sends the HttpOnly refresh cookie automatically with credentials included. The response rotates Set-Cookie and returns a bearer access token plus the current user role and canonical workspace readiness, consistent with login and GET /auth/me. Requires an allowlisted Origin and X-Auth-CSRF: 1.'
      x-implementation-status: implemented
      security: []
      responses:
        '200':
          description: New bearer access token; rotated refresh token is set as an HttpOnly cookie.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
  /payments/initialize:
    post:
      tags: [Payments]
      operationId: initializePaystackPayment
      summary: Initialize a server-calculated payment after fare acceptance
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [serviceType, bookingId]
              properties:
                serviceType: { type: string, enum: [PASSENGER_RIDE, PARCEL_DELIVERY] }
                bookingId: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '201': { description: Provider checkout initialized. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '409': { description: Booking is not payable or another attempt is pending. }
        '503': { description: Payments are disabled. }
  /payments/{paymentAttemptId}:
    get:
      tags: [Payments]
      operationId: getPaymentAttempt
      summary: Get the status of a payment attempt
      description: The status is server-verified; browser redirect parameters are not authoritative.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: paymentAttemptId
          in: path
          required: true
          schema:
            type: string
            minLength: 1
      responses:
        '200':
          description: Payment status visible to the booking owner or authorized operator.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/PaymentStatusResource'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'

  /webhooks/paystack:
    post:
      tags: [Webhooks]
      operationId: receivePaystackWebhook
      summary: Receive Paystack payment events
      description: |
        Planned and disabled. Verify the X-Paystack-Signature against the exact raw
        request body before parsing or processing. Then verify the transaction server-side.
        This endpoint is not authenticated with a user bearer token.
      x-implementation-status: planned-disabled
      security: []
      parameters:
        - in: header
          name: x-paystack-signature
          required: true
          schema:
            type: string
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [event, data]
              properties:
                event:
                  type: string
                  const: charge.success
                data:
                  type: object
                  additionalProperties: true
      responses:
        '200':
          description: Event accepted or safely ignored as a duplicate.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          description: Signature is missing or invalid.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Payment processing is disabled.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /auth/logout:
    post:
      tags: [Authentication]
      operationId: revokeCurrentAuthSession
      summary: Revoke the current authenticated session and clear its refresh cookie
      description: 'Browser requests require an allowlisted Origin and X-Auth-CSRF: 1.'
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: Current session revoked. }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /auth/logout-all:
    post:
      tags: [Authentication]
      operationId: revokeAllAuthSessions
      summary: Revoke every session for the authenticated account and clear the refresh cookie
      description: 'Browser requests require an allowlisted Origin and X-Auth-CSRF: 1.'
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: All sessions revoked. }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /assignments/admin/execution-holds:
    get:
      tags: [Admin]
      operationId: listAdminAssignmentExecutionHolds
      summary: List parcel assignments currently held for safety review
      description: ADMIN-only paginated queue. Incident and assignment context is restricted to authorized administrators.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200':
          description: Paginated safety-hold queue.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          description: ADMIN role required.
  /assignments/admin/{assignmentId}/execution-hold:
    post:
      tags: [Admin]
      operationId: placeAdminAssignmentExecutionHold
      summary: Place an execution safety hold on a parcel assignment
      description: ADMIN-only. Creates or reuses the linked safety incident case, revokes active verification tokens, and records the hold and audit event atomically. Does not cancel or reassign the parcel or alter payment/settlement.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200':
          description: Safety hold placed or existing active hold returned idempotently.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          description: ADMIN role required.
        '404':
          description: Parcel assignment not found.
        '409':
          description: Assignment is not eligible for a safety hold.
  /assignments/admin/{assignmentId}/execution-hold/release:
    post:
      tags: [Admin]
      operationId: releaseAdminAssignmentExecutionHold
      summary: Release an Admin safety hold from a parcel assignment
      description: ADMIN-only. Requires a reason, clears active hold metadata, and retains the incident case and audit history. Does not perform custody recovery or reassignment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200':
          description: Active execution hold released.
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          description: ADMIN role required.
        '404':
          description: Assignment or active hold not found.
  /assignments/admin/recoveries:
    get:
      tags: [Admin]
      operationId: listDriverAssignmentCustodyRecoveries
      summary: List controlled parcel custody recoveries
      description: ADMIN-only paginated recovery queue. Defaults to pending release and receipt work; status can be supplied to inspect completed or cancelled history.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
        - in: query
          name: status
          schema: { type: string, enum: [PENDING_RELEASE, PENDING_RECEIPT, CONFIRMED, CANCELLED] }
      responses:
        '200': { description: "Paginated recovery queue with source assignment, replacement driver/vehicle, and operational case context." }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: ADMIN role required. }
  /assignments/admin/{assignmentId}/recoveries:
    post:
      tags: [Admin]
      operationId: initiateDriverAssignmentCustodyRecovery
      summary: Initiate a controlled recovery for a safety-held parcel assignment
      description: ADMIN-only. Selects and revalidates an exact replacement driver and vehicle. The replacement assignment is not created or executable until the replacement driver confirms physical receipt.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [replacementDriverProfileId, replacementVehicleId, reason]
              properties:
                replacementDriverProfileId: { type: string, minLength: 1, maxLength: 128 }
                replacementVehicleId: { type: string, minLength: 1, maxLength: 128 }
                reason: { type: string, minLength: 10, maxLength: 1000 }
      responses:
        '201': { description: Recovery initiated; waiting for the current driver to release physical custody. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Source assignment not found. }
        '409': { description: Source assignment or replacement driver/vehicle is not eligible. }
  /assignments/recoveries/mine:
    get:
      tags: [Assignments]
      operationId: listMyDriverAssignmentCustodyRecoveries
      summary: List pending custody recoveries assigned to the authenticated replacement driver
      description: DRIVER-only and owner-scoped. Returns pending release/receipt work when the authenticated driver is either the current custodian or selected replacement driver, with parcel reference, route-leg context, and exact replacement vehicle.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200': { description: Paginated pending recovery tasks for the authenticated driver. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /assignments/recoveries/{recoveryId}/release:
    post:
      tags: [Assignments]
      operationId: confirmDriverAssignmentRecoveryRelease
      summary: Confirm physical parcel release by the currently assigned driver
      description: DRIVER-only and owner-scoped. Requires a release reason and at least one evidence item. Moves recovery to receipt confirmation; does not create a replacement assignment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: recoveryId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason, evidence]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
                evidence:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT] }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '200': { description: Physical release recorded; waiting for replacement driver receipt. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Recovery not found. }
        '409': { description: Recovery is not awaiting release. }
  /assignments/admin/recoveries/{recoveryId}/cancel:
    post:
      tags: [Admin]
      operationId: cancelDriverAssignmentCustodyRecovery
      summary: Cancel a custody recovery before physical release without releasing the source assignment hold
      description: ADMIN-only. Cancels only a recovery still awaiting source-driver release so a new candidate can be selected. Once release or an Admin release exception is recorded, cancellation is blocked. The source assignment remains safety-held.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: recoveryId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 10, maxLength: 1000 }
      responses:
        '200': { description: Recovery cancelled before physical release; source assignment remains on safety hold. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: ADMIN role required. }
        '404': { description: Recovery not found. }
        '409': { description: Physical release was already recorded or recovery is no longer pending; cancellation is blocked. }
  /assignments/admin/recoveries/{recoveryId}/release-exception:
    post:
      tags: [Admin]
      operationId: authorizeDriverAssignmentRecoveryReleaseException
      summary: Authorize release without current-driver confirmation
      description: ADMIN-only exception for an unavailable or unsafe current custodian. Requires an explicit reason and evidence; does not claim that the driver personally confirmed release. Replacement driver receipt is still mandatory.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: recoveryId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason, evidence]
              properties:
                reason: { type: string, minLength: 10, maxLength: 1000 }
                evidence:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT] }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '200': { description: Admin exception recorded; waiting for replacement driver receipt. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: ADMIN role required. }
        '404': { description: Recovery not found. }
        '409': { description: Recovery is not awaiting release. }
  /assignments/recoveries/{recoveryId}/receive:
    post:
      tags: [Assignments]
      operationId: confirmDriverAssignmentRecoveryReceipt
      summary: Confirm physical receipt by the selected replacement driver
      description: DRIVER-only and owner-scoped. Revalidates driver, vehicle, KYC, capability and route eligibility in the final transaction. Only then creates the replacement assignment and retires the source assignment. Recovered assignment payout is held for manual review.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: recoveryId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [conditionAtReceipt, evidence]
              properties:
                conditionAtReceipt: { type: string, minLength: 2, maxLength: 500 }
                evidence:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT] }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '201': { description: Physical receipt confirmed and replacement assignment created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Recovery not found. }
        '409': { description: Recovery or replacement driver/vehicle is no longer eligible. }
  /assignments/{assignmentId}/verification-codes:
    post:
      tags: [Assignments]
      operationId: issueAssignmentVerificationCode
      summary: Issue a one-time pickup or completion code to the booking customer
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [action]
              properties:
                action: { type: string, enum: [PICKUP, DELIVERY] }
      responses:
        '201': { description: One-time code issued; expires in ten minutes. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Assignment is not at a verification stage. }
  /assignments/{assignmentId}/arrived:
    post:
      tags: [Assignments]
      operationId: markAssignmentArrivedAtPickup
      summary: Driver records arrival at pickup
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Arrival recorded. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Assignment or payment state conflict. }
  /assignments/{assignmentId}/verify:
    post:
      tags: [Assignments]
      operationId: verifyAssignmentCode
      summary: Verify pickup or completion code and advance the assignment
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [action, code]
              properties:
                action: { type: string, enum: [PICKUP, DELIVERY] }
                code: { type: string, pattern: '^[0-9]{6}$' }
      responses:
        '200': { description: Verification succeeded and the assignment advanced. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: "Assignment is not awaiting verification or the code is invalid, expired, or already consumed." }
  /assignments/{assignmentId}/start:
    post:
      tags: [Assignments]
      operationId: startParcelTransit
      summary: Move a pickup-verified parcel assignment into transit
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Parcel is in transit. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Assignment is not ready for transit. }
  /assignments/{assignmentId}/destination-arrived:
    post:
      tags: [Assignments]
      operationId: markAssignmentArrivedAtDestination
      summary: Driver records arrival at the destination
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Destination arrival recorded. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Assignment state conflict. }
  /assignments/{assignmentId}/location:
    get:
      tags: [Assignments]
      operationId: getAssignmentDriverLocation
      summary: Read the assigned driver's recent location for an active assignment
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: assignmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Recent location returned to the assigned driver or booking customer. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: No recent location is available. }
  /payments/webhook/paystack:
    post:
      tags: [Webhooks]
      operationId: receivePaystackPaymentWebhook
      summary: Verify and process Paystack charge, refund and transfer events
      x-implementation-status: planned-disabled
      security: []
      parameters:
        - in: header
          name: x-paystack-signature
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema: { type: object, required: [event, data], properties: { event: { type: string }, data: { type: object } } }
      responses:
        '200': { description: Verified event processed or safely ignored. }
        '401': { description: Invalid webhook signature. }
        '503': { description: Payment webhooks are disabled. }
  /payments/payouts/request:
    post:
      tags: [Payments]
      operationId: requestDriverPayout
      summary: Request payout for a completed booking using a verified recipient
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [bookingType, bookingId]
              properties:
                bookingType: { type: string, enum: [PASSENGER_RIDE, PARCEL_DELIVERY] }
                bookingId: { type: string, minLength: 1 }
      responses:
        '202': { description: Payout request submitted or awaiting reconciliation. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Payout is not eligible. }
        '503': { description: Payout processing is disabled. }
  /payments/payouts/admin:
    get:
      tags: [Payments]
      operationId: listDriverPayouts
      summary: List driver payouts for support and finance operators
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      responses:
        '200': { description: Paginated driver payouts. }
        '403': { $ref: '#/components/responses/Forbidden' }
  /payments/admin/reconciliation/payments/{reference}:
    get:
      tags: [Payments]
      operationId: reconcilePaystackPayment
      summary: Compare a local payment attempt with Paystack's verified transaction
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: reference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Local/provider comparison and match results. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '503': { description: Reconciliation is disabled. }
  /payments/admin/reconciliation/payouts/{reference}:
    get:
      tags: [Payments]
      operationId: reconcilePaystackPayout
      summary: Compare a local payout with Paystack's verified transfer
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: reference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Local/provider comparison; successful transfers are settled idempotently. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '503': { description: Reconciliation is disabled. }
  /support/tickets:
    post:
      tags: [Support]
      operationId: createSupportTicket
      summary: Open a support ticket with an optional booking association
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [category, subject, description]
              properties:
                category: { type: string }
                subject: { type: string, minLength: 5, maxLength: 160 }
                description: { type: string, minLength: 10, maxLength: 5000 }
                bookingType: { type: string, enum: [PASSENGER_RIDE, PARCEL_DELIVERY] }
                bookingId: { type: string }
      responses:
        '201': { description: Ticket created. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /support/tickets/mine:
    get:
      tags: [Support]
      operationId: listMySupportTickets
      summary: List tickets opened by the authenticated user
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: cursor
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200':
          description: Customer-owned support tickets and cursor metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, nextCursor]
                    properties:
                      items:
                        type: array
                        items: { type: object, description: Support ticket resource. }
                      nextCursor: { type: [string, 'null'] }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /support/admin/tickets:
    get:
      tags: [Support]
      operationId: listSupportTicketsForOperators
      summary: List tickets for support and admin operators
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: status
          schema: { type: string, enum: [OPEN, IN_PROGRESS, WAITING_FOR_CUSTOMER, RESOLVED, CLOSED] }
        - in: query
          name: category
          schema: { type: string, enum: [PAYMENT, DELIVERY, DRIVER, ACCOUNT, REFUND, OTHER] }
        - in: query
          name: priority
          schema: { type: string, enum: [LOW, NORMAL, HIGH, URGENT] }
        - in: query
          name: assignedToUserId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: unassignedOnly
          schema: { type: boolean, default: false }
        - in: query
          name: search
          schema: { type: string, minLength: 2, maxLength: 120 }
        - in: query
          name: q
          deprecated: true
          description: Deprecated alias for search. Do not send together with search.
          schema: { type: string, minLength: 2, maxLength: 120 }
        - in: query
          name: cursor
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 50 }
      responses:
        '200':
          description: Filtered support queue and cursor metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, nextCursor]
                    properties:
                      items:
                        type: array
                        items: { type: object, description: Support ticket resource. }
                      nextCursor: { type: [string, 'null'] }
        '403': { $ref: '#/components/responses/Forbidden' }
  /support/admin/tickets/{ticketId}:
    patch:
      tags: [Support]
      operationId: updateSupportTicket
      summary: Update support ticket status, priority, assignee or resolution
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: ticketId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema: { type: object }
      responses:
        '200': { description: Ticket updated. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /support/ride-bookings/{bookingId}/cancel:
    post:
      tags: [Support]
      operationId: requestRideCancellation
      summary: Cancel an eligible unpaid ride or request post-payment review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema: { type: object, required: [reason], properties: { reason: { type: string, minLength: 5, maxLength: 1000 } } }
      responses:
        '200': { description: Cancellation applied or routed for review. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Booking state prevents cancellation. }
  /support/parcel-bookings/{bookingId}/cancel:
    post:
      tags: [Support]
      operationId: requestParcelCancellation
      summary: Cancel an eligible unpaid parcel or request post-payment review
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema: { type: object, required: [reason], properties: { reason: { type: string, minLength: 5, maxLength: 1000 } } }
      responses:
        '200': { description: Cancellation applied or routed for review. }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Booking state prevents cancellation. }
  /admin/transport-partners:
    get:
      tags: [Admin]
      operationId: listTransportPartners
      summary: List transport partners for administration
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: page
          in: query
          schema: { type: integer, minimum: 1, default: 1 }
        - name: limit
          in: query
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - name: search
          in: query
          schema: { type: string, maxLength: 160 }
        - name: status
          in: query
          schema: { type: string, enum: [PENDING, ACTIVE, SUSPENDED, CLOSED] }
        - name: verificationStatus
          in: query
          schema: { type: string, enum: [NOT_SUBMITTED, PENDING, VERIFIED, REJECTED, EXPIRED] }
      responses:
        '200': { description: 'Filtered partner records with agreement, member and hub counts plus pagination metadata.' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Admin]
      operationId: createTransportPartner
      summary: Create a pending transport partner
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [displayName]
              properties:
                displayName: { type: string, minLength: 2, maxLength: 160 }
                legalName: { type: string, maxLength: 200 }
                contactName: { type: string, maxLength: 160 }
                contactEmail: { type: string, format: email, maxLength: 254 }
                contactPhone: { type: string, minLength: 7, maxLength: 32 }
      responses:
        '201': { description: Partner created in pending and unverified state. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/transport-partners/{partnerId}:
    get:
      tags: [Admin]
      operationId: getTransportPartner
      summary: Retrieve a transport partner profile and aggregate counts
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Partner profile and counts. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    patch:
      tags: [Admin]
      operationId: updateTransportPartnerProfile
      summary: Update partner contact and profile fields with an audit reason
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                displayName: { type: string, minLength: 2, maxLength: 160 }
                legalName: { type: string, nullable: true, maxLength: 200 }
                contactName: { type: string, nullable: true, maxLength: 160 }
                contactEmail: { type: string, nullable: true, format: email, maxLength: 254 }
                contactPhone: { type: string, nullable: true, minLength: 7, maxLength: 32 }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Partner profile updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Closed partners cannot be modified. }
  /admin/transport-partners/{partnerId}/beneficiary-identities:
    get:
      tags: [Admin]
      operationId: listPartnerBeneficiaryIdentityRevisions
      summary: List immutable verified legal beneficiary identity revisions
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Historical verified beneficiary identity revisions. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Admin]
      operationId: createPartnerBeneficiaryIdentityRevision
      summary: Record a separately reviewed legal beneficiary identity revision
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [beneficiaryType, legalName, verificationEvidenceReference, reason]
              properties:
                beneficiaryType: { type: string, enum: [REGISTERED_ENTITY, INDIVIDUAL] }
                legalName: { type: string, minLength: 2, maxLength: 200 }
                registrationType: { type: string, minLength: 2, maxLength: 40 }
                registrationReference: { type: string, minLength: 2, maxLength: 100 }
                verificationEvidenceReference: { type: string, minLength: 3, maxLength: 200 }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { description: Immutable verified beneficiary identity revision created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Partner is not eligible or registered-entity details are missing. }
  /admin/transport-partners/{partnerId}/status:
    patch:
      tags: [Admin]
      operationId: updateTransportPartnerStatus
      summary: Update partner status and verification status
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [PENDING, ACTIVE, SUSPENDED, CLOSED] }
                verificationStatus: { type: string, enum: [NOT_SUBMITTED, PENDING, VERIFIED, REJECTED, EXPIRED] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Updated partner status. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Status transition is not eligible. }
  /admin/transport-partners/{partnerId}/agreements:
    get:
      tags: [Admin]
      operationId: listPartnerAgreements
      summary: List a transport partner's agreements
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - name: page
          in: query
          schema: { type: integer, minimum: 1, default: 1 }
        - name: limit
          in: query
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - name: search
          in: query
          schema: { type: string, maxLength: 160 }
        - name: status
          in: query
          schema: { type: string, enum: [DRAFT, ACTIVE, SUSPENDED, EXPIRED, TERMINATED] }
      responses:
        '200':
          description: Paginated partner agreements and commercial summary counts.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { type: object, description: Paginated agreement list and pagination metadata. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Admin]
      operationId: createPartnerAgreement
      summary: Create a draft commercial agreement for a transport partner
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reference]
              properties:
                reference: { type: string, minLength: 2, maxLength: 100 }
                currency: { type: string, minLength: 3, maxLength: 3, default: NGN }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: string, format: date-time }
                volumeCommitment: { type: object, additionalProperties: true }
                serviceStandards: { type: object, additionalProperties: true }
                custodyClaimsTerms: { type: object, additionalProperties: true }
      responses:
        '201': { description: Draft agreement created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/partner-agreements/{agreementId}:
    get:
      tags: [Admin]
      operationId: getPartnerAgreement
      summary: Get an agreement and its versioned rate-card history
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: agreementId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Agreement detail, partner eligibility and rate-card version summaries.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { type: object, description: Agreement detail and rate-card version summaries. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/partner-agreements/{agreementId}/activate:
    post:
      tags: [Admin]
      operationId: activatePartnerAgreement
      summary: Activate a draft agreement for an active verified partner
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: agreementId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Agreement activated and decision reason audited. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Agreement or partner is not eligible for activation. }
  /admin/partner-agreements/{agreementId}/status:
    patch:
      tags: [Admin]
      operationId: updatePartnerAgreementStatus
      summary: Suspend or terminate an agreement, or mark it expired
      description: Activation must use the dedicated activation endpoint; terminal expired and terminated agreements cannot be changed.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: agreementId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED, EXPIRED, TERMINATED] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Agreement status updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Agreement is terminal or activation checks are required. }
  /admin/partner-agreements/{agreementId}/rate-cards:
    get:
      tags: [Admin]
      operationId: listPartnerRateCards
      summary: List versioned rate cards under an agreement
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: agreementId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - name: page
          in: query
          schema: { type: integer, minimum: 1, default: 1 }
        - name: limit
          in: query
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - name: status
          in: query
          schema: { type: string, enum: [DRAFT, ACTIVE, RETIRED] }
      responses:
        '200':
          description: Paginated version list with rate counts.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { type: object, description: Paginated rate-card version list and pagination metadata. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Admin]
      operationId: createPartnerRateCard
      summary: Create a versioned draft rate card under an agreement
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: agreementId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                currency: { type: string, minLength: 3, maxLength: 3, default: NGN }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: string, format: date-time }
      responses:
        '201': { description: Versioned draft rate card created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Agreement status does not allow rate-card creation. }
  /admin/partner-rate-cards/{rateCardId}:
    get:
      tags: [Admin]
      operationId: getPartnerRateCard
      summary: Get a rate-card version and its route-specific rates
      description: Monetary transport charges are returned as integer minor-unit strings. Published rate-card versions are read-only; create a new version for changes.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: rateCardId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Rate-card detail including route zones and rate constraints.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { type: object, description: Rate-card version and route-rate detail. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/partner-rate-cards/{rateCardId}/rates:
    post:
      tags: [Admin]
      operationId: addPartnerRate
      summary: Add a route-specific transport rate to a draft rate card
      description: Only active service zones and positive integer minor-unit charges are accepted.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: rateCardId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [originServiceZoneId, destinationServiceZoneId, parcelCategory, transportChargeMinor]
              properties:
                originServiceZoneId: { type: string, minLength: 1, maxLength: 128 }
                destinationServiceZoneId: { type: string, minLength: 1, maxLength: 128 }
                serviceType: { $ref: '#/components/schemas/ServiceType', default: PARCEL_DELIVERY }
                parcelCategory: { type: string, minLength: 2, maxLength: 80 }
                minWeightGrams: { type: integer, minimum: 0, default: 0 }
                maxWeightGrams: { type: integer, minimum: 1 }
                maxLengthMm: { type: integer, minimum: 1 }
                maxWidthMm: { type: integer, minimum: 1 }
                maxHeightMm: { type: integer, minimum: 1 }
                transportChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                estimatedTransitMinutes: { type: integer, minimum: 1 }
      responses:
        '201': { description: Route rate added to the draft rate card. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Rate card is not a draft or a route zone is inactive. }
  /admin/partner-rate-cards/{rateCardId}/publish:
    post:
      tags: [Admin]
      operationId: publishPartnerRateCard
      summary: Publish an eligible draft partner rate card
      description: Requires an active, verified transport partner, an active agreement, current effective dates, and at least one active rate. Replaces the agreement's previously active rate card; accepted quote snapshots remain unchanged.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: rateCardId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200':
          description: Rate card published and previous active version retired; retirement and publication reasons are audited.
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: Rate card or its partner agreement is not eligible for publication.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /admin/parcel-bookings/{bookingId}/operational-plan:
    get:
      tags: [Admin]
      operationId: getAdminOperationalTripPlan
      summary: Resolve the operational route plan for a draft parcel booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Backend-resolved route topology and booking context.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [booking, route, packageCount]
                    properties:
                      booking: { type: object }
                      route: { type: object }
                      packageCount: { type: integer, minimum: 0 }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/parcel-bookings/{bookingId}/operational-quotes:
    get:
      tags: [Admin]
      operationId: listAdminOperationalTripQuotes
      summary: List operational quote versions for a parcel booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Operational quote history.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Admin]
      operationId: createAdminOperationalTripQuote
      summary: Issue a booking-specific operational trip quote
      description: Requires a customer charge and execution party for every backend-resolved leg. Platform-managed drivers can be settled manually without registered driver accounts. Driver payout and partner execution cost remain internal.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason, legs]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
                expiresInMinutes: { type: integer, minimum: 5, maximum: 1440, default: 60 }
                legs:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [sequence, type, executionType, customerChargeMinor]
                    properties:
                      sequence: { type: integer, minimum: 1, maximum: 10 }
                      type: { type: string, enum: [LOCAL_PICKUP, INTERSTATE_TRANSPORT, FINAL_MILE, HUB_TRANSFER, DIRECT] }
                      executionType: { type: string, enum: [PLATFORM_MANAGED_DRIVER, PARTNER] }
                      customerChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                      driverPayoutMinor: { $ref: '#/components/schemas/MinorAmount' }
                      payeeName: { type: string, minLength: 2, maxLength: 120 }
                      payeePhone: { type: string, minLength: 7, maxLength: 24 }
                      partnerId: { type: string, minLength: 1, maxLength: 128 }
                      agreementId: { type: string, minLength: 1, maxLength: 128 }
                      executionCostMinor: { $ref: '#/components/schemas/MinorAmount' }
                collectionChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                hubHandlingChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                destinationDeliveryChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                platformChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                otherChargesMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
      responses:
        '201':
          description: Versioned operational quote issued; previous offered versions superseded.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [quote]
                    properties:
                      quote: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/parcel-bookings/{bookingId}/quotes:
    post:
      tags: [Admin]
      operationId: createShipmentQuote
      summary: Issue a versioned quote for a parcel booking
      description: Contracted partner rates are preferred. A manual transport charge must identify an active, verified partner agreement in the booking currency and include an explicit reason. Payment remains disabled.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                partnerRateId: { type: string, minLength: 1, maxLength: 128 }
                partnerAgreementId: { type: string, minLength: 1, maxLength: 128, description: Required with transportChargeMinor when issuing a manual partner quote. }
                transportChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                collectionChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                hubHandlingChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                destinationDeliveryChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                platformChargeMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                otherChargesMinor: { $ref: '#/components/schemas/MinorAmount', default: '0' }
                expiresInMinutes: { type: integer, minimum: 5, maximum: 10080, default: 1440 }
                reason: { type: string, maxLength: 500 }
      responses:
        '201':
          description: Quote created with immutable input and charge snapshots.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [quote]
                    properties:
                      quote: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Booking is terminal or selected partner rate is not currently eligible. }
  /parcel-bookings/{bookingId}/quotes:
    post:
      tags: [Parcel bookings]
      operationId: assessCustomerShipmentQuote
      summary: Assess and issue a route-aware quote for an owned parcel booking
      description: Uses the same platform tariff assessor as integration quotes for LOCAL_DIRECT routes and active verified partner rate cards for END_TO_END routes. HUB_ASSISTED routes fail closed until every operational leg is priced. Missing package weights are never estimated. Driver payout and partner internals are not returned.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: false
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                expiresInMinutes: { type: integer, minimum: 5, maximum: 1440, default: 15 }
      responses:
        '201':
          description: A customer quote was issued and prior offered quotes were superseded.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [assessment, quote]
                    properties:
                      assessment:
                        type: object
                        required: [status, source, routeMode, packageCount, assessedAt]
                        properties:
                          status: { const: QUOTED }
                          source: { type: string, enum: [PLATFORM_ROUTE_RATE, PARTNER_RATE_CARD, PLATFORM_OPERATIONAL_TARIFF] }
                          routeMode: { type: string, enum: [LOCAL_DIRECT, END_TO_END, HUB_ASSISTED] }
                          packageCount: { type: integer, minimum: 1 }
                          estimatedTransitMinutes: { type: [integer, 'null'] }
                          assessedAt: { type: string, format: date-time }
                      quote: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        '200':
          description: Assessment completed but no quote can safely be issued yet, for example missing measurements or missing operational pricing.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [assessment, quote]
                    properties:
                      assessment:
                        type: object
                        required: [status, packageCount, reason, assessedAt]
                        properties:
                          status: { type: string, enum: [REQUIRES_MEASUREMENT, REQUIRES_OPERATIONAL_PRICING, NO_COVERAGE, PRICING_AMBIGUOUS, SERVICE_UNAVAILABLE] }
                          routeMode: { type: [string, 'null'] }
                          packageCount: { type: integer, minimum: 1 }
                          reason: { type: string }
                          assessedAt: { type: string, format: date-time }
                      quote: { type: 'null' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Booking is no longer a draft or has changed during assessment. }
    get:
      tags: [Parcel bookings]
      operationId: listShipmentQuotes
      summary: List quotes for an owned parcel booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Quotes ordered newest version first.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/ShipmentQuoteList' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /parcel-bookings/{bookingId}/quotes/{quoteId}/accept:
    post:
      tags: [Parcel bookings]
      operationId: acceptShipmentQuote
      summary: Accept one unexpired shipment quote for a draft booking
      description: Acceptance revalidates route and commercial terms. The response contains the accepted quote, customer-safe booking summary and delivery plan; internal pricing snapshots and driver payout are not returned. Platform-priced local quotes do not trigger payment. Repeating acceptance replays the result without duplicate delivery legs.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: quoteId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Accepted quote and persisted booking price snapshot; repeated acceptance by the same sender replays the accepted result.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/ShipmentQuoteAcceptance' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409':
          description: Quote expired, already decided, or no longer available; platform tariff or corridor terms may also have changed since issue.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
  /parcel-bookings/{bookingId}/quotes/{quoteId}/reject:
    post:
      tags: [Parcel bookings]
      operationId: rejectShipmentQuote
      summary: Reject an unexpired quote for an owned booking
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: quoteId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 3, maxLength: 500 }
      responses:
        '200':
          description: Quote rejected; repeated rejection replays successfully.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [rejected, replay]
                    properties:
                      rejected: { type: boolean, const: true }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Quote is no longer available. }
  /hub-operations/hubs/{hubPointId}/delivery-legs/{legId}/request-matching:
    post:
      tags: [Hub Operations, Delivery legs]
      operationId: requestHubDelegatedDeliveryLegDriverMatching
      summary: Request local driver offers for a delivery leg originating at an authorized hub
      description: Requires an active hub membership with the administrator-granted canDispatch permission for the exact origin hub. The leg must originate at that hub, the hub must be ACTIVE, and the leg must be a ready local-driver leg. This permission does not grant fare acceptance or booking ownership.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '202': { description: Matching request accepted or replayed. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /delivery-legs/{legId}/request-matching:
    post:
      tags: [Delivery legs]
      operationId: requestDeliveryLegDriverMatching
      summary: Request local driver offers for a ready delivery leg
      description: Only LOCAL_PICKUP and FINAL_MILE legs are eligible. Interstate transport remains a partner-execution responsibility. The booking owner may request matching for an accepted platform-priced customer quote; integration-owned platform shipments retain the admin-only paid-and-released dispatch gate. Fixed-payout offers use the accepted tariff snapshot and expose the payout only to the driver. Offers expose service-zone and hub names, not exact addresses or coordinates.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '202': { description: Matching request accepted or replayed. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409':
          description: Leg is not ready, requires partner execution, or no eligible drivers are available.
          content:
            application/json:
              schema: { $ref: '#/components/schemas/ErrorResponse' }
  /driver/delivery-leg-offers:
    get:
      tags: [Delivery legs]
      operationId: listDriverDeliveryLegOffers
      summary: List available driver offers for ready delivery legs
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      responses:
        '200': { description: Privacy-safe delivery-leg offers. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /driver/delivery-leg-offers/{offerId}/propose-fare:
    post:
      tags: [Delivery legs]
      operationId: proposeDeliveryLegFare
      summary: Propose a fare for a delivery leg
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: offerId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [proposedFareMinor]
              properties:
                vehicleId: { type: string, minLength: 1, maxLength: 128, description: Optional only when the driver has exactly one active verified vehicle; required when multiple are eligible. }
                proposedFareMinor: { $ref: '#/components/schemas/PositiveMinorAmount' }
      responses:
        '200': { description: Fare proposal recorded or replayed. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409':
          description: Offer is no longer available or idempotency key conflicts.
          content:
            application/json:
              schema: { $ref: '#/components/schemas/ErrorResponse' }
  /parcel-bookings/{bookingId}/delivery-legs/{legId}/offers:
    get:
      tags: [Delivery legs]
      operationId: listDeliveryLegFareProposals
      summary: List fare proposals for a booking delivery leg
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Driver fare proposals visible to the booking owner. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /parcel-bookings/{bookingId}/delivery-legs/{legId}/accept-fare:
    post:
      tags: [Delivery legs]
      operationId: acceptDeliveryLegFare
      summary: Accept a driver fare proposal for a delivery leg
      description: Acceptance reserves the driver and records an AWAITING_PAYMENT assignment. Payment remains disabled and no payment is collected by this operation.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: bookingId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [offerId]
              properties:
                offerId: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Fare accepted and driver reserved pending payment approval. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409':
          description: Offer or leg is no longer available, or idempotency key conflicts.
          content:
            application/json:
              schema: { $ref: '#/components/schemas/ErrorResponse' }
  /payments:
    post:
      tags: [Payments]
      operationId: initializePayment
      summary: Initialize payment for an accepted driver fare booking
      description: |
        Planned and disabled until the owner approves implementation. The request
        contains no amount, fee, split destination or provider reference. The server
        computes all amounts and uses a versioned split-routing configuration.
        Partner shipment quotes are not payable through this operation until a
        partner-specific assignment and settlement path is implemented.
      x-implementation-status: planned-disabled
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [bookingType, bookingId]
              properties:
                bookingType:
                  type: string
                  const: PARCEL
                bookingId:
                  type: string
                  minLength: 1
      responses:
        '202':
          description: Payment attempt initialized with provider checkout details.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/PaymentInitialization'
        '400':
          $ref: '#/components/responses/ValidationError'
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
        '404':
          $ref: '#/components/responses/NotFound'
        '409':
          description: No accepted quote, payment already in progress, or booking is not payable.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
        '503':
          description: Payment processing is disabled or provider is unavailable.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'

  /admin/transport-partners/{partnerId}/members:
    get:
      tags: [Partner execution, Admin]
      operationId: listTransportPartnerMembers
      summary: List a transport partner's members for administration
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - name: page
          in: query
          schema: { type: integer, minimum: 1, default: 1 }
        - name: limit
          in: query
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - name: search
          in: query
          schema: { type: string, minLength: 1, maxLength: 160 }
        - name: role
          in: query
          schema: { type: string, enum: [OWNER, OPERATIONS, DISPATCHER] }
        - name: isActive
          in: query
          schema: { type: boolean }
      responses:
        '200': { description: Partner members and pagination metadata. }
        '400': { description: Invalid membership query. }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required. }
        '404': { description: Partner not found. }
    post:
      tags: [Partner execution, Admin]
      operationId: addTransportPartnerMember
      summary: Add or reactivate a transport partner member, or change their partner role
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [userId, reason]
              properties:
                userId: { type: string }
                role: { type: string, enum: [OWNER, OPERATIONS, DISPATCHER], default: OPERATIONS }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { description: Partner membership created or reactivated; an active unchanged membership returns 200. }
        '200': { description: Existing membership already has the requested active role; no mutation is performed. }
        '400': { description: Invalid membership input. }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required. }
        '404': { description: Partner not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/transport-partners/{partnerId}/members/{memberId}:
    patch:
      tags: [Partner execution, Admin]
      operationId: setTransportPartnerMemberStatus
      summary: Update a transport partner member role and/or active status
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: partnerId
          in: path
          required: true
          schema: { type: string }
        - name: memberId
          in: path
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                isActive: { type: boolean }
                role: { type: string, enum: [OWNER, OPERATIONS, DISPATCHER] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Membership role and/or active status updated; unchanged requests return the current membership. }
        '400': { description: Invalid membership input. }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required. }
        '404': { description: Membership not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/delivery-legs/{legId}/request-matching:
    post:
      tags: [Dispatch, Admin]
      operationId: requestPlatformLocalDriverMatching
      summary: Request driver matching for a released platform-priced local shipment
      description: Admin-only dispatch for paid integration shipments with explicit dispatch authorization and a published fixed driver payout. The route and payout snapshot are revalidated by the service.
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: legId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '202': { description: Driver matching request accepted. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required or shipment not released for platform dispatch. }
        '404': { description: Delivery leg not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /driver/delivery-leg-offers/{offerId}/accept-fixed-payout:
    post:
      tags: [Dispatch, Driver]
      operationId: acceptFixedPayoutDeliveryLegOffer
      summary: Accept a platform-fixed driver payout offer
      description: Accepts an eligible driver offer at the exact fixed payout from the accepted platform tariff snapshot. No counter-offer is permitted. For ordinary customer bookings, acceptance reserves the driver and creates an AWAITING_PAYMENT assignment with a 15-minute payment reservation; payment confirmation activates the assignment. Integration-owned shipments retain their existing paid-and-released acceptance behavior. The operation is idempotent.
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: offerId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - name: Idempotency-Key
          in: header
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [vehicleId]
              properties:
                vehicleId: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: >-
            Fixed-payout driver reserved pending customer payment or immediately assigned for an already-paid and released integration shipment. Idempotent replay returns the original result.
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { description: Authentication required. }
        '403': { description: Driver role and eligibility required. }
        '404': { description: Delivery-leg offer not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/delivery-legs/{legId}/platform-managed-status:
    patch:
      tags: [Admin]
      operationId: updatePlatformManagedDeliveryLegStatus
      summary: Record progress for a platform-managed driver leg
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [IN_TRANSIT, COMPLETED, FAILED] }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Platform-managed leg status updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/delivery-legs/{legId}/manual-settlement:
    get:
      tags: [Admin]
      operationId: getManualOperationalDriverSettlement
      summary: Retrieve a platform-managed driver's internal settlement record
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Internal manual settlement details. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/delivery-legs/{legId}/manual-settlement/settle:
    post:
      tags: [Admin]
      operationId: recordManualOperationalDriverSettlement
      summary: Record a manual driver payout after leg completion
      description: This endpoint records an external transfer; it does not initiate a bank payment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: legId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [paymentReference, reason]
              properties:
                paymentReference: { type: string, minLength: 5, maxLength: 128 }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Manual driver settlement recorded as paid. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/delivery-legs/{legId}/execution-readiness:
    get:
      tags: [Delivery legs, Admin]
      operationId: assessDeliveryLegExecutionReadiness
      summary: Assess a delivery leg's executor eligibility and internal execution cost
      description: Read-only Admin assessment of route, package, hub/capacity, partner-rate or driver-payout coverage and eligible executor candidates. The response may include internal execution costs and must not be exposed to customers. It never authorizes dispatch or changes booking/customer pricing.
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: legId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/delivery-legs/{legId}/execution-snapshot:
    post:
      tags: [Delivery legs, Admin]
      operationId: selectDeliveryLegExecutor
      summary: Select and pin a HAT delivery-leg executor and internal execution cost
      description: Reassesses route, package facts, executor eligibility and internal cost in one serializable transaction. Customer tariff amounts are never used as execution costs. The resulting snapshot is immutable.
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: legId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - name: Idempotency-Key
          in: header
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              oneOf:
                - type: object
                  additionalProperties: false
                  required: [executorType, driverProfileId, vehicleId]
                  properties:
                    executorType: { const: PLATFORM_DRIVER }
                    driverProfileId: { type: string }
                    vehicleId: { type: string }
                - type: object
                  additionalProperties: false
                  required: [executorType, partnerId]
                  properties:
                    executorType: { const: TRANSPORT_PARTNER }
                    partnerId: { type: string }
      responses:
        '201': { description: Immutable execution snapshot created and leg made ready for assignment. }
        '200': { description: Idempotent replay of the original executor snapshot. }
        '400': { description: Invalid request or missing idempotency key. }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required. }
        '404': { description: Delivery leg not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/delivery-legs/{legId}/partner-assignment:
    post:
      tags: [Partner execution, Admin]
      operationId: assignDeliveryLegToTransportPartner
      summary: Assign a paid interstate delivery leg to its contracted partner
      description: Uses the accepted partner quote and active agreement as the immutable agreed transport charge. The operation is idempotent.
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: legId
          in: path
          required: true
          schema: { type: string }
        - name: Idempotency-Key
          in: header
          required: true
          schema: { type: string, minLength: 8, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [partnerId]
              properties:
                partnerId: { type: string }
      responses:
        '201': { description: Partner assignment created. }
        '200': { description: Idempotent replay of the original assignment. }
        '400': { description: Invalid request or missing idempotency key. }
        '401': { description: Authentication required. }
        '403': { description: Administrator access required. }
        '404': { description: Delivery leg not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /partner/assignments:
    get:
      tags: [Partner execution]
      operationId: listMyPartnerDeliveryAssignments
      summary: List paginated assignments for the authenticated partner member
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200':
          description: Partner delivery assignments and pagination metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, status, agreedTransportChargeMinor, currency, partner, deliveryLeg]
                          properties:
                            id: { type: string }
                            status: { type: string, enum: [ASSIGNED, ACCEPTED, IN_TRANSIT, COMPLETED, FAILED, CANCELLED] }
                            agreedTransportChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                            currency: { type: string, minLength: 3, maxLength: 3 }
                            assignedAt: { type: string, format: date-time }
                            acceptedAt: { type: [string, 'null'], format: date-time }
                            startedAt: { type: [string, 'null'], format: date-time }
                            completedAt: { type: [string, 'null'], format: date-time }
                            failureReason: { type: [string, 'null'] }
                            partner:
                              type: object
                              required: [id, displayName]
                              properties:
                                id: { type: string }
                                displayName: { type: string }
                            deliveryLeg:
                              type: object
                              required: [id, sequence, type, status, parcelBookingId, parcelBooking, originServiceZone, destinationServiceZone]
                              properties:
                                id: { type: string }
                                sequence: { type: integer, minimum: 1 }
                                type: { type: string, const: INTERSTATE_TRANSPORT }
                                status: { type: string }
                                parcelBookingId: { type: string }
                                parcelBooking:
                                  type: object
                                  required: [id, publicReference, parcelCategory, parcelSize, status]
                                  properties:
                                    id: { type: string }
                                    publicReference: { type: string }
                                    parcelCategory: { type: string }
                                    parcelSize: { type: string }
                                    handlingInstructions: { type: [string, 'null'] }
                                    status: { type: string }
                                originServiceZone:
                                  $ref: '#/components/schemas/PartnerAssignmentServiceZone'
                                destinationServiceZone:
                                  $ref: '#/components/schemas/PartnerAssignmentServiceZone'
                                originHubPoint:
                                  oneOf:
                                    - $ref: '#/components/schemas/PartnerAssignmentHub'
                                    - type: 'null'
                                destinationHubPoint:
                                  oneOf:
                                    - $ref: '#/components/schemas/PartnerAssignmentHub'
                                    - type: 'null'
                      pagination:
                        type: object
                        required: [page, limit, total, totalPages]
                        properties:
                          page: { type: integer, minimum: 1 }
                          limit: { type: integer, minimum: 1, maximum: 100 }
                          total: { type: integer, minimum: 0 }
                          totalPages: { type: integer, minimum: 0 }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Active partner membership required. }
  /partner/assignments/{assignmentId}/accept:
    post:
      tags: [Partner execution]
      operationId: acceptPartnerDeliveryAssignment
      summary: Accept an assigned interstate delivery leg
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: assignmentId
          in: path
          required: true
          schema: { type: string }
      responses:
        '200': { description: Assignment accepted or idempotently replayed. }
        '401': { description: Authentication required. }
        '403': { description: Active partner membership required. }
        '404': { description: Assignment not found. }
        '409': { description: Assignment is not in an acceptable state. }
  /partner/assignments/{assignmentId}/start:
    post:
      tags: [Partner execution]
      operationId: startPartnerDeliveryAssignment
      summary: Mark an accepted partner assignment as in transit
      security:
        - bearerAuth: []
      x-implementation-status: implemented
      parameters:
        - name: assignmentId
          in: path
          required: true
          schema: { type: string }
      responses:
        '200': { description: Assignment started or idempotently replayed. }
        '401': { description: Authentication required. }
        '403': { description: Active partner membership required. }
        '404': { description: Assignment not found. }
        '409': { description: Assignment is not ready to start. }

  /admin/hub-points/{hubPointId}/operators:
    get:
      tags: [Hub points, Admin]
      operationId: listHubPointOperators
      summary: List scoped memberships for a hub point
      description: ADMIN-only. Returns paginated hub operator memberships and limited account contact/status fields.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
        - { name: isActive, in: query, schema: { type: boolean } }
      responses:
        '200': { description: "Hub summary, scoped memberships and pagination metadata." }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub not found. }
    post:
      tags: [Hub points, Admin]
      operationId: addHubPointOperator
      summary: Add or reactivate a verified user as a hub operator
      description: ADMIN-only. Requires an administrative reason. Membership role is scoped to this hub and does not change the user's global account role.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [userId, reason]
              properties:
                userId: { type: string, minLength: 1 }
                role: { type: string, enum: [MANAGER, OPERATOR], default: OPERATOR }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Idempotent replay of an existing active membership. }
        '201': { description: Hub operator membership created or reactivated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub not found. }
        '409': { description: "User is inactive, hub is closed, or the last active manager safeguard would be violated." }
  /admin/hub-points/{hubPointId}/operators/{operatorId}:
    patch:
      tags: [Hub points, Admin]
      operationId: setHubPointOperatorStatus
      summary: Activate or suspend a hub operator membership
      description: ADMIN-only. Requires a reason. Active hubs must retain at least one active manager.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: path, required: true, schema: { type: string } }
        - { name: operatorId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isActive, reason]
              properties:
                isActive: { type: boolean }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Hub operator membership status updated or idempotently replayed. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub operator not found. }
        '409': { description: "Inactive user, closed hub or last active manager safeguard." }
  /admin/hub-points/{hubPointId}/operators/{operatorId}/dispatch-permission:
    patch:
      tags: [Hub points, Admin]
      operationId: setHubPointOperatorDispatchPermission
      summary: Grant or revoke hub-scoped driver dispatch permission
      description: ADMIN-only. Requires a reason. Grants are permitted only for an active hub and an active, email-verified hub membership. Deactivation, role changes and new membership creation clear this permission. Revocation remains available when the hub or membership is inactive.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: operatorId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [canDispatch, reason]
              properties:
                canDispatch: { type: boolean }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Permission updated or idempotently replayed. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub operator membership not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/hub-points/{hubPointId}/operators/{operatorId}/role:
    patch:
      tags: [Hub points, Admin]
      operationId: updateHubPointOperatorRole
      summary: Change a user's role within one hub
      description: ADMIN-only. Requires a reason. This changes only HubOperatorRole for the selected hub; it never changes User.role. An active hub must retain at least one active manager.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: path, required: true, schema: { type: string } }
        - { name: operatorId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [role, reason]
              properties:
                role: { type: string, enum: [MANAGER, OPERATOR] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Hub operator role updated or idempotently replayed. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub operator not found. }
        '409': { description: Closed hub or last active manager safeguard. }
  /driver/hub-handovers:
    post:
      tags: [Delivery legs]
      operationId: initiateDriverHubHandover
      summary: Release a driver assignment into destination hub custody
      description: The authenticated driver profile, assignment, destination hub and booking are derived and validated server-side. The driver must have arrived at the assignment destination; the receiving hub must confirm custody before the driver leg is completed.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [assignmentId, conditionAtRelease]
              properties:
                assignmentId: { type: string }
                conditionAtRelease: { type: string, minLength: 2, maxLength: 500 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '201': { description: Pending handover to the configured destination hub created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Driver assignment not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/hubs/{hubPointId}/operators:
    get:
      tags: [Hub Operations]
      operationId: listManagedHubOperators
      summary: List staff for a hub managed by the authenticated user
      description: Requires an active MANAGER membership on the requested hub. The route is intentionally not guarded by a global user role; authorization is resolved from the hub-scoped membership. Results never include memberships from another hub.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
        - in: query
          name: isActive
          schema: { type: string, enum: ["true", "false"] }
      responses:
        '200': { description: Paginated memberships for the manager's assigned hub. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    post:
      tags: [Hub Operations]
      operationId: addManagedHubStaff
      summary: Add an operator to a hub managed by the authenticated user
      description: Requires an active MANAGER membership on the requested hub. Managers may add OPERATOR memberships only; they cannot assign or modify MANAGER memberships, add themselves, or reactivate a membership previously deactivated by an administrator. The hub must be PENDING or ACTIVE, the target account must be ACTIVE and email-verified, and a reason is required. Global User.role is not changed.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [userId, reason]
              properties:
                userId: { type: string, minLength: 1, maxLength: 128 }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: The target already has an active OPERATOR membership; the existing membership is returned. }
        '201': { description: OPERATOR membership created and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/intakes:
    get:
      tags: [Delivery legs]
      operationId: listHubIntakeInventory
      summary: List parcel intake records for the authenticated hub operator's active hubs
      description: Returns measured weight, optional dimensions, condition and current custody inventory status. Only records for hubs where the user has an active membership are returned.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [RECEIVED, RELEASED, EXCEPTION], default: RECEIVED } }
        - { name: hubPointId, in: query, schema: { type: string }, description: Must be an active hub membership with canDispatch=true for the authenticated user. }
        - { name: cursor, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /hub-operations/handovers:
    get:
      tags: [Delivery legs]
      operationId: listHubOperationsHandovers
      summary: List incoming or outgoing custody handovers for the authenticated hub operator's active hubs
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: direction, in: query, schema: { type: string, enum: [incoming, outgoing], default: incoming } }
        - { name: status, in: query, schema: { type: string, enum: [PENDING_CONFIRMATION, CONFIRMED, REJECTED, CANCELLED, EXPIRED] } }
        - { name: hubPointId, in: query, schema: { type: string }, description: Must be an active hub membership of the authenticated user. }
        - { name: cursor, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Delivery legs]
      operationId: initiateHubCustodyHandover
      summary: Release a parcel from an operated hub to an assigned driver or accepted transport partner
      description: The hub is inferred and verified against the delivery leg origin. Driver recipients must have arrived at pickup; partner recipients must have accepted the assignment. The receiver must confirm custody.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [hubPointId, deliveryLegId, toPartyType, toPartyId, conditionAtRelease]
              properties:
                hubPointId: { type: string }
                deliveryLegId: { type: string }
                toPartyType: { type: string, enum: [DRIVER, TRANSPORT_PARTNER] }
                toPartyId: { type: string }
                conditionAtRelease: { type: string, minLength: 2, maxLength: 500 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '201': { description: Pending hub custody handover created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Delivery leg not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/dispatchable:
    get:
      tags: [Delivery legs]
      operationId: listHubDispatchableLegs
      summary: List paid delivery legs at a hub where the caller has dispatch delegation
      description: Requires an active hub membership with canDispatch=true for each returned hub. Returns only legs with an active parcel intake and an eligible recipient. Unresolved blocking hub exceptions prevent release.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: hubPointId, in: query, schema: { type: string }, description: Must be an active hub membership of the authenticated user. }
        - { name: cursor, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /hub-operations/handovers/{handoverId}/decision:
    post:
      tags: [Delivery legs]
      operationId: decideHubCustodyHandover
      summary: Confirm or reject an incoming custody handover addressed to an operated hub
      description: The receiving hub membership is validated by the custody service. A successful hub intake requires measured weight in grams; dimensions are required when the hub has a configured volume limit. Configured parcel type, parcel count, weight and volume capacities are enforced transactionally. A rejection creates a high-priority FAILED_HANDOVER case transactionally.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: handoverId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                conditionAtReceipt: { type: string, minLength: 2, maxLength: 500 }\n                weightGrams: { type: integer, minimum: 1, maximum: 100000000, description: Required when the receiving party is a hub. }\n                lengthMm: { type: integer, minimum: 1, maximum: 1000000 }\n                widthMm: { type: integer, minimum: 1, maximum: 1000000 }\n                heightMm: { type: integer, minimum: 1, maximum: 1000000 }
                rejectReason: { type: string, minLength: 3, maxLength: 1000 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '200': { description: Incoming custody confirmed or rejected. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Handover not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/cases:
    post:
      tags: [Delivery legs]
      operationId: reportHubOperationalException
      summary: Report a shipment exception at an operated hub
      description: The hub membership and hub-to-delivery-leg relationship are verified server-side. The report creates an OPEN operational case and an audit event.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [hubPointId, deliveryLegId, type, title, description]
              properties:
                hubPointId: { type: string }
                deliveryLegId: { type: string }
                type: { type: string, enum: [DAMAGED_PARCEL, MISSING_PARCEL, FAILED_DELIVERY, ROUTE_DISRUPTION, OTHER] }
                priority: { type: string, enum: [LOW, NORMAL, HIGH, CRITICAL], default: NORMAL }
                title: { type: string, minLength: 3, maxLength: 160 }
                description: { type: string, minLength: 5, maxLength: 2000 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '201': { description: Operational exception case created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub or delivery leg not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /custody/handovers/mine:
    get:
      tags: [Delivery legs]
      operationId: listMyCustodyHandovers
      summary: List custody handovers associated with the authenticated user's parties
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /custody/handovers:
    post:
      tags: [Delivery legs]
      operationId: initiateCustodyHandover
      summary: Initiate a custody transfer for a paid delivery leg
      description: The authenticated releasing party creates a pending handover. Custody is not transferred until the authenticated receiving party confirms. Recipient-party confirmation is intentionally unavailable until recipient identity verification is implemented.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [parcelBookingId, deliveryLegId, fromPartyType, fromPartyId, toPartyType, toPartyId, conditionAtRelease]
              properties:
                parcelBookingId: { type: string }
                deliveryLegId: { type: string }
                hubPointId: { type: string }
                fromPartyType: { type: string, enum: [SENDER, DRIVER, HUB, TRANSPORT_PARTNER] }
                fromPartyId: { type: string }
                toPartyType: { type: string, enum: [SENDER, DRIVER, HUB, TRANSPORT_PARTNER] }
                toPartyId: { type: string }
                conditionAtRelease: { type: string, minLength: 2, maxLength: 500 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '201': { description: Pending custody handover created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Delivery leg or booking not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /custody/handovers/{handoverId}/decision:
    post:
      tags: [Delivery legs]
      operationId: decideCustodyHandover
      summary: Confirm or reject a pending custody handover as the receiving party
      description: A rejection creates a high-priority FAILED_HANDOVER operational case in the same database transaction. A hub receipt may include an explicit decision for every ParcelBookingPackage on the booking; package-bearing bookings cannot be received without complete accepted/rejected attribution. Legacy bookings without package records remain operationally receivable but have no package earning evidence.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: handoverId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                conditionAtReceipt: { type: string, minLength: 2, maxLength: 500 }
                weightGrams: { type: integer, minimum: 1, maximum: 100000000 }
                lengthMm: { type: integer, minimum: 1, maximum: 1000000 }
                widthMm: { type: integer, minimum: 1, maximum: 1000000 }
                heightMm: { type: integer, minimum: 1, maximum: 1000000 }
                packageDecisions:
                  type: array
                  minItems: 1
                  maxItems: 100
                  description: Required when the booking has declared package records. Every package must appear exactly once; only ACCEPTED decisions can support a receiving entitlement. Rejected packages require a reason.
                  items:
                    type: object
                    additionalProperties: false
                    required: [packageId, decision]
                    properties:
                      packageId: { type: string, minLength: 1, maxLength: 128 }
                      decision: { type: string, enum: [ACCEPTED, REJECTED] }
                      rejectionReason: { type: string, minLength: 3, maxLength: 1000 }
                rejectReason: { type: string, minLength: 3, maxLength: 1000 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '200': { description: Handover confirmed or rejected; rejection includes the created operational case. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Handover not found. }
        '409': { $ref: '#/components/responses/Conflict' }


  /admin/custody-handovers:
    get:
      tags: [Admin]
      operationId: listAdminCustodyHandovers
      summary: List custody handovers across the platform for operational oversight
      description: ADMIN-only read queue. Returns party types and operational condition summaries but excludes evidence URIs and party account contact details.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [PENDING_CONFIRMATION, CONFIRMED, REJECTED, CANCELLED, EXPIRED] } }
        - { name: hubPointId, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: q, in: query, description: Booking public reference search (2–64 characters)., schema: { type: string, minLength: 2, maxLength: 64 } }
        - { name: cursor, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/assignments/hub-recoveries:
    get:
      tags: [Admin]
      operationId: listAdminDriverAssignmentHubRecoveries
      summary: List safety-held driver assignment recoveries awaiting or completing hub receipt
      description: ADMIN-only operational queue. Lists the selected hub, source assignment, parcel reference and linked safety incident.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [PENDING_RECEIPT, CONFIRMED, CANCELLED] } }
        - { name: hubPointId, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: cursor, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /hub-operations/hub-recoveries:
    get:
      tags: [Hub operations]
      operationId: listHubOperatorPendingRecoveries
      summary: List pending hub-recovery receipts for the authenticated operator's active hubs
      description: Returns only PENDING_RECEIPT recoveries assigned to hubs where the authenticated user has an active membership. It does not expose recoveries assigned to other hubs.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: cursor, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /admin/assignments/{assignmentId}/hub-recoveries:
    post:
      tags: [Admin]
      operationId: authorizeDriverAssignmentHubRecovery
      summary: Authorize a safety-held parcel assignment to be recovered into a hub
      description: Requires an active safety incident and an assignment already in physical custody. The selected active hub must be in either service zone of the source leg. Authorization does not assert physical receipt or change assignment/booking/leg state.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: assignmentId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [hubPointId, reason]
              properties:
                hubPointId: { type: string, minLength: 1, maxLength: 128 }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/hub-recoveries/{recoveryId}/cancel:
    post:
      tags: [Admin]
      operationId: cancelDriverAssignmentHubRecovery
      summary: Cancel an authorized hub recovery before physical receipt
      description: Cancelling authorization does not release or clear the source assignment safety hold.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: recoveryId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/hub-recoveries/{recoveryId}/receive:
    post:
      tags: [Delivery legs]
      operationId: confirmDriverAssignmentHubRecoveryReceipt
      summary: Confirm physical receipt of a safety-held parcel at the authorized hub
      description: Requires an active hub operator membership. Revalidates the safety hold, hub eligibility, parcel type and hub capacity transactionally. Receipt creates a HubIntakeRecord and retires the source assignment under payout review, but does not complete the delivery leg or booking.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: recoveryId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [conditionAtReceipt, weightGrams]
              properties:
                conditionAtReceipt: { type: string, minLength: 2, maxLength: 500 }
                weightGrams: { type: integer, minimum: 1, maximum: 100000000 }
                lengthMm: { type: integer, minimum: 1, maximum: 1000000 }
                widthMm: { type: integer, minimum: 1, maximum: 1000000 }
                heightMm: { type: integer, minimum: 1, maximum: 1000000 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
                      capturedAt: { type: string, format: date-time }
                      note: { type: string, maxLength: 300 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/hub-intakes/{intakeRecordId}/disposition:
    post:
      tags: [Admin]
      operationId: setRecoveredHubIntakeDisposition
      summary: Hold a safety-recovered parcel or approve its remaining route
      description: ADMIN-only. A continuation decision creates a new delivery leg from the recovery hub and marks the superseded source leg failed. The new leg remains PLANNED after approval; route-specific pricing and activation are a separate gate. Physical hub release still requires the existing two-party custody handover on that exact next leg. D1 hub intake is never treated as delivery completion.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: intakeRecordId, in: path, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [decision, reason]
              properties:
                decision: { type: string, enum: [HOLD_FOR_INVESTIGATION, CONTINUE_DELIVERY] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
                destinationServiceZoneId: { type: string, minLength: 1, maxLength: 128, description: Required for CONTINUE_DELIVERY. }
                destinationHubPointId: { type: string, minLength: 1, maxLength: 128, description: Optional for same-state final-mile delivery; otherwise identifies the next receiving hub. }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/hub-intakes:
    get:
      tags: [Admin]
      operationId: listAdminHubIntakes
      summary: List hub intake records across the platform for operational oversight
      description: ADMIN-only read queue. Returns parcel condition and dimensions but excludes evidence URIs and customer contact details.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [RECEIVED, RELEASED, EXCEPTION] } }
        - { name: hubPointId, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: q, in: query, description: Booking public reference search (2–64 characters)., schema: { type: string, minLength: 2, maxLength: 64 } }
        - { name: cursor, in: query, schema: { type: string, minLength: 1, maxLength: 128 } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }

  /admin/operations/overview:
    get:
      tags: [Admin]
      operationId: getAdminOperationsOverview
      summary: Get aggregate operational metrics for the operations control centre
      description: Returns aggregate counts only. Customer contact details, shipment addresses, evidence and payment details are not included. ADMIN access is required.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/operational-cases:
    get:
      tags: [Admin]
      operationId: listOperationalCases
      summary: List operational exceptions for admin triage
      description: Search by public reference, title or description. Filter by status, type, priority, assignee, unassigned state and creation date range. The response omits evidence JSON.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [OPEN, TRIAGED, IN_PROGRESS, RESOLVED, CLOSED] } }
        - { name: type, in: query, schema: { type: string, enum: [FAILED_HANDOVER, DAMAGED_PARCEL, MISSING_PARCEL, FAILED_DELIVERY, PARTNER_DELAY, ROUTE_DISRUPTION, PRICING_EXCEPTION, CUSTOMER_DISPUTE, OTHER] } }
        - { name: priority, in: query, schema: { type: string, enum: [LOW, NORMAL, HIGH, CRITICAL] } }
        - { name: q, in: query, description: 'Case public reference, title or description search (2–120 characters).', schema: { type: string, minLength: 2, maxLength: 120 } }
        - { name: assignedToUserId, in: query, schema: { type: string } }
        - { name: unassignedOnly, in: query, schema: { type: boolean } }
        - { name: createdFrom, in: query, schema: { type: string, format: date-time } }
        - { name: createdTo, in: query, schema: { type: string, format: date-time } }
        - { name: cursor, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 25 } }
      responses:
        '200':
          description: Cursor-paginated operational case summaries. Evidence JSON is excluded.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, nextCursor]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, publicReference, type, status, priority, title, description, createdAt]
                          properties:
                            id: { type: string }
                            publicReference: { type: string }
                            type: { type: string }
                            status: { type: string, enum: [OPEN, TRIAGED, IN_PROGRESS, RESOLVED, CLOSED] }
                            priority: { type: string, enum: [LOW, NORMAL, HIGH, CRITICAL] }
                            title: { type: string }
                            description: { type: string }
                            resolution: { type: [string, 'null'] }
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
                            assignedTo: { type: [object, 'null'] }
                            reportedBy: { type: object }
                          additionalProperties: true
                      nextCursor: { type: [string, 'null'] }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/operational-cases/{caseId}:
    patch:
      tags: [Admin]
      operationId: updateOperationalCase
      summary: Triage, assign, prioritize, resolve or close an operational case
      description: Case transitions are enforced as OPEN to TRIAGED to IN_PROGRESS to RESOLVED to CLOSED. A resolution summary is mandatory before resolution. Assignees must be active, verified ADMIN or SUPPORT users.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: caseId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              minProperties: 1
              properties:
                status: { type: string, enum: [OPEN, TRIAGED, IN_PROGRESS, RESOLVED, CLOSED] }
                priority: { type: string, enum: [LOW, NORMAL, HIGH, CRITICAL] }
                assignedToUserId: { type: string, nullable: true }
                resolution: { type: string, minLength: 3, maxLength: 2000 }
      responses:
        '200': { description: Operational case updated and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Operational case not found. }
        '409': { $ref: '#/components/responses/Conflict' }

  /partner/payables:
    get:
      tags: [Partner settlement]
      operationId: listMyPartnerPayables
      summary: List payables for the authenticated user's active verified partners
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [PENDING_APPROVAL, APPROVED, IN_BATCH, RECONCILED, DISPUTED, VOIDED] } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 50 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/partner-payables:
    get:
      tags: [Admin]
      operationId: listPartnerPayables
      summary: List partner payables for review
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [PENDING_APPROVAL, APPROVED, IN_BATCH, RECONCILED, DISPUTED, VOIDED] } }
        - { name: partnerId, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 50 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/partner-payables/{payableId}/approve:
    patch:
      tags: [Admin]
      operationId: approvePartnerPayable
      summary: Approve an internally generated partner payable
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: payableId, in: path, required: true, schema: { type: string } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Payable not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/partner-payables/{payableId}/adjustments:
    post:
      tags: [Admin]
      operationId: createPartnerPayableAdjustment
      summary: Request an immutable payable adjustment
      description: A different administrator must approve the adjustment. Payables already in a settlement batch or reconciled cannot be adjusted.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: payableId, in: path, required: true, schema: { type: string } }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [type, amountMinor, reason]
              properties:
                type: { type: string, enum: [INCREASE, DECREASE, REVERSAL] }
                amountMinor: { type: string, minLength: 1, maxLength: 18, description: Positive integer minor units. }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/partner-payable-adjustments/{adjustmentId}/approve:
    patch:
      tags: [Admin]
      operationId: approvePartnerPayableAdjustment
      summary: Approve and apply a payable adjustment
      description: The approving administrator must differ from the administrator who created the adjustment.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: adjustmentId, in: path, required: true, schema: { type: string } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Adjustment not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/transport-partners/{partnerId}/settlement-batches:
    post:
      tags: [Partner settlement]
      operationId: createPartnerSettlementBatch
      summary: Create a draft settlement batch from approved unbatched payables
      description: The API derives batch totals and line-item amounts from approved payable records. Client-supplied totals are not accepted.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: partnerId, in: path, required: true, schema: { type: string } }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [periodStart, periodEnd]
              properties:
                periodStart: { type: string, format: date-time }
                periodEnd: { type: string, format: date-time }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/partner-settlement-batches:
    get:
      tags: [Partner settlement]
      operationId: listPartnerSettlementBatches
      summary: List partner settlement batches and reconciliation history
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [DRAFT, APPROVED, RECONCILIATION_REQUIRED, RECONCILED, VOIDED] } }
        - { name: partnerId, in: query, schema: { type: string } }
        - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 50 } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/partner-settlement-batches/{batchId}/approve:
    patch:
      tags: [Partner settlement]
      operationId: approvePartnerSettlementBatch
      summary: Approve a draft partner settlement batch
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: batchId, in: path, required: true, schema: { type: string } }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Batch not found. }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/partner-settlement-batches/{batchId}/reconcile:
    post:
      tags: [Partner settlement]
      operationId: reconcilePartnerSettlementBatch
      summary: Record an evidence-backed settlement reconciliation result
      description: MATCHED requires the exact expected batch amount and an external statement or transfer reference. VARIANCE and DISPUTED outcomes keep payables disputed. This records internal reconciliation only; it does not initiate or confirm a provider payout.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: batchId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [outcome, actualAmountMinor]
              properties:
                outcome: { type: string, enum: [MATCHED, VARIANCE, DISPUTED] }
                actualAmountMinor: { type: string, minLength: 1, maxLength: 18 }
                externalReference: { type: string, minLength: 3, maxLength: 200 }
                evidence:
                  type: array
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [uri]
                    properties:
                      uri: { type: string, format: uri, maxLength: 2048 }
                      type: { type: string, enum: [IMAGE, DOCUMENT], default: DOCUMENT }
                      note: { type: string, maxLength: 300 }
                note: { type: string, maxLength: 1000 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Batch not found. }
        '409': { $ref: '#/components/responses/Conflict' }

  /admin/users/{userId}/phone-verification:
    patch:
      tags: [Admin]
      operationId: setUserPhoneVerification
      summary: Record or revoke an administrator-reviewed user phone verification
      description: This endpoint records an off-platform verification result such as a callback or in-person check. It does not send an SMS or generate an OTP.
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - { name: userId, in: path, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [verified, verificationMethod, reason]
              properties:
                verified: { type: boolean }
                verificationMethod: { type: string, enum: [CALLBACK, IN_PERSON, DOCUMENT_REVIEW, ADMIN_REVOCATION] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: User not found. }
        '409': { $ref: '#/components/responses/Conflict' }

  /auth/sessions/refresh:
    post:
      tags: [Authentication]
      operationId: refreshAuthSessionCompatibility
      summary: Retired JSON refresh-token compatibility endpoint
      description: This endpoint no longer accepts JSON refresh tokens and returns 410. Use POST /auth/refresh with the HttpOnly refresh cookie.
      deprecated: true
      x-implementation-status: implemented
      security: []
      responses:
        '410': { description: Endpoint retired; use the canonical HttpOnly-cookie refresh route. }
  /auth/sessions/revoke:
    post:
      tags: [Authentication]
      operationId: revokeRefreshToken
      summary: Revoke a refresh token
      x-implementation-status: implemented
      security: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [refreshToken]
              properties:
                refreshToken: { type: string, pattern: '^[a-fA-F0-9]{64}$' }
      responses:
        '200': { description: Refresh token revoked. }
        '400': { $ref: '#/components/responses/ValidationError' }
  /auth/sessions/revoke-all:
    post:
      tags: [Authentication]
      operationId: revokeAllRefreshTokens
      summary: Revoke all refresh tokens for the authenticated account
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: All refresh tokens revoked. }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /cancellations/mine:
    get:
      tags: [Cancellations]
      operationId: listMyCancellationHistory
      summary: List the authenticated customer's cancellation history and refund review state
      description: Returns only cancellation events initiated by the authenticated customer. Related refund records are restricted to requests made by that same customer.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: cursor
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        '200': { description: Paginated cancellation history with related refund status. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
  /cancellations:
    post:
      tags: [Cancellations]
      operationId: requestBookingCancellation
      summary: Cancel an eligible booking or submit a post-payment cancellation request
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [bookingType, bookingId, reason]
              properties:
                bookingType: { type: string, enum: [PARCEL, RIDE] }
                bookingId: { type: string, minLength: 1, maxLength: 128 }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Cancellation applied or routed for review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/Conflict' }
  /finance/refund-requests:
    post:
      tags: [Finance]
      operationId: requestFinanceRefund
      summary: Request a refund for an eligible payment attempt
      description: CUSTOMER only. The payment attempt must belong to the customer and be successfully captured. The requested amount cannot exceed the remaining refundable balance. An Idempotency-Key is required.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/RefundRequest'
      responses:
        '200': { description: Existing refund request returned for an idempotent replay. }
        '201': { description: Refund request recorded for administrator review. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /finance/admin/refunds:
    get:
      tags: [Finance]
      operationId: listFinanceRefunds
      summary: List refund requests for admin and support review
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: Refund requests with minor-unit amounts serialized as strings. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /finance/admin/refunds/{refundId}:
    patch:
      tags: [Finance]
      operationId: reviewFinanceRefund
      summary: Approve or reject a refund request
      description: ADMIN only. Rejection is audited. Approval submits a provider refund only when REFUNDS_ENABLED is explicitly enabled.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: refundId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/RefundReview'
      responses:
        '200': { description: Refund review recorded. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
        '503': { description: Provider refund processing is disabled or provider outcome is uncertain. }
  /finance/admin/refunds/{refundId}/reconcile:
    post:
      tags: [Finance]
      operationId: reconcileFinanceRefund
      summary: Reconcile a refund with Paystack without resubmitting it
      description: ADMIN only. Uses the unique merchant-note submission token to find an ambiguous provider request, then fetches the provider refund details. No new refund is created.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - name: refundId
          in: path
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Provider status reconciled or no provider match found; no resubmission is performed. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
        '503': { description: Paystack reconciliation is temporarily unavailable. }
  /finance/admin/reconciliation:
    get:
      tags: [Finance]
      operationId: listFinanceReconciliation
      summary: List financial reconciliation exceptions
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200': { description: Reconciliation records. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }

  /driver/assignments/mine:
    get:
      tags: [Assignments]
      operationId: listMyDriverAssignments
      summary: List the authenticated driver's active assignments
      description: Returns only the caller's non-terminal assignments. Completed, cancelled and failed assignments are excluded.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200':
          description: Successful response.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/DriverAssignmentSearchResult'
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /partner/memberships/mine:
    get:
      tags: [Partner execution]
      operationId: listMyPartnerMemberships
      summary: List the authenticated user's transport-partner memberships
      description: Includes active and inactive memberships and safe partner summaries.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Successful response.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/PartnerMembershipList'
        '401': { $ref: '#/components/responses/Unauthorized' }
  /hub-operator/memberships/mine:
    get:
      tags: [Custody]
      operationId: listMyHubOperatorMemberships
      summary: List the authenticated user's hub-operator memberships
      description: Includes active and inactive memberships and safe hub summaries.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Successful response.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/HubMembershipList'
        '401': { $ref: '#/components/responses/Unauthorized' }
  /admin/users:
    get:
      tags: [Admin]
      operationId: searchAdminUsers
      summary: List and search the administrative user directory
      description: Admin-only user directory. The search parameter is canonical; q remains a deprecated compatibility alias. Returns safe identity, role, account and verification fields; never returns credentials or authentication tokens.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: q
          schema: { type: string, minLength: 2, maxLength: 120 }
        - in: query
          name: role
          schema: { type: string, enum: [CUSTOMER, DRIVER, ADMIN, SUPPORT, PARTNER_OPERATOR, HUB_OPERATOR] }
        - in: query
          name: status
          schema: { type: string, enum: [PENDING, ACTIVE, SUSPENDED, CLOSED] }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200':
          description: Successful response.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/AdminUserSearchResult'
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /admin/users/{userId}/status:
    patch:
      tags: [Admin]
      operationId: updateAdminUserAccountStatus
      summary: Suspend or reactivate a non-admin user account
      description: ADMIN-only. Self-modification and modification of ADMIN accounts are blocked. Suspension revokes all unexpired sessions in the same transaction. Reactivation requires a previously suspended, email-verified account. A reason is mandatory.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: userId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED] }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: Account status updated; suspension also revokes active sessions.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [user, replay, revokedCount]
                    properties:
                      user: { type: object }
                      replay: { type: boolean }
                      revokedCount: { type: integer, minimum: 0 }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: User not found. }
        '409': { description: Invalid account status transition or protected administrator account. }
  /admin/users/{userId}/sessions/revoke-all:
    post:
      tags: [Admin]
      operationId: revokeAdminUserSessions
      summary: Revoke all active sessions for a non-admin user
      description: ADMIN-only. Cannot target the acting administrator or another ADMIN account. A reason is mandatory. Does not change account status.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: userId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: Active sessions revoked.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [revokedCount]
                    properties:
                      revokedCount: { type: integer, minimum: 0 }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: User not found. }
        '409': { description: Self-session revocation or protected administrator account. }
  /admin/quotes:
    get:
      tags: [Admin]
      operationId: listAdminShipmentQuotes
      summary: List shipment quotes across bookings
      description: Admin and support operational queue with optional status, partner and booking filters.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: status
          schema: { type: string, enum: [OFFERED, ACCEPTED, REJECTED, EXPIRED, SUPERSEDED] }
        - in: query
          name: partnerId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: bookingId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200':
          description: Successful response.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    $ref: '#/components/schemas/AdminQuoteSearchResult'
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }

  /health/live:
    get:
      tags: [Health]
      operationId: getLiveness
      summary: Check API process liveness
      description: Liveness is independent of database availability and is safe for orchestrator probes.
      x-implementation-status: implemented
      security: []
      responses:
        '200':
          description: API process is alive.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/HealthResponse'
  /geography/admin/countries:
    get:
      tags: [Geography administration]
      operationId: listCountriesAdmin
      summary: List countries for geography administration
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Country reference records.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/CountryResource' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Geography administration]
      operationId: createCountryAdmin
      summary: Create a country reference record
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [code, name]
              properties:
                code: { type: string, minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '201':
          description: Country created.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [country]
                    properties:
                      country: { $ref: '#/components/schemas/CountryResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /geography/admin/countries/{id}:
    patch:
      tags: [Geography administration]
      operationId: updateCountryAdmin
      summary: Update a country reference record
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              minProperties: 1
              properties:
                code: { type: string, minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '200':
          description: Country updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [country]
                    properties:
                      country: { $ref: '#/components/schemas/CountryResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
  /geography/admin/countries/{id}/status:
    patch:
      tags: [Geography administration]
      operationId: setCountryActive
      summary: Activate or deactivate a country
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isActive]
              properties: { isActive: { type: boolean } }
      responses:
        '200':
          description: Country status updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [country]
                    properties:
                      country: { $ref: '#/components/schemas/CountryResource' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /geography/admin/states:
    get:
      tags: [Geography administration]
      operationId: listStatesAdmin
      summary: List state reference records
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: countryId
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: State reference records.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/StateResource' }
    post:
      tags: [Geography administration]
      operationId: createStateAdmin
      summary: Create a state reference record
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [countryId, code, name]
              properties:
                countryId: { type: string, minLength: 1, maxLength: 128 }
                code: { type: string, minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '201':
          description: State created.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [state]
                    properties:
                      state: { $ref: '#/components/schemas/StateResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /geography/admin/states/{id}:
    patch:
      tags: [Geography administration]
      operationId: updateStateAdmin
      summary: Update a state reference record
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              minProperties: 1
              properties:
                code: { type: string, minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '200':
          description: State updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [state]
                    properties:
                      state: { $ref: '#/components/schemas/StateResource' }
        '404': { $ref: '#/components/responses/NotFound' }
  /geography/admin/states/{id}/status:
    patch:
      tags: [Geography administration]
      operationId: setStateActive
      summary: Activate or deactivate a state
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isActive]
              properties: { isActive: { type: boolean } }
      responses:
        '200':
          description: State status updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [state]
                    properties:
                      state: { $ref: '#/components/schemas/StateResource' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /geography/admin/lgas:
    get:
      tags: [Geography administration]
      operationId: listLgasAdmin
      summary: List local government areas
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: stateId
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: LGA reference records.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/LgaResource' }
    post:
      tags: [Geography administration]
      operationId: createLgaAdmin
      summary: Create a local government area
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [stateId, name]
              properties:
                stateId: { type: string, minLength: 1, maxLength: 128 }
                code: { type: [string, 'null'], minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '201':
          description: LGA created.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [lga]
                    properties:
                      lga: { $ref: '#/components/schemas/LgaResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /geography/admin/lgas/{id}/reference-boundary:
    get:
      tags: [Geography administration]
      operationId: getLgaReferenceBoundaryAdmin
      summary: Retrieve an LGA administrative outline for service-area editing
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      responses:
        '200':
          description: Administrative outline lookup result. The outline is a guide and is not an operational service boundary.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [available, lga]
                    properties:
                      available: { type: boolean }
                      reason: { type: string }
                      lga:
                        type: object
                        required: [id, name, stateName]
                        properties:
                          id: { type: string }
                          name: { type: string }
                          stateName: { type: string }
                      geometry: { type: object, additionalProperties: true }
                      source:
                        type: object
                        properties:
                          name: { type: string }
                          version: { type: string }
                          attribution: { type: string }
                          license: { type: string }
                          retrievedAt: { type: string, format: date-time }
        '404': { $ref: '#/components/responses/NotFound' }
  /geography/admin/lgas/{id}:
    patch:
      tags: [Geography administration]
      operationId: updateLgaAdmin
      summary: Update a local government area
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              minProperties: 1
              properties:
                code: { type: [string, 'null'], minLength: 2, maxLength: 12, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
      responses:
        '200':
          description: LGA updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [lga]
                    properties:
                      lga: { $ref: '#/components/schemas/LgaResource' }
        '404': { $ref: '#/components/responses/NotFound' }
    delete:
      tags: [Geography administration]
      operationId: deleteLgaAdmin
      summary: Delete an unused local government area
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: id, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      responses:
        '204': { description: LGA deleted. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /service-zones/admin/route-pricing-options:
    get:
      tags: [Service zones]
      operationId: listAdminRoutePricingZoneOptions
      summary: List service zones eligible for direct-route tariff setup
      description: Returns Nigeria service zones for admin route-pricing selectors. Valid inactive zones can be used for draft tariffs only; route availability requires active zones with effective parcel-delivery availability.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Admin route-pricing zone options and eligibility flags.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, code, name, isActive, state, geographyActive, boundary, parcelAvailabilityEffective, draftEligible, routeAvailabilityEligible]
                          properties:
                            id: { type: string }
                            code: { type: string }
                            name: { type: string }
                            isActive: { type: boolean }
                            state: { type: object, additionalProperties: true }
                            geographyActive: { type: boolean }
                            boundary: { type: object, additionalProperties: true }
                            parcelAvailabilityEffective: { type: boolean }
                            draftEligible: { type: boolean }
                            routeAvailabilityEligible: { type: boolean }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /service-zones/admin/diagnostics/canonical-boundaries:
    get:
      tags: [Service zones]
      operationId: getCanonicalBoundaryDiagnostics
      summary: Inspect canonical administrative boundary dataset and service-zone mappings
      description: Admin-only, read-only diagnostic summary of the latest GRID3 boundary dataset, feature and mapping review counts, and relevant Delxy/Emerson service-zone geography and parcel availability. This endpoint does not mutate boundary data, approve mappings, or establish service coverage.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Canonical boundary dataset inventory and relevant service-zone diagnostics.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [expectedCanonicalSnapshotKey, datasets, latestDatasetInventory, relevantZones]
                    properties:
                      expectedCanonicalSnapshotKey: { type: string }
                      datasets:
                        type: array
                        items:
                          type: object
                          required: [id, sourceKey, sourceVersion, verificationStatus, hasVerificationReportChecksum, verificationRevision, createdAt, updatedAt]
                          properties:
                            id: { type: string }
                            sourceKey: { type: string }
                            sourceVersion: { type: string }
                            verificationStatus: { type: string }
                            verifiedAt: { type: [string, 'null'], format: date-time }
                            hasVerificationReportChecksum: { type: boolean }
                            verificationRevision: { type: integer }
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
                      latestDatasetInventory:
                        oneOf:
                          - type: 'null'
                          - type: object
                            required: [featureCount, featureCountsByLevel, featureValidationCounts, stateMappingCount, stateMappingReviewCounts, stateMappingSnapshotKeys, lgaMappingCount, lgaMappingReviewCounts, lgaMappingSnapshotKeys]
                            properties:
                              featureCount: { type: integer }
                              featureCountsByLevel: { type: object, additionalProperties: { type: integer } }
                              featureValidationCounts: { type: object, additionalProperties: { type: integer } }
                              stateMappingCount: { type: integer }
                              stateMappingReviewCounts: { type: object, additionalProperties: { type: integer } }
                              stateMappingSnapshotKeys: { type: array, items: { type: string } }
                              lgaMappingCount: { type: integer }
                              lgaMappingReviewCounts: { type: object, additionalProperties: { type: integer } }
                              lgaMappingSnapshotKeys: { type: array, items: { type: string } }
                      relevantZones:
                        type: array
                        items:
                          type: object
                          required: [id, code, name, isActive, state, lga, hasLgaAssignment, parcelAvailability]
                          properties:
                            id: { type: string }
                            code: { type: [string, 'null'] }
                            name: { type: string }
                            isActive: { type: boolean }
                            state: { type: object, additionalProperties: true }
                            lga: { oneOf: [{ type: 'null' }, { type: object, additionalProperties: true }] }
                            hasLgaAssignment: { type: boolean }
                            parcelAvailability:
                              type: array
                              items:
                                type: object
                                required: [isEnabled]
                                properties:
                                  isEnabled: { type: boolean }
                                  startsAt: { type: [string, 'null'], format: date-time }
                                  endsAt: { type: [string, 'null'], format: date-time }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /service-zones/admin/readiness:
    get:
      tags: [Service zones]
      operationId: getServiceZoneReadinessAdmin
      summary: Audit service-zone readiness and active boundary overlaps
      description: Reports booking blockers for each zone, configured driver-coverage counts, and active zone boundary overlaps. An overlap is blocking for the requested service only when both zones currently have effective availability.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: serviceType
          schema:
            $ref: '#/components/schemas/ServiceType'
            default: PARCEL_DELIVERY
      responses:
        '200':
          description: Readiness assessment; this is diagnostic and does not activate or mutate zones.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [serviceType, assessedAt, summary, zones, overlapWarnings]
                    properties:
                      serviceType: { $ref: '#/components/schemas/ServiceType' }
                      assessedAt: { type: string, format: date-time }
                      summary:
                        type: object
                        required: [totalZones, bookingReadyZones, blockedZones, zonesWithoutDispatchCoverage, activeBoundaryOverlapCount]
                        properties:
                          totalZones: { type: integer, minimum: 0 }
                          bookingReadyZones: { type: integer, minimum: 0 }
                          blockedZones: { type: integer, minimum: 0 }
                          zonesWithoutDispatchCoverage: { type: integer, minimum: 0 }
                          activeBoundaryOverlapCount: { type: integer, minimum: 0 }
                      zones:
                        type: array
                        items:
                          type: object
                          required: [id, code, name, isActive, geographyActive, boundary, availability, pricingConfigured, enabledDriverCoverageCount, bookingReady, zoneActivationReady, corridorPricingRequired, corridorPricingConfigured, dispatchCoverageConfigured, blockers]
                          properties:
                            id: { type: string }
                            code: { type: string }
                            name: { type: string }
                            isActive: { type: boolean }
                            geographyActive: { type: boolean }
                            boundary:
                              type: object
                              required: [status, issues]
                              properties:
                                status: { type: string, enum: [MISSING, INVALID, VALID] }
                                issues: { type: array, items: { type: string } }
                            availability: { type: [object, 'null'], additionalProperties: true }
                            pricingConfigured: { type: boolean }
                            enabledDriverCoverageCount: { type: integer, minimum: 0 }
                            bookingReady: { type: boolean }
                            zoneActivationReady: { type: boolean }
                            corridorPricingRequired: { type: boolean }
                            corridorPricingConfigured: { type: [boolean, 'null'] }
                            dispatchCoverageConfigured: { type: boolean }
                            blockers: { type: array, items: { type: string } }
                      overlapWarnings:
                        type: array
                        items:
                          type: object
                          required: [zoneIds, severity, affectsCurrentService, code, message]
                          properties:
                            zoneIds: { type: array, minItems: 2, maxItems: 2, items: { type: string } }
                            severity: { type: string, enum: [BLOCKING, WARNING] }
                            affectsCurrentService: { type: boolean }
                            code: { type: string }
                            message: { type: string }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /service-zones/admin/diagnostics/canonical-boundaries:
    get:
      tags: [Service zones]
      operationId: getCanonicalServiceZoneBoundaryDiagnostics
      summary: Inspect canonical administrative boundary datasets and relevant service zones
      description: Read-only administrative diagnostics for canonical boundary dataset verification, mapping review inventory, and selected operational service zones. This endpoint does not approve mappings, alter boundaries, or change service availability.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Canonical boundary and service-zone diagnostic inventory.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [expectedCanonicalSnapshotKey, datasets, latestDatasetInventory, relevantZones]
                    properties:
                      expectedCanonicalSnapshotKey: { type: string }
                      datasets:
                        type: array
                        items:
                          type: object
                          required: [id, sourceKey, sourceVersion, verificationStatus, hasVerificationReportChecksum, verificationRevision, createdAt, updatedAt]
                          properties:
                            id: { type: string }
                            sourceKey: { type: string }
                            sourceVersion: { type: string }
                            verificationStatus: { type: string }
                            verifiedAt: { type: [string, 'null'], format: date-time }
                            hasVerificationReportChecksum: { type: boolean }
                            verificationRevision: { type: integer }
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
                      latestDatasetInventory:
                        oneOf:
                          - type: 'null'
                          - type: object
                            required: [featureCount, featureCountsByLevel, featureValidationCounts, stateMappingCount, stateMappingReviewCounts, stateMappingSnapshotKeys, lgaMappingCount, lgaMappingReviewCounts, lgaMappingSnapshotKeys]
                            properties:
                              featureCount: { type: integer, minimum: 0 }
                              featureCountsByLevel: { type: object, additionalProperties: { type: integer, minimum: 0 } }
                              featureValidationCounts: { type: object, additionalProperties: { type: integer, minimum: 0 } }
                              stateMappingCount: { type: integer, minimum: 0 }
                              stateMappingReviewCounts: { type: object, additionalProperties: { type: integer, minimum: 0 } }
                              stateMappingSnapshotKeys: { type: array, items: { type: string } }
                              lgaMappingCount: { type: integer, minimum: 0 }
                              lgaMappingReviewCounts: { type: object, additionalProperties: { type: integer, minimum: 0 } }
                              lgaMappingSnapshotKeys: { type: array, items: { type: string } }
                      relevantZones:
                        type: array
                        items:
                          type: object
                          required: [id, code, name, isActive, state, lga, hasLgaAssignment, parcelAvailability]
                          properties:
                            id: { type: string }
                            code: { type: string }
                            name: { type: string }
                            isActive: { type: boolean }
                            state:
                              type: object
                              required: [code, name, isActive, country]
                              properties:
                                code: { type: string }
                                name: { type: string }
                                isActive: { type: boolean }
                                country:
                                  type: object
                                  required: [code, isActive]
                                  properties:
                                    code: { type: string }
                                    isActive: { type: boolean }
                            lga:
                              oneOf:
                                - type: 'null'
                                - type: object
                                  required: [code, name]
                                  properties:
                                    code: { type: string }
                                    name: { type: string }
                            hasLgaAssignment: { type: boolean }
                            parcelAvailability:
                              type: array
                              items:
                                type: object
                                required: [isEnabled]
                                properties:
                                  isEnabled: { type: boolean }
                                  startsAt: { type: [string, 'null'], format: date-time }
                                  endsAt: { type: [string, 'null'], format: date-time }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
  /service-zones/admin:
    get:
      tags: [Service zones]
      operationId: listServiceZonesAdmin
      summary: List service zones for administration
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Service zones with their geography and availability configuration.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/ServiceZoneAdminResource' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Service zones]
      operationId: createServiceZoneAdmin
      summary: Create a service zone
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [stateId, code, name]
              properties:
                stateId: { type: string, minLength: 1, maxLength: 128 }
                lgaId: { type: [string, 'null'], maxLength: 128 }
                code: { type: string, minLength: 2, maxLength: 40, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
                boundaryGeoJson: { oneOf: [{ $ref: '#/components/schemas/GeoJSONPolygon' }, { $ref: '#/components/schemas/GeoJSONMultiPolygon' }, { type: 'null' }] }
      responses:
        '201':
          description: Service zone created.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [serviceZone]
                    properties:
                      serviceZone: { $ref: '#/components/schemas/ServiceZoneResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /service-zones/admin/{serviceZoneId}:
    patch:
      tags: [Service zones]
      operationId: updateServiceZoneAdmin
      summary: Update a service zone
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: serviceZoneId, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              minProperties: 1
              properties:
                lgaId: { type: [string, 'null'], maxLength: 128 }
                code: { type: string, minLength: 2, maxLength: 40, pattern: '^[A-Z0-9_-]+$' }
                name: { type: string, minLength: 2, maxLength: 120 }
                boundaryGeoJson: { type: [object, 'null'], additionalProperties: true }
      responses:
        '200':
          description: Service zone updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [serviceZone]
                    properties:
                      serviceZone: { $ref: '#/components/schemas/ServiceZoneResource' }
        '404': { $ref: '#/components/responses/NotFound' }
  /service-zones/admin/{serviceZoneId}/status:
    patch:
      tags: [Service zones]
      operationId: setServiceZoneActive
      summary: Activate or deactivate a service zone
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: serviceZoneId, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [isActive]
              properties: { isActive: { type: boolean } }
      responses:
        '200':
          description: Service zone status updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [serviceZone]
                    properties:
                      serviceZone: { $ref: '#/components/schemas/ServiceZoneResource' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /service-zones/admin/{serviceZoneId}/availability:
    put:
      tags: [Service zones]
      operationId: setServiceZoneAvailability
      summary: Configure service availability for a service zone
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - { in: path, name: serviceZoneId, required: true, schema: { type: string, minLength: 1, maxLength: 128 } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [serviceType, isEnabled]
              properties:
                serviceType: { type: string, enum: [PARCEL_DELIVERY, PASSENGER_RIDE, HUB_POINT, BUSINESS_LOGISTICS] }
                isEnabled: { type: boolean }
                startsAt: { type: [string, 'null'], format: date-time }
                endsAt: { type: [string, 'null'], format: date-time }
                config: { type: [object, 'null'], additionalProperties: true }
      responses:
        '200':
          description: Service availability updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [availability]
                    properties:
                      availability: { $ref: '#/components/schemas/ServiceAvailabilityResource' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }


  /admin/integrations:
    get:
      tags: [Admin]
      operationId: listIntegrationClients
      summary: List registered business integration clients
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: query
          name: status
          schema: { type: string, enum: [ACTIVE, SUSPENDED, REVOKED] }
        - in: query
          name: search
          schema: { type: string, minLength: 2, maxLength: 100 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { description: Integration client directory and pagination metadata. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Admin]
      operationId: createIntegrationClient
      summary: Register an integration client
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [code, name, reason]
              properties:
                code: { type: string, minLength: 2, maxLength: 64, pattern: '^[a-z0-9][a-z0-9_-]*$' }
                name: { type: string, minLength: 2, maxLength: 120 }
                reason: { type: string, minLength: 5, maxLength: 500 }
                scopes:
                  type: array
                  maxItems: 30
                  items: { type: string, minLength: 3, maxLength: 80 }
                metadata: { type: object, additionalProperties: true }
      responses:
        '201': { description: Client registered. No service credential is created automatically. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { description: Client code already exists. }
  /admin/integrations/{clientId}/scopes:
    patch:
      tags: [Admin]
      operationId: updateIntegrationClientScopes
      summary: Update an integration client's API scopes
      description: ADMIN-only. Scope changes are recorded in the operational audit log.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: clientId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [scopes, reason]
              properties:
                scopes:
                  type: array
                  maxItems: 30
                  uniqueItems: true
                  items: { type: string, minLength: 3, maxLength: 80 }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: Updated integration client scope set.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [client, replay]
                    properties:
                      client: { type: object, additionalProperties: true }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/integrations/{clientId}/status:
    patch:
      tags: [Admin]
      operationId: updateIntegrationClientStatus
      summary: Suspend, reactivate or permanently revoke an integration client
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: clientId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED, REVOKED] }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Client status updated. Revoked clients are terminal. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Integration client not found. }
        '409': { description: Invalid client lifecycle transition. }
  /admin/integrations/{clientId}/credentials:
    post:
      tags: [Admin]
      operationId: issueIntegrationCredential
      summary: Issue a one-time integration service secret
      description: The raw secret is returned only in this response. Logistic Hub persists only its SHA-256 hash.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: clientId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [label, reason]
              properties:
                label: { type: string, minLength: 2, maxLength: 80 }
                expiresAt: { type: string, format: date-time }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '201': { description: Credential metadata and one-time raw secret. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Integration client not found. }
        '409': { description: Credentials cannot be issued to an inactive client. }
  /admin/integrations/credentials/{credentialId}/revoke:
    post:
      tags: [Admin]
      operationId: revokeIntegrationCredential
      summary: Revoke an integration credential
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: credentialId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Credential revoked; repeated revocation is idempotent. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Integration credential not found. }
  /admin/integrations/{clientId}/billing-agreements:
    post:
      tags: [Admin]
      operationId: createIntegrationBillingAgreement
      summary: Create a draft versioned billing agreement
      description: Creating an agreement does not activate collection, wallet debits, payouts or settlement.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: clientId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reference, billingModel, reason]
              properties:
                reference: { type: string, minLength: 2, maxLength: 80 }
                billingModel: { type: string, enum: [PLATFORM_COLLECTED, LOGISTIC_HUB_COLLECTED, PREPAID_ACCOUNT, INVOICE] }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: string, format: date-time }
                terms: { type: object, additionalProperties: true }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '201': { description: Draft agreement created with the next version number. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Integration client not found. }
        '409': { description: Integration client is inactive. }


  /integrations/quotes:
    post:
      tags: [Integrations]
      operationId: createIntegrationQuoteSession
      summary: Create a multi-package quote session with multiple contracted delivery options
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [billingAgreementReference, externalReference, pickupServiceZoneId, destinationServiceZoneId, pickupAddress, pickup, destinationAddress, destination, recipientName, recipientPhone, packages]
              properties:
                billingAgreementReference: { type: string, minLength: 2, maxLength: 80 }
                externalReference: { type: string, minLength: 1, maxLength: 128 }
                pickupServiceZoneId: { type: string }
                destinationServiceZoneId: { type: string }
                pickupAddress: { type: string, minLength: 3, maxLength: 500 }
                destinationAddress: { type: string, minLength: 3, maxLength: 500 }
                pickup:
                  type: object
                  required: [latitude, longitude]
                  properties:
                    latitude: { type: number, minimum: -90, maximum: 90 }
                    longitude: { type: number, minimum: -180, maximum: 180 }
                destination:
                  type: object
                  required: [latitude, longitude]
                  properties:
                    latitude: { type: number, minimum: -90, maximum: 90 }
                    longitude: { type: number, minimum: -180, maximum: 180 }
                recipientName: { type: string, minLength: 1, maxLength: 160 }
                recipientPhone: { type: string, minLength: 7, maxLength: 32 }
                expiresInMinutes: { type: integer, minimum: 5, maximum: 1440, default: 60 }
                packages:
                  type: array
                  minItems: 1
                  maxItems: 50
                  items:
                    type: object
                    additionalProperties: false
                    required: [packageCategory]
                    properties:
                      externalPackageRef: { type: string, minLength: 1, maxLength: 100 }
                      packageCategory: { type: string, minLength: 2, maxLength: 80 }
                      description: { type: string, maxLength: 500 }
                      weightGrams: { type: integer, minimum: 1 }
                      lengthMm: { type: integer, minimum: 1 }
                      widthMm: { type: integer, minimum: 1 }
                      heightMm: { type: integer, minimum: 1 }
                      declaredValueMinor: { type: string, pattern: '^(0|[1-9][0-9]{0,14})$' }
      responses:
        '201': { description: Quote session and available delivery options. Local-direct or hub-assisted routes without fixed local-driver pricing return REQUIRES_OPERATIONAL_PRICING and no selectable options. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration scope is missing. }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/quotes/{quoteSessionId}:
    get:
      tags: [Integrations]
      operationId: getIntegrationQuoteSession
      summary: Retrieve a quote session belonging to the authenticated integration client
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: quoteSessionId
          required: true
          schema: { type: string }
      responses:
        '200':
          description: Quote session, package assessment and options.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [id, externalReference, status, billingAgreementReference, billingModel, billingAgreementVersion, currency, expiresAt, assessment, selectedOptionId, packages, options, createdAt]
                    properties:
                      id: { type: string }
                      externalReference: { type: string }
                      status: { type: string, enum: [QUOTED, SELECTED, BOOKED, EXPIRED, REQUIRES_MEASUREMENT, REQUIRES_OPERATIONAL_PRICING, NO_COVERAGE] }
                      billingAgreementReference: { type: [string, 'null'] }
                      billingModel: { type: [string, 'null'] }
                      billingAgreementVersion: { type: integer }
                      currency: { type: string, minLength: 3, maxLength: 3 }
                      expiresAt: { type: string, format: date-time }
                      assessment:
                        type: object
                        additionalProperties: true
                      selectedOptionId: { type: [string, 'null'] }
                      packages:
                        type: array
                        items:
                          type: object
                          required: [id, packageCategory, assessmentStatus, assessmentSource]
                          properties:
                            id: { type: string }
                            packageSequence: { type: integer, minimum: 0 }
                            externalPackageRef: { type: [string, 'null'] }
                            packageCategory: { type: string }
                            weightGrams: { type: [integer, 'null'] }
                            lengthMm: { type: [integer, 'null'] }
                            widthMm: { type: [integer, 'null'] }
                            heightMm: { type: [integer, 'null'] }
                            assessmentStatus: { type: string, enum: [DECLARED, ESTIMATED, MEASURED, REQUIRES_MEASUREMENT] }
                            assessmentSource: { type: string }
                      options:
                        type: array
                        items:
                          type: object
                          required: [id, optionCode, status, currency, logisticsCostMinor, platformChargeMinor, otherChargesMinor, customerChargeMinor, estimatedTransitMinutes, routeMode, route, expiresAt]
                          properties:
                            id: { type: string }
                            optionCode: { type: string }
                            status: { type: string, enum: [AVAILABLE, SELECTED, REJECTED, EXPIRED] }
                            currency: { type: string, minLength: 3, maxLength: 3 }
                            logisticsCostMinor: { $ref: '#/components/schemas/MinorAmount' }
                            platformChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                            otherChargesMinor: { $ref: '#/components/schemas/MinorAmount' }
                            customerChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                            estimatedTransitMinutes: { type: [integer, 'null'] }
                            routeMode: { type: string }
                            route: { type: object, additionalProperties: true }
                            expiresAt: { type: string, format: date-time }
                      createdAt: { type: string, format: date-time }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration scope is missing. }
        '404': { $ref: '#/components/responses/NotFound' }
  /integrations/quotes/{quoteSessionId}/options/{optionId}/accept:
    post:
      tags: [Integrations]
      operationId: acceptIntegrationQuoteOption
      summary: Select one quote option for a quote session
      description: This records the accepted option only. It does not create a parcel booking or initiate payment.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
        - in: path
          name: quoteSessionId
          required: true
          schema: { type: string }
        - in: path
          name: optionId
          required: true
          schema: { type: string }
      responses:
        '200': { description: Option selected. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration scope is missing. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments:
    post:
      tags: [Integrations]
      operationId: createIntegrationShipment
      summary: Create an integration-owned shipment from a selected quote and external payment attestation
      description: |
        The external fulfilment reference must match the quote session. The integration attests that it verified customer payment; Logistic Hub checks the delivery charge and currency against the selected option but does not independently verify or collect that payment. This operation creates no Logistic Hub PaymentAttempt, Paystack transaction, payment-ledger entry or refund.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [quoteSessionId, quoteOptionId, externalFulfillmentReference, paymentAttestation]
              properties:
                quoteSessionId: { type: string, minLength: 1, maxLength: 128 }
                quoteOptionId: { type: string, minLength: 1, maxLength: 128 }
                externalFulfillmentReference: { type: string, minLength: 1, maxLength: 128 }
                paymentAttestation:
                  type: object
                  additionalProperties: false
                  required: [paymentProvider, externalPaymentReference, verifiedAt, currency, deliveryChargeMinor]
                  properties:
                    paymentProvider: { type: string, minLength: 2, maxLength: 40, pattern: '^[A-Za-z0-9._-]{2,40}' }
                    externalPaymentReference: { type: string, minLength: 1, maxLength: 128 }
                    verifiedAt: { type: string, format: date-time }
                    currency: { type: string, pattern: '^[A-Z]{3}' }
                    deliveryChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                    orderPaymentAmountMinor: { $ref: '#/components/schemas/MinorAmount' }
      responses:
        '201':
          description: Integration-owned shipment, accepted quote, delivery plan and payment-attestation record created atomically.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipment, paymentAttestation, replay]
                    properties:
                      replay: { type: boolean }
                      shipment:
                        type: object
                        required: [id, reference, externalFulfillmentReference, status, paymentStatus, currency, customerChargeMinor, routeMode, deliveryLegs, packages]
                        properties:
                          id: { type: string }
                          reference: { type: string }
                          externalFulfillmentReference: { type: string }
                          status: { type: string, const: AWAITING_PARTNER_ASSIGNMENT }
                          paymentStatus: { type: string, const: SUCCEEDED }
                          currency: { type: string }
                          customerChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                          routeMode: { type: string, const: END_TO_END }
                          deliveryLegs: { type: array, items: { type: object, additionalProperties: true } }
                          packages: { type: array, items: { type: object, additionalProperties: true } }
                      paymentAttestation:
                        type: object
                        additionalProperties: true
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/packing-evidence/freeze:
    post:
      tags: [Integrations]
      operationId: freezeIntegrationPackingEvidence
      summary: Freeze all four accepted packing evidence slots
      description: Requires shipments:write and all four evidence slots. Once frozen, Hub rejects every later upload or replacement for this shipment.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
      responses:
        '200':
          description: Evidence versions are frozen for buyer review.
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/dispatch-authorization:
    post:
      tags: [Integrations]
      operationId: authorizeIntegrationShipmentDispatch
      summary: Release the integration shipment's partner-assignment hold
      description: Requires shipments:write. The command is idempotent and can only release a paid integration shipment before partner assignment or pickup. The reason is either buyer approval or expiry of the configured buyer review window.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason:
                  type: string
                  enum: [BUYER_APPROVED, REVIEW_TIMEOUT]
      responses:
        '200':
          description: Dispatch hold released; partner assignment may now proceed.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipmentId, externalFulfillmentReference, dispatchAuthorizedAt, reason, replay]
                    properties:
                      shipmentId: { type: string }
                      externalFulfillmentReference: { type: string }
                      dispatchAuthorizedAt: { type: string, format: date-time }
                      reason: { type: string }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/stop:
    post:
      tags: [Integrations]
      operationId: stopIntegrationShipment
      summary: Stop an integration shipment before confirmed custody transfer
      description: Requires shipments:write. This command only confirms a stop while the booking is awaiting partner assignment or assigned, with no confirmed custody handover or in-transit partner assignment. It atomically cancels eligible assignments, pending handovers and cancellable legs. Shipments already in custody or transit must use the return-request command. No refund is initiated.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: Shipment stopped before custody transfer.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipmentId, externalFulfillmentReference, status, replay]
                    properties:
                      shipmentId: { type: string }
                      externalFulfillmentReference: { type: string }
                      status: { const: STOPPED }
                      stoppedAt: { type: string, format: date-time }
                      alreadyStopped: { type: boolean }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/return-request:
    post:
      tags: [Integrations]
      operationId: requestIntegrationShipmentReturn
      summary: Record a return request after custody transfer
      description: Requires shipments:write. Returns HTTP 202 when a return request is durably recorded. This is not proof that the parcel has been stopped or physically returned; the booking status remains unchanged and physicalReturnConfirmed is false. No refund is initiated.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - $ref: '#/components/parameters/IdempotencyKey'
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '202':
          description: Return request durably recorded; physical return not confirmed.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipmentId, externalFulfillmentReference, status, shipmentStatus, requestedAt, physicalReturnConfirmed, replay]
                    properties:
                      shipmentId: { type: string }
                      externalFulfillmentReference: { type: string }
                      status: { const: RETURN_REQUESTED }
                      shipmentStatus: { type: string }
                      requestedAt: { type: string, format: date-time }
                      physicalReturnConfirmed: { const: false }
                      alreadyRequested: { type: boolean }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}:
    get:
      tags: [Integrations]
      operationId: getIntegrationShipmentByExternalReference
      summary: Recover a shipment by the integrating platform's fulfilment reference
      description: |
        Requires the shipments:read scope. Both the external-reference mapping and underlying booking are constrained to the authenticated integration client. Unknown and other-client references return the same not-found response.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Shipment state and safe commercial/operational summary.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipment]
                    properties:
                      shipment:
                        $ref: '#/components/schemas/IntegrationShipmentResource'
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:read. }
        '404': { $ref: '#/components/responses/NotFound' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/packing-evidence:
    post:
      tags: [Integrations]
      operationId: uploadIntegrationPackingEvidence
      summary: Upload one private packing evidence image for an integration shipment
      description: Requires shipments:write. Accepts one JPEG, PNG or WebP binary image up to 5 MiB. Repeated slot uploads create immutable versions; reuse an Idempotency-Key only for the same payload.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: header
          name: Idempotency-Key
          required: true
          schema:
            type: string
            minLength: 8
            maxLength: 128
            pattern: "^[A-Za-z0-9._:-]+$"
        - in: header
          name: X-Evidence-Slot
          required: true
          schema:
            type: string
            enum: [CONTENTS_OVERVIEW, PRODUCT_DETAILS, QUANTITY_CHECK, SEALED_PARCEL]
        - in: header
          name: X-Evidence-Actor-Reference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: header
          name: X-File-Content-Type
          required: true
          schema:
            type: string
            enum: [image/jpeg, image/png, image/webp]
        - in: header
          name: X-File-Name
          required: true
          schema: { type: string, minLength: 1, maxLength: 160 }
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/octet-stream:
            schema: { type: string, format: binary }
      responses:
        '201':
          description: Private evidence stored and versioned.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/IntegrationPackingEvidence' }
        '200':
          description: Idempotent replay of an existing evidence upload.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/IntegrationPackingEvidence' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:write. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Idempotency key conflict or evidence persistence conflict. }
        '413': { description: Image exceeds 5 MiB. }
        '415': { description: Unsupported media type or invalid image signature. }
        '503': { description: Private evidence storage is unavailable. }
    get:
      tags: [Integrations]
      operationId: listIntegrationPackingEvidence
      summary: List the latest packing evidence version for each slot
      description: Requires shipments:read. The shipment and evidence are scoped to the authenticated integration client. Earlier versions are retained but not returned by this current-evidence listing.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Current evidence metadata; no storage URLs are returned.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipmentReference, evidence]
                    properties:
                      shipmentReference: { type: string }
                      evidence:
                        type: array
                        maxItems: 4
                        items: { $ref: '#/components/schemas/IntegrationPackingEvidence' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:read. }
        '404': { $ref: '#/components/responses/NotFound' }
  /integrations/shipments/by-external-reference/{externalFulfillmentReference}/packing-evidence/{evidenceId}/download:
    get:
      tags: [Integrations]
      operationId: downloadIntegrationPackingEvidence
      summary: Download private packing evidence for its owning shipment
      description: Requires shipments:read. Both evidence ID and external fulfilment reference are checked against the authenticated client and the same shipment.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: externalFulfillmentReference
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: path
          name: evidenceId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Original image bytes with private, no-store response headers.
          content:
            image/jpeg:
              schema: { type: string, format: binary }
            image/png:
              schema: { type: string, format: binary }
            image/webp:
              schema: { type: string, format: binary }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:read. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { description: Stored evidence failed checksum verification. }
  /integrations/webhooks:
    get:
      tags: [Webhooks]
      operationId: listIntegrationWebhookEndpoints
      summary: List webhook endpoints owned by the authenticated integration client
      description: Requires the webhooks:manage scope. Secret material is never returned.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200':
          description: Client-scoped endpoint metadata.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items: { $ref: '#/components/schemas/IntegrationWebhookEndpoint' }
                      pagination:
                        type: object
                        required: [page, limit, hasMore, nextPage]
                        properties:
                          page: { type: integer }
                          limit: { type: integer }
                          hasMore: { type: boolean }
                          nextPage: { type: [integer, 'null'] }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:manage. }
    post:
      tags: [Webhooks]
      operationId: createIntegrationWebhookEndpoint
      summary: Register a webhook endpoint and issue its first signing secret
      description: |
        Requires webhooks:manage. HTTPS on port 443 only. URL credentials, query strings,
        fragments, IP literals and hostnames resolving to any non-public address are rejected.
        The signing secret is returned once and is never returned by list or update operations.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [url, eventTypes]
              properties:
                url: { type: string, format: uri, maxLength: 2048 }
                description: { type: string, maxLength: 160 }
                eventTypes:
                  type: array
                  minItems: 1
                  maxItems: 7
                  uniqueItems: true
                  items:
                    type: string
                    enum: [shipment.created, shipment.partner_assigned, shipment.in_transit, shipment.custody_handover_confirmed, shipment.delivery_leg_completed, shipment.cancelled, shipment.return_requested]
      responses:
        '201':
          description: Endpoint metadata and one-time signing secret.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [endpoint, secret, warning]
                    properties:
                      endpoint: { $ref: '#/components/schemas/IntegrationWebhookEndpoint' }
                      secret: { type: string }
                      warning: { type: string }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:manage. }
        '409': { $ref: '#/components/responses/Conflict' }
        '503': { description: Webhook secret encryption key is not configured. }
  /integrations/webhooks/{endpointId}:
    patch:
      tags: [Webhooks]
      operationId: updateIntegrationWebhookEndpoint
      summary: Update endpoint subscriptions or lifecycle status
      description: Requires webhooks:manage. REVOKED is terminal; SUSPENDED endpoints may be reactivated while their integration client is active. A reason is required for status changes.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: endpointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED, REVOKED] }
                description: { type: [string, 'null'], maxLength: 160 }
                eventTypes:
                  type: array
                  minItems: 1
                  maxItems: 7
                  uniqueItems: true
                  items:
                    type: string
                    enum: [shipment.created, shipment.partner_assigned, shipment.in_transit, shipment.custody_handover_confirmed, shipment.delivery_leg_completed, shipment.cancelled, shipment.return_requested]
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: Updated endpoint metadata; no secret material is returned.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [endpoint, replay]
                    properties:
                      endpoint: { $ref: '#/components/schemas/IntegrationWebhookEndpoint' }
                      replay: { type: boolean }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:manage. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /integrations/webhooks/{endpointId}/rotate-secret:
    post:
      tags: [Webhooks]
      operationId: rotateIntegrationWebhookSecret
      summary: Rotate a webhook signing secret
      description: |
        Requires webhooks:manage and a reason. The new secret is returned once. Previous
        encrypted secret versions are retained so pending deliveries can use the exact version
        assigned when they were created.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: endpointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200':
          description: New secret version and one-time secret value.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [endpoint, secret, warning]
                    properties:
                      endpoint: { $ref: '#/components/schemas/IntegrationWebhookEndpoint' }
                      secret: { type: string }
                      warning: { type: string }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:manage. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
        '503': { description: Webhook secret encryption key is not configured. }
  /integrations/webhooks/deliveries:
    get:
      tags: [Webhooks]
      operationId: listIntegrationWebhookDeliveries
      summary: List delivery telemetry for the authenticated integration client
      description: Requires webhooks:read. Delivery records and optional endpoint filters are constrained to the authenticated client. Secret material and response bodies are never returned.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: query
          name: endpointId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: status
          schema: { type: string, enum: [PENDING, PROCESSING, SUCCEEDED, DEAD] }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200':
          description: Client-scoped delivery telemetry and pagination.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, eventId, endpointId, eventType, sequence, status, attempts, totalAttempts, replayCount, nextAttemptAt, lastHttpStatus, lastErrorCode]
                          properties:
                            id: { type: string }
                            eventId: { type: string }
                            endpointId: { type: string }
                            eventType: { type: string }
                            sequence: { type: integer }
                            occurredAt: { type: string, format: date-time }
                            shipmentReference: { type: [string, 'null'] }
                            status: { type: string, enum: [PENDING, PROCESSING, SUCCEEDED, DEAD] }
                            attempts: { type: integer }
                            totalAttempts: { type: integer }
                            replayCount: { type: integer }
                            nextAttemptAt: { type: [string, 'null'], format: date-time }
                            lastHttpStatus: { type: [integer, 'null'] }
                            lastErrorCode: { type: [string, 'null'] }
                            deliveredAt: { type: [string, 'null'], format: date-time }
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
                      pagination:
                        type: object
                        required: [page, limit, total, totalPages]
                        properties:
                          page: { type: integer }
                          limit: { type: integer }
                          total: { type: integer }
                          totalPages: { type: integer }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:read. }
  /integrations/webhooks/{endpointId}/replay:
    post:
      tags: [Webhooks]
      operationId: replayIntegrationWebhookDeliveries
      summary: Requeue existing webhook deliveries for replay
      description: |
        Requires webhooks:manage. Supply either eventId or shipmentId with an inclusive
        fromSequence/toSequence range. Replays only existing SUCCEEDED or DEAD deliveries
        for an active endpoint and current event subscriptions. Sequence ranges and delivery
        count are limited to 100; each endpoint is limited to 10 replay requests per minute.
        Replay does not create shipment events or change shipment event sequence numbers.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: endpointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              oneOf:
                - type: object
                  additionalProperties: false
                  required: [eventId]
                  properties:
                    eventId: { type: string, minLength: 1, maxLength: 128 }
                - type: object
                  additionalProperties: false
                  required: [shipmentId, fromSequence, toSequence]
                  properties:
                    shipmentId: { type: string, minLength: 1, maxLength: 128 }
                    fromSequence: { type: integer, minimum: 1 }
                    toSequence: { type: integer, minimum: 1 }
      responses:
        '202':
          description: Existing delivery rows requeued for asynchronous delivery.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [endpointId, requeuedCount, deliveryIds, scheduledAt]
                    properties:
                      endpointId: { type: string }
                      requeuedCount: { type: integer }
                      deliveryIds:
                        type: array
                        items: { type: string }
                      scheduledAt: { type: string, format: date-time }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks webhooks:manage. }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
        '429': { description: Endpoint replay rate limit exceeded. }
  /integrations/shipments/{shipmentId}/events:
    get:
      tags: [Integrations]
      operationId: listIntegrationShipmentEvents
      summary: List sanitized shipment tracking events after a per-shipment sequence
      description: |
        Requires shipments:read. The shipment and event history are scoped to the authenticated integration client. Unknown and other-client shipment IDs return the same not-found response. Events are returned in ascending sequence order; consumers should deduplicate by event ID and persist the nextAfterSequence cursor.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: shipmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: afterSequence
          required: false
          schema: { type: integer, minimum: 0, default: 0 }
        - in: query
          name: limit
          required: false
          schema: { type: integer, minimum: 1, maximum: 100, default: 50 }
      responses:
        '200':
          description: Ordered, sanitized tracking events and pagination cursor.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [events, hasMore, nextAfterSequence]
                    properties:
                      events:
                        type: array
                        items:
                          type: object
                          required: [id, sequence, eventType, schemaVersion, occurredAt, payload]
                          properties:
                            id: { type: string }
                            sequence: { type: integer, minimum: 1 }
                            eventType:
                              type: string
                              enum: [shipment.created, shipment.partner_assigned, shipment.in_transit, shipment.custody_handover_confirmed, shipment.delivery_leg_completed, shipment.cancelled, shipment.return_requested]
                            schemaVersion: { type: integer, const: 1 }
                            occurredAt: { type: string, format: date-time }
                            payload:
                              type: object
                              required: [shipmentReference, status]
                              properties:
                                shipmentReference: { type: string }
                                status: { type: string }
                      hasMore: { type: boolean }
                      nextAfterSequence: { type: integer, minimum: 0 }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:read. }
        '404': { $ref: '#/components/responses/NotFound' }
        '400': { $ref: '#/components/responses/ValidationError' }
  /integrations/shipments/{shipmentId}:
    get:
      tags: [Integrations]
      operationId: getIntegrationShipmentById
      summary: Retrieve an integration-owned shipment by Logistic Hub shipment ID
      description: |
        Requires the shipments:read scope. The booking query is constrained to the authenticated integration client and integration-owned records. A shipment belonging to another client returns the same not-found response as an unknown ID.
      x-implementation-status: implemented
      parameters:
        - in: header
          name: X-Integration-Key-Id
          required: true
          schema: { type: string }
        - in: header
          name: X-Integration-Secret
          required: true
          schema: { type: string }
        - in: path
          name: shipmentId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200':
          description: Shipment state and safe commercial/operational summary.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [shipment]
                    properties:
                      shipment:
                        $ref: '#/components/schemas/IntegrationShipmentResource'
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { description: Integration client lacks shipments:read. }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/integrations/{clientId}/billing-agreements/{agreementId}/status:
    patch:
      tags: [Admin]
      operationId: updateIntegrationBillingAgreementStatus
      summary: Activate, suspend, expire or revoke a versioned integration billing agreement
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: clientId
          required: true
          schema: { type: string }
        - in: path
          name: agreementId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [status, reason]
              properties:
                status: { type: string, enum: [ACTIVE, SUSPENDED, EXPIRED, REVOKED] }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Billing agreement lifecycle status updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }

  /admin/platform-operational-pricing/tariffs:
    get:
      tags: [Platform route pricing]
      operationId: listPlatformOperationalTariffs
      summary: List hub-assisted operational customer tariffs
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: query, name: scope, schema: { type: string, enum: [LOCAL_ZONE, HUB_PAIR, HUB_HANDLING] } }
        - { in: query, name: status, schema: { type: string, enum: [DRAFT, ACTIVE, RETIRED] } }
        - { in: query, name: serviceZoneId, schema: { type: string } }
        - { in: query, name: legType, schema: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE, INTERSTATE_TRANSPORT] } }
        - { in: query, name: originHubPointId, schema: { type: string } }
        - { in: query, name: destinationHubPointId, schema: { type: string } }
        - { in: query, name: hubPointId, schema: { type: string } }
        - { in: query, name: operationType, schema: { type: string, enum: [SPECIAL_SORTING, REPACKAGING] } }
        - { in: query, name: parcelCategory, schema: { type: string } }
      responses:
        '200': { description: Operational tariffs returned; all amounts are integer minor-unit strings. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Platform route pricing]
      operationId: createPlatformOperationalTariff
      summary: Create a draft hub-assisted operational tariff
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [scope, parcelCategory, minWeightGrams, maxWeightGrams, customerChargeMinor, reason]
              properties:
                scope: { type: string, enum: [LOCAL_ZONE, HUB_PAIR, HUB_HANDLING] }
                serviceType: { type: string, const: PARCEL_DELIVERY }
                serviceZoneId: { type: string }
                legType: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE, INTERSTATE_TRANSPORT] }
                originHubPointId: { type: string }
                destinationHubPointId: { type: string }
                hubPointId: { type: string }
                operationType: { type: string, enum: [SPECIAL_SORTING, REPACKAGING] }
                parcelCategory: { type: string, minLength: 2, maxLength: 80 }
                minWeightGrams: { type: integer, minimum: 1, maximum: 30000 }
                maxWeightGrams: { type: integer, minimum: 1, maximum: 30000 }
                maxLengthMm: { type: integer, minimum: 1 }
                maxWidthMm: { type: integer, minimum: 1 }
                maxHeightMm: { type: integer, minimum: 1 }
                currency: { type: string, minLength: 3, maxLength: 3, default: NGN }
                customerChargeMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                platformChargeMinor: { type: string, pattern: '^(0|[1-9][0-9]{0,14})$' }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: [string, 'null'], format: date-time }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { description: Draft operational tariff created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-operational-pricing/tariffs/{tariffId}/publish:
    post:
      tags: [Platform route pricing]
      operationId: publishPlatformOperationalTariff
      summary: Publish a draft operational tariff after exact-scope coverage checks
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: path, name: tariffId, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Operational tariff published. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-operational-pricing/tariffs/{tariffId}/retire:
    post:
      tags: [Platform route pricing]
      operationId: retirePlatformOperationalTariff
      summary: Retire an active operational tariff
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: path, name: tariffId, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Operational tariff retired. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-operational-pricing/availability:
    get:
      tags: [Platform route pricing]
      operationId: listPlatformOperationalTariffAvailability
      summary: List configured operational tariff availability
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: query, name: scope, schema: { type: string, enum: [LOCAL_ZONE, HUB_PAIR, HUB_HANDLING] } }
        - { in: query, name: serviceZoneId, schema: { type: string } }
        - { in: query, name: legType, schema: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE, INTERSTATE_TRANSPORT] } }
        - { in: query, name: originHubPointId, schema: { type: string } }
        - { in: query, name: destinationHubPointId, schema: { type: string } }
        - { in: query, name: hubPointId, schema: { type: string } }
        - { in: query, name: operationType, schema: { type: string, enum: [SPECIAL_SORTING, REPACKAGING] } }
        - { in: query, name: serviceType, schema: { type: string, const: PARCEL_DELIVERY } }
      responses:
        '200': { description: Explicitly configured availability returned; missing records imply no coverage. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Platform route pricing]
      operationId: setPlatformOperationalTariffAvailability
      summary: Enable or disable availability for an exact operational scope
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [scope, isEnabled, reason]
              properties:
                scope: { type: string, enum: [LOCAL_ZONE, HUB_PAIR, HUB_HANDLING] }
                serviceType: { type: string, const: PARCEL_DELIVERY }
                serviceZoneId: { type: string }
                legType: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE, INTERSTATE_TRANSPORT] }
                originHubPointId: { type: string }
                destinationHubPointId: { type: string }
                hubPointId: { type: string }
                operationType: { type: string, enum: [SPECIAL_SORTING, REPACKAGING] }
                isEnabled: { type: boolean }
                startsAt: { type: [string, 'null'], format: date-time }
                endsAt: { type: [string, 'null'], format: date-time }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Operational availability updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }

  /admin/platform-route-pricing/rates:
    get:
      tags: [Platform route pricing]
      operationId: listPlatformRouteRates
      summary: List platform-operated route tariffs
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: query
          name: originServiceZoneId
          schema: { type: string }
        - in: query
          name: destinationServiceZoneId
          schema: { type: string }
        - in: query
          name: status
          schema: { type: string, enum: [DRAFT, ACTIVE, RETIRED] }
      responses:
        '200': { description: Route tariffs returned. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Platform route pricing]
      operationId: createPlatformRouteRate
      summary: Create a draft platform-operated route tariff
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [originServiceZoneId, destinationServiceZoneId, parcelCategory, customerTransportChargeMinor, driverPayoutMinor, reason]
              properties:
                originServiceZoneId: { type: string }
                destinationServiceZoneId: { type: string }
                serviceType: { type: string, const: PARCEL_DELIVERY }
                parcelCategory: { type: string }
                minWeightGrams: { type: integer, minimum: 0 }
                maxWeightGrams: { type: integer, minimum: 1 }
                maxLengthMm: { type: integer, minimum: 1 }
                maxWidthMm: { type: integer, minimum: 1 }
                maxHeightMm: { type: integer, minimum: 1 }
                currency: { type: string, minLength: 3, maxLength: 3 }
                customerTransportChargeMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                platformChargeMinor: { type: string, pattern: '^(0|[1-9][0-9]{0,14})$' }
                driverPayoutMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                estimatedTransitMinutes: { type: integer, minimum: 1 }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: string, format: date-time }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '201': { description: Draft route tariff created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-route-pricing/rates/{rateId}:
    patch:
      tags: [Platform route pricing]
      operationId: updateDraftPlatformRouteRate
      summary: Update an existing draft platform-operated route tariff
      description: Only DRAFT tariffs can be edited. ACTIVE and RETIRED tariffs are immutable; create a new tariff version for post-publication commercial changes.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [originServiceZoneId, destinationServiceZoneId, parcelCategory, minWeightGrams, maxWeightGrams, customerTransportChargeMinor, driverPayoutMinor, reason]
              properties:
                originServiceZoneId: { type: string }
                destinationServiceZoneId: { type: string }
                serviceType: { type: string, const: PARCEL_DELIVERY }
                parcelCategory: { type: string }
                minWeightGrams: { type: integer, minimum: 1 }
                maxWeightGrams: { type: integer, minimum: 1 }
                maxLengthMm: { type: [integer, 'null'], minimum: 1 }
                maxWidthMm: { type: [integer, 'null'], minimum: 1 }
                maxHeightMm: { type: [integer, 'null'], minimum: 1 }
                currency: { type: string, minLength: 3, maxLength: 3 }
                customerTransportChargeMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                platformChargeMinor: { type: string, pattern: '^(0|[1-9][0-9]{0,14})$' }
                driverPayoutMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                estimatedTransitMinutes: { type: [integer, 'null'], minimum: 1 }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: [string, 'null'], format: date-time }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Draft route tariff updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-route-pricing/availability:
    get:
      tags: [Platform route pricing]
      operationId: listPlatformRouteAvailability
      summary: List configured directed platform-operated route availability
      description: Returns explicitly configured directed routes only. A missing record does not imply that a route is enabled or disabled.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: query
          name: originServiceZoneId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: destinationServiceZoneId
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: serviceType
          schema: { type: string, const: PARCEL_DELIVERY }
      responses:
        '200':
          description: Configured directed route availability records returned.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [items]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [id, originServiceZoneId, destinationServiceZoneId, serviceType, isEnabled, origin, destination]
                          properties:
                            id: { type: string }
                            originServiceZoneId: { type: string }
                            destinationServiceZoneId: { type: string }
                            serviceType: { type: string, const: PARCEL_DELIVERY }
                            isEnabled: { type: boolean }
                            startsAt: { type: [string, 'null'], format: date-time }
                            endsAt: { type: [string, 'null'], format: date-time }
                            origin: { $ref: '#/components/schemas/ServiceZoneSummary' }
                            destination: { $ref: '#/components/schemas/ServiceZoneSummary' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Platform route pricing]
      operationId: setPlatformRouteAvailability
      summary: Enable or disable a directed platform-operated route
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [originServiceZoneId, destinationServiceZoneId, isEnabled, reason]
              properties:
                originServiceZoneId: { type: string }
                destinationServiceZoneId: { type: string }
                serviceType: { type: string, const: PARCEL_DELIVERY }
                isEnabled: { type: boolean }
                startsAt: { type: string, format: date-time }
                endsAt: { type: string, format: date-time }
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Directed route availability updated. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-route-pricing/rates/{rateId}/publish:
    post:
      tags: [Platform route pricing]
      operationId: publishPlatformRouteRate
      summary: Publish a draft platform-operated route tariff
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Route tariff published. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-route-pricing/rates/{rateId}/retire:
    post:
      tags: [Platform route pricing]
      operationId: retirePlatformRouteRate
      summary: Retire an active platform-operated route tariff
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 500 }
      responses:
        '200': { description: Route tariff retired. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }

  /admin/platform-operational-pricing/driver-payout-rules:
    get:
      tags: [Platform execution costs]
      operationId: listPlatformDriverPayoutRules
      summary: List independent local-driver payout rules
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: query, name: serviceZoneId, schema: { type: string } }
        - { in: query, name: legType, schema: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE] } }
        - { in: query, name: parcelCategory, schema: { type: string } }
        - { in: query, name: currency, schema: { type: string, pattern: '^[A-Za-z]{3}$' } }
        - { in: query, name: status, schema: { type: string, enum: [DRAFT, ACTIVE, RETIRED] } }
      responses:
        '200': { description: Driver payout rules returned; amounts are integer minor-unit strings. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Platform execution costs]
      operationId: createPlatformDriverPayoutRule
      summary: Create a draft local-driver payout rule
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [serviceZoneId, legType, parcelCategory, minWeightGrams, driverPayoutMinor, reason]
              properties:
                serviceZoneId: { type: string, minLength: 1 }
                legType: { type: string, enum: [LOCAL_PICKUP, FINAL_MILE] }
                parcelCategory: { type: string, minLength: 1, maxLength: 80 }
                minWeightGrams: { type: integer, minimum: 0 }
                maxWeightGrams: { type: [integer, 'null'], minimum: 0 }
                currency: { type: string, default: NGN, pattern: '^[A-Za-z]{3}$' }
                driverPayoutMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: [string, 'null'], format: date-time }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '201': { description: Draft driver payout rule created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /admin/platform-operational-pricing/driver-payout-rules/{ruleId}/publish:
    post:
      tags: [Platform execution costs]
      operationId: publishPlatformDriverPayoutRule
      summary: Publish a draft payout rule after overlap checks
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: path, name: ruleId, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Driver payout rule published. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/platform-operational-pricing/driver-payout-rules/{ruleId}/retire:
    post:
      tags: [Platform execution costs]
      operationId: retirePlatformDriverPayoutRule
      summary: Retire an active driver payout rule
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - { in: path, name: ruleId, required: true, schema: { type: string } }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Driver payout rule retired. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }

  /hub-operations/additional-operations:
    get:
      tags: [Hub additional operations]
      operationId: listHubAdditionalOperations
      summary: List additional operations at an authorized hub
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: query
          name: hubPointId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: status
          schema: { type: string, enum: [REQUESTED, AUTHORIZED, COMPLETED, CANCELLED] }
        - in: query
          name: cursor
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Hub additional operations]
      operationId: requestHubAdditionalOperation
      summary: Request package-attributed additional hub handling
      description: Requires active hub membership, confirmed current hub custody, measured package weights and an idempotency key. This endpoint does not calculate or collect a charge.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - $ref: '#/components/parameters/IdempotencyKey'
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [parcelBookingId, deliveryLegId, hubPointId, operationType, reason, packageIds]
              properties:
                parcelBookingId: { type: string, minLength: 1, maxLength: 128 }
                deliveryLegId: { type: string, minLength: 1, maxLength: 128 }
                hubPointId: { type: string, minLength: 1, maxLength: 128 }
                operationType: { type: string, enum: [SPECIAL_SORTING, REPACKAGING] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
                packageIds:
                  type: array
                  minItems: 1
                  maxItems: 50
                  uniqueItems: true
                  items: { type: string, minLength: 1, maxLength: 128 }
                evidence:
                  type: array
                  maxItems: 10
                  items: { $ref: '#/components/schemas/HubOperationEvidence' }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { description: Identical idempotent replay. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/additional-operations/{operationId}/authorize:
    post:
      tags: [Hub additional operations]
      operationId: authorizeHubAdditionalOperation
      summary: Approve an additional hub operation
      description: Only an active manager of the operation's hub may approve, and the requester cannot approve their own request.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: operationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/additional-operations/{operationId}/customer-authorization:
    post:
      tags: [Hub additional operations]
      operationId: authorizeHubAdditionalOperationBySender
      summary: Record the booking sender's explicit consent
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: operationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [accepted]
              properties:
                accepted: { const: true }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/additional-operations/{operationId}/complete:
    post:
      tags: [Hub additional operations]
      operationId: completeHubAdditionalOperation
      summary: Complete an authorized additional hub operation
      description: Requires manager approval, sender consent, active hub custody and completion evidence.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: operationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [evidence]
              properties:
                evidence:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items: { $ref: '#/components/schemas/HubOperationEvidence' }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/additional-operations/{operationId}/cancel:
    post:
      tags: [Hub additional operations]
      operationId: cancelHubAdditionalOperation
      summary: Cancel an incomplete additional hub operation
      description: The booking sender or an active hub manager may cancel; the reason is recorded in the operational audit trail.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: operationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { $ref: '#/components/responses/Success' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /hub-operations/additional-operations/{operationId}/assess-charge:
    post:
      tags: [Hub additional operations]
      operationId: assessHubAdditionalOperationCharge
      summary: Assess completed package-attributed hub handling against its effective tariff
      description: Admin-only assessment. Requires an accepted shipment quote in the booking currency that predates operation completion, plus manager approval and sender consent before completion. Uses immutable package attribution and the completion timestamp for exact hub, operation, category, weight, dimensions, currency and effective-window matching. Creates one immutable incremental charge snapshot per operation. It does not amend the accepted shipment quote, collect payment or create ledger, payout or settlement records. Repeated requests return the existing assessment.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      parameters:
        - in: path
          name: operationId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '201': { $ref: '#/components/responses/Success' }
        '200': { description: Existing immutable assessment returned on replay. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/Conflict' }
  /admin/partner-agreements/{agreementId}/hub-service-rate-cards:
    get:
      tags: [Admin]
      operationId: listPartnerHubServiceRateCards
      summary: List typed hub-service rate-card versions for an agreement
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: agreementId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
        - in: query
          name: status
          schema: { type: string, enum: [DRAFT, ACTIVE, RETIRED] }
      responses:
        '200': { description: Paginated hub-service rate cards. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Partner agreement not found. }
    post:
      tags: [Admin]
      operationId: createPartnerHubServiceRateCard
      summary: Create a draft hub-service rate card
      description: Currency is inherited from the agreement; publication is a separate explicit action.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: agreementId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [effectiveFrom]
              properties:
                effectiveFrom: { type: string, format: date-time }
                effectiveUntil: { type: string, format: date-time }
      responses:
        '201': { description: Draft card created. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Partner agreement not found. }
        '409': { description: Agreement is not editable or card dates exceed agreement dates. }
  /admin/hub-service-rate-cards/{rateCardId}:
    get:
      tags: [Admin]
      operationId: getPartnerHubServiceRateCard
      summary: Get a hub-service rate card and its typed rates
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateCardId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      responses:
        '200': { description: Hub-service rate card and rate rows. }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Hub-service rate card not found. }
  /admin/hub-service-rate-cards/{rateCardId}/rates:
    post:
      tags: [Admin]
      operationId: createPartnerHubServiceRate
      summary: Add a typed rate to a draft hub-service rate card
      description: Amounts are integer minor-unit strings. Hub-specific rows must belong to the agreement partner.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateCardId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [serviceCategory, serviceUnit, unitAmountMinor]
              properties:
                serviceCategory: { type: string, enum: [RECEIVING, CUSTODY, DRIVER_ASSIGNMENT] }
                serviceUnit: { type: string, enum: [PER_ACCEPTED_PACKAGE, PER_CUSTODY_INTERVAL_PACKAGE, PER_QUALIFYING_ASSIGNMENT] }
                unitAmountMinor: { type: string, pattern: '^[1-9][0-9]{0,14}$' }
                hubPointId: { type: string, minLength: 1, maxLength: 128 }
                packageCategory: { type: string, minLength: 2, maxLength: 80 }
                minWeightGrams: { type: integer, minimum: 0, maximum: 100000000 }
                maxWeightGrams: { type: integer, minimum: 1, maximum: 100000000 }
      responses:
        '201': { description: Typed rate created and audited. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Rate card not found. }
        '409':
          $ref: '#/components/responses/Conflict'
  /admin/hub-service-rate-cards/{rateCardId}/publish:
    post:
      tags: [Admin]
      operationId: publishPartnerHubServiceRateCard
      summary: Publish a complete hub-service rate card
      description: Publication creates no partner earnings or financial records.
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateCardId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Card published. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Rate card not found. }
        '409':
          $ref: '#/components/responses/Conflict'
  /admin/hub-service-rate-cards/{rateCardId}/retire:
    post:
      tags: [Admin]
      operationId: retirePartnerHubServiceRateCard
      summary: Retire an active hub-service rate card
      x-implementation-status: implemented
      security: [{ bearerAuth: [] }]
      parameters:
        - in: path
          name: rateCardId
          required: true
          schema: { type: string, minLength: 1, maxLength: 128 }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [reason]
              properties:
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Card retired and audit event recorded. }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { description: Rate card not found. }
        '409': { description: Only active cards can be retired. }
  /customer/overview:
    get:
      tags: [Customer]
      operationId: getCustomerOverview
      summary: Get the authenticated customer's dashboard overview
      description: Returns owner-scoped aggregate counts and the five most recently created customer-owned parcel deliveries. Open deliveries exclude COMPLETED, CANCELLED and FAILED bookings. Unresolved support tickets include OPEN, IN_PROGRESS and WAITING_FOR_CUSTOMER. The overview does not expose payment provider data or operational-only fields.
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Customer dashboard overview.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    additionalProperties: false
                    required: [openDeliveryCount, unreadNotificationCount, unresolvedSupportTicketCount, recentDeliveries]
                    properties:
                      openDeliveryCount: { type: integer, minimum: 0 }
                      unreadNotificationCount: { type: integer, minimum: 0 }
                      unresolvedSupportTicketCount: { type: integer, minimum: 0 }
                      recentDeliveries:
                        type: array
                        maxItems: 5
                        items:
                          type: object
                          additionalProperties: false
                          required: [id, publicReference, status, pickupAddress, destinationAddress, currency, customerPayableMinor, createdAt, updatedAt]
                          properties:
                            id: { type: string }
                            publicReference: { type: string }
                            status:
                              type: string
                              enum: [DRAFT, MATCHING, AWAITING_CUSTOMER_ACCEPTANCE, AWAITING_PAYMENT, PAYMENT_PENDING, AWAITING_PARTNER_ASSIGNMENT, DRIVER_ASSIGNED, PICKUP_VERIFICATION_PENDING, PICKED_UP, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, CANCELLATION_PENDING, CANCELLED, FAILED]
                            pickupAddress: { type: string }
                            destinationAddress: { type: string }
                            currency: { type: string, const: NGN }
                            customerPayableMinor:
                              anyOf:
                                - $ref: "#/components/schemas/MinorAmount"
                                - type: "null"
                            createdAt: { type: string, format: date-time }
                            updatedAt: { type: string, format: date-time }
        '401':
          $ref: '#/components/responses/Unauthorized'
        '403':
          $ref: '#/components/responses/Forbidden'
  /customer/addresses:
    get:
      tags: [Customer]
      operationId: listCustomerSavedAddresses
      summary: List the authenticated customer's saved addresses
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Saved addresses ordered with the preferred pickup address first.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: array
                    maxItems: 20
                    items: { $ref: '#/components/schemas/CustomerSavedAddress' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
    post:
      tags: [Customer]
      operationId: createCustomerSavedAddress
      summary: Save a customer-owned address
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/CustomerSavedAddressInput' }
      responses:
        '201':
          description: Saved address created.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/CustomerSavedAddress' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/Conflict' }
  /customer/addresses/{addressId}:
    parameters:
      - name: addressId
        in: path
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    patch:
      tags: [Customer]
      operationId: updateCustomerSavedAddress
      summary: Update an owned saved address
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/CustomerSavedAddressPatch' }
      responses:
        '200':
          description: Saved address updated.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data: { $ref: '#/components/schemas/CustomerSavedAddress' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
    delete:
      tags: [Customer]
      operationId: deleteCustomerSavedAddress
      summary: Delete an owned saved address
      x-implementation-status: implemented
      security:
        - bearerAuth: []
      responses:
        '200':
          description: Saved address deleted.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { const: true }
                  data:
                    type: object
                    required: [id, deleted]
                    properties:
                      id: { type: string }
                      deleted: { const: true }
        '401': { $ref: '#/components/responses/Unauthorized' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }

  /customer/transport-partners:
    get:
      operationId: listCustomerTransportPartners
      summary: List approved public transport partners
      tags: [Customer]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - in: query
          name: page
          schema: { type: integer, minimum: 1, default: 1 }
        - in: query
          name: limit
          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
      responses:
        '200':
          description: Approved public profiles and currently published parcel corridors.
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success: { type: boolean, const: true }
                  data:
                    type: object
                    required: [items, pagination]
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                          required: [displayName, description, coverageCorridors]
                          properties:
                            displayName: { type: string }
                            description: { type: string }
                            logoUrl: { type: string, nullable: true }
                            websiteUrl: { type: string, nullable: true }
                            coverageCorridors: { type: array, items: { type: string } }
                      pagination: { type: object }
  /customer/transport-partners/compare-prices:
    post:
      operationId: comparePublicTransportPartnerPrices
      summary: Compare public contracted partner prices without creating a booking quote
      tags: [Customer]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [pickup, destination, packages]
              properties:
                pickup: { $ref: '#/components/schemas/Coordinates' }
                destination: { $ref: '#/components/schemas/Coordinates' }
                currency: { type: string, default: NGN, minLength: 3, maxLength: 3 }
                packages:
                  type: array
                  minItems: 1
                  maxItems: 10
                  items:
                    type: object
                    additionalProperties: false
                    required: [packageCategory, weightGrams]
                    properties:
                      packageCategory: { type: string, minLength: 2, maxLength: 80 }
                      weightGrams: { type: integer, minimum: 1 }
                      lengthMm: { type: integer, minimum: 1 }
                      widthMm: { type: integer, minimum: 1 }
                      heightMm: { type: integer, minimum: 1 }
      responses:
        '200': { description: 'Read-only comparison result. No booking, shipment or quote is created.' }
        '400': { description: Invalid package or coordinate input. }
        '409': { description: Route is not serviceable or cannot be resolved safely. }
  /partner-public-listing/{partnerId}/request:
    parameters:
      - in: path
        name: partnerId
        required: true
        schema: { type: string, minLength: 1, maxLength: 128 }
    put:
      operationId: requestTransportPartnerPublicListing
      summary: Submit an owner-consented public partner profile for admin approval
      tags: [Transport Partners]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [displayName, description, consent]
              properties:
                displayName: { type: string, minLength: 2, maxLength: 160 }
                description: { type: string, minLength: 20, maxLength: 1200 }
                logoUrl: { type: string, format: uri, nullable: true }
                websiteUrl: { type: string, format: uri, nullable: true }
                consent: { type: boolean, const: true }
      responses:
        '200': { description: Public listing consent recorded and submitted for admin review. }
        '403': { description: An active verified partner owner is required. }
    delete:
      operationId: withdrawTransportPartnerPublicListing
      summary: Withdraw consent and immediately unpublish a partner profile
      tags: [Transport Partners]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      responses:
        '200': { description: Listing consent withdrawn. }
        '404': { description: No partner public profile exists. }
  /admin/partner-public-listings:
    get:
      operationId: listPendingTransportPartnerPublicListings
      summary: List consented partner profiles awaiting admin review
      tags: [Admin, Transport Partners]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      responses:
        '200': { description: Pending public partner listings. }
  /admin/partner-public-listings/{partnerId}:
    patch:
      operationId: reviewTransportPartnerPublicListing
      summary: Approve or reject a partner public listing
      tags: [Admin, Transport Partners]
      security: [{ bearerAuth: [] }]
      x-implementation-status: implemented
      parameters:
        - in: path
          name: partnerId
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              additionalProperties: false
              required: [decision, reason]
              properties:
                decision: { type: string, enum: [APPROVED, REJECTED] }
                reason: { type: string, minLength: 5, maxLength: 1000 }
      responses:
        '200': { description: Public listing review recorded. }
        '409': { description: Listing is not pending or partner is ineligible. }
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  parameters:
    IdempotencyKey:
      name: Idempotency-Key
      in: header
      required: true
      description: Unique client-generated key for one logical state-changing request.
      schema:
        type: string
        minLength: 8
        maxLength: 128
    BookingId:
      name: bookingId
      in: path
      required: true
      schema:
        type: string
        minLength: 1
  responses:
    ValidationError:
      description: Request validation failed.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
    Unauthorized:
      description: Authentication is missing or invalid.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
    Forbidden:
      description: Caller is authenticated but not allowed to access this resource.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
    NotFound:
      description: Resource does not exist or is not visible to the caller.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
    Conflict:
      description: The request conflicts with the current resource state.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
    Success:
      description: The request completed successfully.
      content:
        application/json:
          schema:
            type: object
            additionalProperties: true
    RateLimited:
      description: Rate limit exceeded.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/ErrorResponse'
  schemas:
    CustomerSavedAddress:
      type: object
      additionalProperties: false
      required: [id, label, formattedAddress, latitude, longitude, stateId, lgaId, apartmentOrUnit, floor, deliveryInstructions, isPreferredPickup, createdAt, updatedAt]
      properties:
        id: { type: string }
        label: { type: string, minLength: 1, maxLength: 50 }
        formattedAddress: { type: string, minLength: 3, maxLength: 500 }
        latitude: { type: number, minimum: -90, maximum: 90 }
        longitude: { type: number, minimum: -180, maximum: 180 }
        stateId: { type: [string, "null"], maxLength: 128 }
        lgaId: { type: [string, "null"], maxLength: 128 }
        apartmentOrUnit: { type: [string, "null"], maxLength: 160 }
        floor: { type: [string, "null"], maxLength: 80 }
        deliveryInstructions: { type: [string, "null"], maxLength: 1000 }
        isPreferredPickup: { type: boolean }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
    CustomerSavedAddressInput:
      type: object
      additionalProperties: false
      required: [label, formattedAddress, latitude, longitude]
      properties:
        label: { type: string, minLength: 1, maxLength: 50 }
        formattedAddress: { type: string, minLength: 3, maxLength: 500 }
        latitude: { type: number, minimum: -90, maximum: 90 }
        longitude: { type: number, minimum: -180, maximum: 180 }
        stateId: { type: [string, "null"], maxLength: 128 }
        lgaId: { type: [string, "null"], maxLength: 128 }
        apartmentOrUnit: { type: [string, "null"], maxLength: 160 }
        floor: { type: [string, "null"], maxLength: 80 }
        deliveryInstructions: { type: [string, "null"], maxLength: 1000 }
        isPreferredPickup: { type: boolean, default: false }
    CustomerSavedAddressPatch:
      type: object
      additionalProperties: false
      minProperties: 1
      properties:
        label: { type: string, minLength: 1, maxLength: 50 }
        formattedAddress: { type: string, minLength: 3, maxLength: 500 }
        latitude: { type: number, minimum: -90, maximum: 90 }
        longitude: { type: number, minimum: -180, maximum: 180 }
        stateId: { type: [string, "null"], maxLength: 128 }
        lgaId: { type: [string, "null"], maxLength: 128 }
        apartmentOrUnit: { type: [string, "null"], maxLength: 160 }
        floor: { type: [string, "null"], maxLength: 80 }
        deliveryInstructions: { type: [string, "null"], maxLength: 1000 }
        isPreferredPickup: { type: boolean }
    HubOperationEvidence:
      type: object
      additionalProperties: false
      required: [uri]
      properties:
        uri: { type: string, format: uri, maxLength: 2048 }
        type: { type: string, enum: [IMAGE, VIDEO, DOCUMENT], default: IMAGE }
        capturedAt: { type: string, format: date-time }
        note: { type: string, maxLength: 300 }
    PartnerMembershipList:
      type: object
      required: [items]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/PartnerMembershipResource' }
    PartnerMembershipResource:
      type: object
      required: [id, role, isActive, partner]
      properties:
        id: { type: string }
        role: { type: string, enum: [OWNER, OPERATIONS, DISPATCHER] }
        isActive: { type: boolean }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
        partner:
          type: object
          required: [id, displayName, status, verificationStatus]
          properties:
            id: { type: string }
            displayName: { type: string }
            status: { type: string }
            verificationStatus: { type: string }
    HubMembershipList:
      type: object
      required: [items]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/HubMembershipResource' }
    HubMembershipResource:
      type: object
      required: [id, role, isActive, hubPoint]
      properties:
        id: { type: string }
        role: { type: string, enum: [MANAGER, OPERATOR] }
        isActive: { type: boolean }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
        hubPoint:
          type: object
          required: [id, name, status, address, serviceZoneId]
          properties:
            id: { type: string }
            name: { type: string }
            status: { type: string }
            address: { type: string }
            serviceZoneId: { type: string }
    AdminUserSearchResult:
      type: object
      required: [items, pagination]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/AdminUserResource' }
        pagination: { $ref: '#/components/schemas/PageMetadata' }
    AdminUserResource:
      type: object
      required: [id, fullName, role, status, createdAt]
      properties:
        id: { type: string }
        fullName: { type: string }
        email: { type: [string, 'null'], format: email }
        phone: { type: [string, 'null'] }
        role: { type: string, enum: [CUSTOMER, DRIVER, ADMIN, SUPPORT, PARTNER_OPERATOR, HUB_OPERATOR] }
        status: { type: string, enum: [PENDING, ACTIVE, SUSPENDED, CLOSED] }
        emailVerifiedAt: { type: [string, 'null'], format: date-time }
        phoneVerifiedAt: { type: [string, 'null'], format: date-time }
        createdAt: { type: string, format: date-time }
    AdminQuoteSearchResult:
      type: object
      required: [items, pagination]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/AdminQuoteResource' }
        pagination: { $ref: '#/components/schemas/PageMetadata' }
    AdminQuoteResource:
      type: object
      required: [id, version, status, currency, transportChargeMinor, totalCustomerChargeMinor, expiresAt, offeredAt, booking]
      properties:
        id: { type: string }
        version: { type: integer }
        status: { type: string, enum: [OFFERED, ACCEPTED, REJECTED, EXPIRED, SUPERSEDED] }
        currency: { type: string }
        transportChargeMinor: { type: string, pattern: '^[0-9]+$' }
        collectionChargeMinor: { type: string, pattern: '^[0-9]+$' }
        hubHandlingChargeMinor: { type: string, pattern: '^[0-9]+$' }
        destinationDeliveryChargeMinor: { type: string, pattern: '^[0-9]+$' }
        platformChargeMinor: { type: string, pattern: '^[0-9]+$' }
        otherChargesMinor: { type: string, pattern: '^[0-9]+$' }
        totalCustomerChargeMinor: { type: string, pattern: '^[0-9]+$' }
        expiresAt: { type: string, format: date-time }
        offeredAt: { type: string, format: date-time }
        acceptedAt: { type: [string, 'null'], format: date-time }
        booking:
          type: object
          required: [id, publicReference, status, paymentStatus, pickupServiceZone, destinationServiceZone]
          properties:
            id: { type: string }
            publicReference: { type: string }
            status: { type: string }
            paymentStatus: { type: string }
            pickupServiceZone:
              type: object
              required: [id, name]
              properties:
                id: { type: string }
                name: { type: string }
            destinationServiceZone:
              type: object
              required: [id, name]
              properties:
                id: { type: string }
                name: { type: string }
        partner:
          oneOf:
            - type: object
              required: [id, displayName]
              properties:
                id: { type: string }
                displayName: { type: string }
            - type: 'null'
    DriverAssignmentSearchResult:
      type: object
      required: [items, pagination]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/DriverAssignmentResource' }
        pagination:
          type: object
          required: [page, limit, hasMore, nextPage]
          properties:
            page: { type: integer }
            limit: { type: integer }
            hasMore: { type: boolean }
            nextPage: { type: [integer, 'null'] }
    PageMetadata:
      type: object
      required: [page, limit, total, totalPages]
      properties:
        page: { type: integer }
        limit: { type: integer }
        total: { type: integer }
        totalPages: { type: integer }
    DriverAssignmentResource:
      type: object
      required: [id, status, agreedFareMinor, currency, vehicle, booking]
      properties:
        id: { type: string }
        status: { type: string, enum: [ACCEPTED, ARRIVED_AT_PICKUP, PICKUP_CONFIRMED, IN_PROGRESS, ARRIVED_AT_DESTINATION] }
        vehicle:
          oneOf:
            - type: 'null'
            - type: object
              required: [id, type, make, model, registrationPlate]
              properties:
                id: { type: string }
                type: { type: string, enum: [BICYCLE, MOTORCYCLE, CAR, VAN, PICKUP, TRUCK] }
                make: { type: [string, 'null'] }
                model: { type: [string, 'null'] }
                registrationPlate: { type: [string, 'null'] }
        agreedFareMinor: { type: string, pattern: '^[0-9]+$' }
        currency: { type: string, minLength: 3, maxLength: 3 }
        acceptedAt: { type: [string, 'null'], format: date-time }
        pickupAt: { type: [string, 'null'], format: date-time }
        startedAt: { type: [string, 'null'], format: date-time }
        completedAt: { type: [string, 'null'], format: date-time }
        booking:
          type: object
          required: [id, publicReference, status, bookingType, pickupAddress, destinationAddress]
          properties:
            id: { type: string }
            publicReference: { type: string }
            status: { type: string }
            bookingType: { type: string, enum: [PARCEL, RIDE] }
            pickupAddress: { type: string }
            destinationAddress: { type: string }
            recipientName: { type: [string, 'null'] }
            recipientPhone: { type: [string, 'null'] }
        deliveryLeg:
          oneOf:
            - type: object
              required: [id, sequence, type, status]
              properties:
                id: { type: string }
                sequence: { type: integer }
                type: { type: string }
                status: { type: string }
            - type: 'null'
    RefundRequest:
      type: object
      additionalProperties: false
      required: [paymentAttemptId, amountMinor, reason]
      properties:
        paymentAttemptId: { type: string, minLength: 1, maxLength: 128 }
        amountMinor: { $ref: '#/components/schemas/PositiveMinorAmount' }
        reason: { type: string, minLength: 10, maxLength: 1000 }
    RefundReview:
      type: object
      additionalProperties: false
      required: [decision, reviewNote]
      properties:
        decision: { type: string, enum: [APPROVE, REJECT] }
        reviewNote: { type: string, minLength: 5, maxLength: 1000 }
    CountryResource:
      type: object
      required: [id, code, name, isActive]
      properties:
        id: { type: string }
        code: { type: string }
        name: { type: string }
        isActive: { type: boolean }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
        _count:
          type: object
          properties:
            states: { type: integer, minimum: 0 }
    StateResource:
      type: object
      required: [id, countryId, code, name, isActive]
      properties:
        id: { type: string }
        countryId: { type: string }
        code: { type: string }
        name: { type: string }
        isActive: { type: boolean }
        country:
          type: object
          properties:
            id: { type: string }
            code: { type: string }
            name: { type: string }
            isActive: { type: boolean }
        _count:
          type: object
          properties:
            lgas: { type: integer, minimum: 0 }
            zones: { type: integer, minimum: 0 }
    LgaResource:
      type: object
      required: [id, stateId, name]
      properties:
        id: { type: string }
        stateId: { type: string }
        code: { type: [string, 'null'] }
        name: { type: string }
        state:
          type: object
          properties:
            id: { type: string }
            code: { type: string }
            name: { type: string }
        _count:
          type: object
          properties:
            zones: { type: integer, minimum: 0 }
    ServiceAvailabilityResource:
      type: object
      required: [id, serviceZoneId, serviceType, isEnabled]
      properties:
        id: { type: string }
        serviceZoneId: { type: string }
        serviceType: { type: string, enum: [PARCEL_DELIVERY, PASSENGER_RIDE, HUB_POINT, BUSINESS_LOGISTICS] }
        isEnabled: { type: boolean }
        startsAt: { type: [string, 'null'], format: date-time }
        endsAt: { type: [string, 'null'], format: date-time }
        config: { type: [object, 'null'], additionalProperties: true }
    GeoJSONPosition:
      type: array
      minItems: 2
      maxItems: 2
      items: { type: number }
      description: '[longitude, latitude] in WGS 84 order; backend enforces coordinate ranges and finite values.'
    GeoJSONLinearRing:
      type: array
      minItems: 4
      items: { $ref: '#/components/schemas/GeoJSONPosition' }
      description: Backend additionally requires closure and non-zero area.
    GeoJSONPolygon:
      type: object
      required: [type, coordinates]
      properties:
        type: { const: Polygon }
        coordinates:
          type: array
          minItems: 1
          items: { $ref: '#/components/schemas/GeoJSONLinearRing' }
      additionalProperties: true
    GeoJSONMultiPolygon:
      type: object
      required: [type, coordinates]
      properties:
        type: { const: MultiPolygon }
        coordinates:
          type: array
          minItems: 1
          items:
            type: array
            minItems: 1
            items: { $ref: '#/components/schemas/GeoJSONLinearRing' }
      additionalProperties: true
    ServiceZoneResource:
      type: object
      required: [id, stateId, code, name, isActive]
      properties:
        id: { type: string }
        stateId: { type: string }
        lgaId: { type: [string, 'null'] }
        code: { type: string }
        name: { type: string }
        boundaryGeoJson: { type: [object, 'null'], additionalProperties: true }
        isActive: { type: boolean }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
    ServiceZoneAdminResource:
      allOf:
        - $ref: '#/components/schemas/ServiceZoneResource'
        - type: object
          properties:
            state:
              type: object
              properties:
                id: { type: string }
                code: { type: string }
                name: { type: string }
                country: { type: object }
            lga:
              oneOf:
                - $ref: '#/components/schemas/LgaResource'
                - type: 'null'
            availability:
              type: array
              items: { $ref: '#/components/schemas/ServiceAvailabilityResource' }
    ReadinessErrorResponse:
      type: object
      required: [success, data, error]
      properties:
        success: { const: false }
        data:
          type: object
          required: [service, status, dependencies, timestamp]
          properties:
            service: { type: string, const: logistic-hub-api }
            status: { type: string, const: not_ready }
            dependencies:
              type: object
              required: [database]
              properties:
                database:
                  type: object
                  required: [status]
                  properties:
                    status: { type: string, const: unavailable }
            timestamp: { type: string, format: date-time }
        error:
          type: object
          required: [code, message]
          properties:
            code: { type: string, const: DEPENDENCY_UNAVAILABLE }
            message: { type: string }
    HealthResponse:
      type: object
      required: [success, data]
      properties:
        success: { const: true }
        data:
          type: object
          required: [service, status, uptimeSeconds, timestamp, environment, paymentsEnabled]
          properties:
            service: { type: string, const: logistic-hub-api }
            status: { type: string, const: ok }
            uptimeSeconds: { type: integer, minimum: 0 }
            timestamp: { type: string, format: date-time }
            environment: { type: string }
            paymentsEnabled: { type: boolean, const: false }
    ErrorResponse:
      type: object
      required: [success, error]
      properties:
        success:
          const: false
        error:
          type: object
          required: [code, message]
          properties:
            code:
              type: string
            message:
              type: string
            details:
              type: array
              items:
                type: object
                properties:
                  path:
                    type: array
                    items:
                      oneOf:
                        - type: string
                        - type: integer
                  message:
                    type: string
    MinorAmount:
      type: string
      pattern: '^[0-9]+$'
      description: Non-negative integer minor units serialized as a decimal string.
      examples: ['430000']
    ShipmentQuoteResource:
      type: object
      required: [id, parcelBookingId, version, status, currency, transportChargeMinor, collectionChargeMinor, hubHandlingChargeMinor, destinationDeliveryChargeMinor, platformChargeMinor, otherChargesMinor, totalCustomerChargeMinor, chargeBreakdown, expiresAt, offeredAt, acceptedAt]
      properties:
        id: { type: string }
        parcelBookingId: { type: string }
        version: { type: integer, minimum: 1 }
        status: { type: string, enum: [OFFERED, ACCEPTED, REJECTED, EXPIRED, SUPERSEDED] }
        currency: { type: string, minLength: 3, maxLength: 3 }
        transportChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        collectionChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        hubHandlingChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        destinationDeliveryChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        platformChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        otherChargesMinor: { $ref: '#/components/schemas/MinorAmount' }
        totalCustomerChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
        chargeBreakdown:
          type: object
          additionalProperties: true
          description: Immutable itemized charge snapshot; all monetary values are decimal strings in minor units.
        expiresAt: { type: string, format: date-time }
        offeredAt: { type: string, format: date-time }
        acceptedAt: { type: [string, 'null'], format: date-time }
    ShipmentQuoteList:
      type: object
      required: [items, latestAssessment]
      properties:
        items:
          type: array
          items: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        latestAssessment:
          oneOf:
            - $ref: '#/components/schemas/CustomerQuoteAssessmentResource'
            - type: 'null'
    CustomerQuoteAssessmentResource:
      type: object
      required: [status, assessedAt]
      properties:
        status:
          type: string
          enum: [QUOTED, SERVICE_UNAVAILABLE, REQUIRES_MEASUREMENT, REQUIRES_OPERATIONAL_PRICING, NO_COVERAGE, PRICING_AMBIGUOUS]
        source:
          type: string
          enum: [PLATFORM_ROUTE_RATE, PARTNER_RATE_CARD, PLATFORM_OPERATIONAL_TARIFF]
        routeMode:
          type: [string, 'null']
          enum: [LOCAL_DIRECT, END_TO_END, HUB_ASSISTED, null]
        packageCount: { type: integer, minimum: 1 }
        estimatedTransitMinutes: { type: [integer, 'null'] }
        reason: { type: string }
        assessedAt: { type: string, format: date-time }
    ShipmentRoutePlan:
      type: object
      required: [routeMode, legs]
      properties:
        routeMode: { type: string, enum: [LOCAL_DIRECT, HUB_ASSISTED, END_TO_END] }
        originHub:
          oneOf:
            - type: object
              required: [id, name]
              properties: { id: { type: string }, name: { type: string } }
            - type: 'null'
        destinationHub:
          oneOf:
            - type: object
              required: [id, name]
              properties: { id: { type: string }, name: { type: string } }
            - type: 'null'
        legs:
          type: array
          items:
            type: object
            required: [id, sequence, type, status, originServiceZoneId, destinationServiceZoneId, originHubPointId, destinationHubPointId]
            properties:
              id: { type: string }
              sequence: { type: integer, minimum: 1 }
              type: { type: string, enum: [DIRECT, LOCAL_PICKUP, HUB_TRANSFER, INTERSTATE_TRANSPORT, FINAL_MILE] }
              status: { type: string, enum: [PLANNED, READY_FOR_ASSIGNMENT, AWAITING_PAYMENT, ASSIGNED, PICKUP_VERIFICATION_PENDING, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, FAILED, CANCELLED] }
              originServiceZoneId: { type: string }
              destinationServiceZoneId: { type: string }
              originHubPointId: { type: [string, 'null'] }
              destinationHubPointId: { type: [string, 'null'] }
    ShipmentQuoteAcceptance:
      type: object
      required: [quote, booking, deliveryPlan]
      properties:
        quote: { $ref: '#/components/schemas/ShipmentQuoteResource' }
        booking:
          type: object
          required: [id, publicReference, status, paymentStatus, currency, customerPayableMinor]
          properties:
            id: { type: string }
            publicReference: { type: string }
            status: { type: string, enum: [DRAFT, MATCHING, AWAITING_CUSTOMER_ACCEPTANCE, AWAITING_PAYMENT, PAYMENT_PENDING, AWAITING_PARTNER_ASSIGNMENT, DRIVER_ASSIGNED, PICKUP_VERIFICATION_PENDING, PICKED_UP, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, CANCELLATION_PENDING, CANCELLED, FAILED] }
            paymentStatus: { type: string, enum: [INITIALIZED, PENDING, SUCCEEDED, FAILED, ABANDONED, REVERSED] }
            currency: { type: string, minLength: 3, maxLength: 3 }
            customerPayableMinor: { $ref: '#/components/schemas/MinorAmount' }
        deliveryPlan:
          oneOf:
            - $ref: '#/components/schemas/ShipmentRoutePlan'
            - type: 'null'
    PositiveMinorAmount:
      type: string
      pattern: '^[1-9][0-9]*$'
      description: Positive integer minor units serialized as a decimal string.
    Coordinates:
      type: object
      additionalProperties: false
      required: [latitude, longitude]
      properties:
        latitude:
          type: number
          minimum: -90
          maximum: 90
        longitude:
          type: number
          minimum: -180
          maximum: 180
    DriverServiceCapability:
      type: string
      enum: [LOCAL_DISPATCH, PICKUP_COLLECTION, FINAL_MILE_DELIVERY]
      description: Parcel-logistics capability only; passenger rides, hub transfers and interstate partner execution are excluded.
    CapabilityApprovalStatus:
      type: string
      enum: [REQUESTED, APPROVED, REJECTED, SUSPENDED, REVOKED]
    ServiceType:
      type: string
      enum: [PARCEL_DELIVERY, PASSENGER_RIDE, HUB_POINT, BUSINESS_LOGISTICS]
    ServiceZone:
      type: object
      required: [id, code, name, countryCode, stateCode, stateName, isActive, services]
      properties:
        id:
          type: string
        code:
          type: string
        name:
          type: string
        countryCode:
          type: string
          const: NG
        stateCode:
          type: string
          examples: [NG-LA]
        stateName:
          type: string
        lgaCode:
          type: string
        lgaName:
          type: string
        isActive:
          type: boolean
          const: true
        services:
          type: array
          items:
            type: object
            required: [serviceType, isEnabled]
            properties:
              serviceType:
                $ref: '#/components/schemas/ServiceType'
              isEnabled:
                type: boolean
    PlacesAutocompleteResult:
      type: object
      required: [suggestions]
      properties:
        suggestions:
          type: array
          maxItems: 5
          items:
            type: object
            required: [placeId, text, types]
            properties:
              placeId: { type: string }
              text: { type: string }
              mainText: { type: string }
              secondaryText: { type: string }
              types:
                type: array
                items: { type: string }
    PlaceDetailsResult:
      type: object
      required: [placeId, formattedAddress, location, countryCode, addressComponents]
      properties:
        placeId: { type: string }
        formattedAddress: { type: string }
        location:
          $ref: '#/components/schemas/Coordinates'
        countryCode: { type: string, const: NG }
        addressComponents:
          type: array
          items:
            type: object
            required: [longText, shortText, types]
            properties:
              longText: { type: string }
              shortText: { type: string }
              types:
                type: array
                items: { type: string }
    GeocodeResult:
      type: object
      required: [formattedAddress, location]
      properties:
        formattedAddress:
          type: string
        location:
          $ref: '#/components/schemas/Coordinates'
        placeId:
          type: string
    RouteResult:
      type: object
      required: [distanceMeters, durationSeconds]
      properties:
        distanceMeters:
          type: integer
          minimum: 0
        durationSeconds:
          type: integer
          minimum: 0
        encodedPolyline:
          type: string
    ParcelBookingCreated:
      type: object
      required: [id, publicReference, status, paymentStatus, currency, pickupServiceZoneId, destinationServiceZoneId, createdAt]
      properties:
        id:
          type: string
        publicReference:
          type: string
        status:
          type: string
          const: DRAFT
        paymentStatus:
          type: string
          const: INITIALIZED
        currency:
          type: string
          const: NGN
        pickupServiceZoneId:
          type: string
        destinationServiceZoneId:
          type: string
        createdAt:
          type: string
          format: date-time
    ParcelBookingResource:
      type: object
      required: [id, publicReference, status, paymentStatus, currency, pickupServiceZoneId, destinationServiceZoneId, createdAt, updatedAt]
      properties:
        id:
          type: string
        publicReference:
          type: string
        status:
          type: string
          enum: [DRAFT, MATCHING, AWAITING_CUSTOMER_ACCEPTANCE, AWAITING_PAYMENT, PAYMENT_PENDING, AWAITING_PARTNER_ASSIGNMENT, DRIVER_ASSIGNED, PICKUP_VERIFICATION_PENDING, PICKED_UP, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, CANCELLATION_PENDING, CANCELLED, FAILED]
        paymentStatus:
          type: string
          enum: [INITIALIZED, PENDING, SUCCEEDED, FAILED, ABANDONED, REVERSED]
        currency:
          type: string
          const: NGN
        pickupServiceZoneId:
          type: string
        destinationServiceZoneId:
          type: string
        pickupAddress:
          type: string
        pickupInstructions:
          type: [string, "null"]
        pickup:
          $ref: '#/components/schemas/Coordinates'
        destinationAddress:
          type: string
        destinationInstructions:
          type: [string, "null"]
        destination:
          $ref: '#/components/schemas/Coordinates'
        recipientName:
          type: string
        recipientPhone:
          type: string
        parcelCategory:
          type: string
        parcelDescription:
          type: string
        parcelSize:
          type: string
        declaredValueMinor:
          $ref: '#/components/schemas/MinorAmount'
        handlingInstructions:
          type: string
        driverFareMinor:
          $ref: '#/components/schemas/MinorAmount'
        connectionFeeMinor:
          $ref: '#/components/schemas/MinorAmount'
        otherChargesMinor:
          $ref: '#/components/schemas/MinorAmount'
        customerPayableMinor:
          $ref: '#/components/schemas/MinorAmount'
        createdAt:
          type: string
          format: date-time
        updatedAt:
          type: string
          format: date-time
    IntegrationPackingEvidence:
      type: object
      additionalProperties: false
      required: [id, slot, version, actorReference, originalName, mimeType, sizeBytes, sha256, uploadedAt]
      properties:
        id: { type: string }
        slot:
          type: string
          enum: [CONTENTS_OVERVIEW, PRODUCT_DETAILS, QUANTITY_CHECK, SEALED_PARCEL]
        version: { type: integer, minimum: 1 }
        actorReference: { type: string }
        originalName: { type: string }
        mimeType:
          type: string
          enum: [image/jpeg, image/png, image/webp]
        sizeBytes: { type: string, pattern: "^[1-9][0-9]*$" }
        sha256: { type: string, pattern: "^[a-f0-9]{64}$" }
        uploadedAt: { type: string, format: date-time }
        replay: { type: boolean }
        shipmentReference: { type: string }
    IntegrationWebhookEndpoint:
      type: object
      additionalProperties: false
      required: [id, url, eventTypes, status, secretVersion, createdAt, updatedAt]
      properties:
        id: { type: string }
        url: { type: string, format: uri }
        description: { type: [string, 'null'] }
        eventTypes:
          type: array
          items: { type: string }
        status: { type: string, enum: [ACTIVE, SUSPENDED, REVOKED] }
        secretVersion: { type: integer, minimum: 1 }
        revokedAt: { type: [string, 'null'], format: date-time }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
    IntegrationShipmentResource:
      type: object
      required: [id, reference, externalFulfillmentReference, status, paymentStatus, currency, customerChargeMinor, packages, deliveryLegs, paymentAttestation]
      properties:
        id: { type: string }
        reference: { type: string }
        externalFulfillmentReference: { type: string }
        status: { type: string }
        paymentStatus: { type: string }
        dispatchAuthorizedAt: { type: [string, 'null'], format: date-time }
        packingEvidenceFrozenAt: { type: [string, 'null'], format: date-time }
        currency: { type: string }
        customerChargeMinor:
          oneOf:
            - $ref: '#/components/schemas/MinorAmount'
            - type: 'null'
        routeMode: { type: [string, 'null'] }
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
        packages:
          type: array
          items:
            type: object
            required: [sequence, category, dimensionsMm]
            properties:
              sequence: { type: integer, minimum: 0 }
              externalPackageReference: { type: [string, 'null'] }
              category: { type: string }
              description: { type: [string, 'null'] }
              weightGrams: { type: [integer, 'null'] }
              dimensionsMm:
                type: object
                required: [length, width, height]
                properties:
                  length: { type: [integer, 'null'] }
                  width: { type: [integer, 'null'] }
                  height: { type: [integer, 'null'] }
              assessmentStatus: { type: string }
              assessmentSource: { type: string }
              assessedAt: { type: string, format: date-time }
        deliveryLegs:
          type: array
          items:
            type: object
            required: [id, sequence, type, status]
            properties:
              id: { type: string }
              sequence: { type: integer, minimum: 1 }
              type: { type: string }
              status: { type: string }
              origin: { type: [object, 'null'], additionalProperties: true }
              destination: { type: [object, 'null'], additionalProperties: true }
              plannedAt: { type: [string, 'null'], format: date-time }
              assignedAt: { type: [string, 'null'], format: date-time }
              pickedUpAt: { type: [string, 'null'], format: date-time }
              startedAt: { type: [string, 'null'], format: date-time }
              completedAt: { type: [string, 'null'], format: date-time }
              failureReason: { type: [string, 'null'] }
        acceptedQuote:
          oneOf:
            - type: object
              required: [version, status, currency, customerChargeMinor]
              properties:
                version: { type: integer }
                status: { type: string, const: ACCEPTED }
                currency: { type: string }
                customerChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
                acceptedAt: { type: [string, 'null'], format: date-time }
            - type: 'null'
        paymentAttestation:
          type: object
          required: [status]
          properties:
            status: { type: string, enum: [ATTESTED, NOT_RECORDED] }
            provider: { type: string }
            verifiedAt: { type: string, format: date-time }
            attestedAt: { type: string, format: date-time }
            deliveryChargeMinor: { $ref: '#/components/schemas/MinorAmount' }
            currency: { type: string }
      description: |
        Client-scoped shipment view. Intentionally excludes internal partner/logistics costs,
        package declared values, recipient contact details and full pickup/destination addresses.
    DeliveryLegResource:
      type: object
      required: [id, sequence, type, status, origin, destination, assignment]
      properties:
        id: { type: string }
        sequence: { type: integer, minimum: 1 }
        type:
          type: string
          enum: [DIRECT, LOCAL_PICKUP, HUB_TRANSFER, INTERSTATE_TRANSPORT, FINAL_MILE]
        status:
          type: string
          enum: [PLANNED, READY_FOR_ASSIGNMENT, AWAITING_PAYMENT, ASSIGNED, PICKUP_VERIFICATION_PENDING, IN_TRANSIT, DELIVERY_VERIFICATION_PENDING, COMPLETED, FAILED, CANCELLED]
        origin:
          $ref: '#/components/schemas/ServiceZoneSummary'
        destination:
          $ref: '#/components/schemas/ServiceZoneSummary'
        originHub:
          oneOf:
            - type: object
              required: [id, name]
              properties:
                id: { type: string }
                name: { type: string }
            - type: 'null'
        destinationHub:
          oneOf:
            - type: object
              required: [id, name]
              properties:
                id: { type: string }
                name: { type: string }
            - type: 'null'
        plannedAt: { type: string, format: date-time, nullable: true }
        assignedAt: { type: string, format: date-time, nullable: true }
        pickedUpAt: { type: string, format: date-time, nullable: true }
        startedAt: { type: string, format: date-time, nullable: true }
        completedAt: { type: string, format: date-time, nullable: true }
        failureReason: { type: string, nullable: true }
        assignment:
          oneOf:
            - $ref: '#/components/schemas/DeliveryLegAssignmentSummary'
            - type: 'null'
        operationalExecutionType:
          type: string
          enum: [PLATFORM_MANAGED_DRIVER, PARTNER]
          description: Admin-only executor metadata for one-off operational quotes.
        operationalPartnerId:
          type: string
          description: Admin-only partner pinned to this operational leg.
        partnerAssignment:
          oneOf:
            - type: object
              required: [id, status, partner]
              properties:
                id: { type: string }
                status: { type: string }
                partner:
                  type: object
                  required: [id, displayName]
                  properties:
                    id: { type: string }
                    displayName: { type: string }
            - type: 'null'
          description: Admin-only partner assignment state for operational legs.
        createdAt: { type: string, format: date-time }
        updatedAt: { type: string, format: date-time }
    PartnerAssignmentServiceZone:
      type: object
      required: [id, name, state]
      properties:
        id: { type: string }
        name: { type: string }
        state:
          type: object
          required: [code, name]
          properties:
            code: { type: string }
            name: { type: string }
    PartnerAssignmentHub:
      type: object
      required: [id, name, address]
      properties:
        id: { type: string }
        name: { type: string }
        address: { type: string }
    AssignmentLocation:
      type: object
      required: [serviceZone, hub, address, latitude, longitude]
      properties:
        serviceZone:
          $ref: '#/components/schemas/ServiceZoneSummary'
        hub:
          oneOf:
            - type: object
              required: [id, name, address]
              properties:
                id: { type: string }
                name: { type: string }
                address: { type: string }
            - type: 'null'
        address: { type: string }
        latitude: { type: string }
        longitude: { type: string }
    DeliveryLegAssignmentSummary:
      type: object
      required: [id, status]
      properties:
        id: { type: string }
        status:
          type: string
          enum: [AWAITING_PAYMENT, ACCEPTED, ARRIVED_AT_PICKUP, PICKUP_CONFIRMED, IN_PROGRESS, ARRIVED_AT_DESTINATION, COMPLETED, CANCELLED, FAILED]
        acceptedAt: { type: string, format: date-time, nullable: true }
        pickupAt: { type: string, format: date-time, nullable: true }
        startedAt: { type: string, format: date-time, nullable: true }
        completedAt: { type: string, format: date-time, nullable: true }
    FareOffer:
      type: object
      required: [id, status, proposedFareMinor, currency, expiresAt, createdAt]
      properties:
        id:
          type: string
        status:
          type: string
          enum: [OFFERED, ACCEPTED, DECLINED, EXPIRED, WITHDRAWN]
        proposedFareMinor:
          $ref: '#/components/schemas/PositiveMinorAmount'
        currency:
          type: string
          const: NGN
        expiresAt:
          type: string
          format: date-time
        createdAt:
          type: string
          format: date-time
        driver:
          $ref: '#/components/schemas/DriverSummary'
    DriverSummary:
      type: object
      required: [displayName, completedJobs]
      properties:
        displayName:
          type: string
          description: Public display name; do not expose the driver's full legal name by default.
        averageRating:
          type: string
          nullable: true
        completedJobs:
          type: integer
          minimum: 0
        vehicleType:
          type: string
          enum: [BICYCLE, MOTORCYCLE, CAR, VAN, PICKUP, TRUCK]
    HubOpeningHours:
      type: object
      additionalProperties: false
      required: [MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY]
      properties:
        MONDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        TUESDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        WEDNESDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        THURSDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        FRIDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        SATURDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
        SUNDAY: { $ref: '#/components/schemas/HubOpeningSlots' }
    HubOpeningSlots:
      type: array
      maxItems: 3
      items:
        type: object
        additionalProperties: false
        required: [opensAt, closesAt]
        properties:
          opensAt:
            type: string
            pattern: "^[0-9]{2}:[0-9]{2}$"
          closesAt:
            type: string
            pattern: "^[0-9]{2}:[0-9]{2}$"
    HubCapacityConfig:
      type: object
      additionalProperties: false
      required: [maxParcels]
      properties:
        maxParcels: { type: integer, minimum: 1, maximum: 100000 }
        maxWeightGrams: { type: integer, minimum: 1, maximum: 100000000 }
        maxVolumeCm3: { type: integer, minimum: 1, maximum: 1000000000 }
    FareProposalResult:
      type: object
      required: [offerId, vehicleId, proposedFareMinor, currency, status]
      properties:
        offerId: { type: string }
        vehicleId: { type: string }
        proposedFareMinor:
          $ref: '#/components/schemas/PositiveMinorAmount'
        currency: { type: string, const: NGN }
        status: { type: string, const: OFFERED }
        replay: { type: boolean }
    DriverOfferResource:
      type: object
      required: [id, currency, expiresAt, createdAt, booking]
      properties:
        id:
          type: string
        currency:
          type: string
          const: NGN
        expiresAt:
          type: string
          format: date-time
        createdAt:
          type: string
          format: date-time
        booking:
          type: object
          required: [id, publicReference, currency, parcelCategory, parcelSize, pickupServiceZone, destinationServiceZone]
          properties:
            id: { type: string }
            publicReference: { type: string }
            currency: { type: string, const: NGN }
            parcelCategory: { type: string }
            parcelSize: { type: string }
            pickupServiceZone:
              $ref: '#/components/schemas/ServiceZoneSummary'
            destinationServiceZone:
              $ref: '#/components/schemas/ServiceZoneSummary'
      description: Driver-facing offer intentionally omits exact pickup/destination addresses, coordinates, and recipient contact details until assignment.
    ServiceZoneSummary:
      type: object
      required: [name]
      properties:
        name: { type: string }
    LocationSummary:
      type: object
      required: [address, coordinates]
      properties:
        address:
          type: string
        coordinates:
          $ref: '#/components/schemas/Coordinates'
    AcceptedQuote:
      type: object
      required: [bookingId, status, assignmentId, deliveryLegId, driverFareMinor, connectionFeeMinor, otherChargesMinor, customerPayableMinor, currency, paymentExpiresAt]
      properties:
        bookingId: { type: string }
        status:
          type: string
          const: AWAITING_PAYMENT
        assignmentId: { type: string }
        deliveryLegId: { type: string }
        driverFareMinor:
          $ref: '#/components/schemas/PositiveMinorAmount'
        connectionFeeMinor:
          $ref: '#/components/schemas/MinorAmount'
        otherChargesMinor:
          $ref: '#/components/schemas/MinorAmount'
        customerPayableMinor:
          $ref: '#/components/schemas/MinorAmount'
        currency: { type: string, const: NGN }
        paymentExpiresAt:
          type: string
          format: date-time
        replay: { type: boolean }
      description: Driver reservation expiry while the customer completes payment; it is distinct from the original driver offer expiry.
    PaymentInitialization:
      type: object
      required: [id, status, amountMinor, currency]
      properties:
        id:
          type: string
        status:
          type: string
          enum: [INITIALIZED, PENDING]
        amountMinor:
          $ref: '#/components/schemas/MinorAmount'
        currency:
          type: string
          const: NGN
        authorizationUrl:
          type: string
          format: uri
          description: Provider-hosted checkout URL; omitted if not available.
    PaymentStatusResource:
      type: object
      required: [id, provider, status, amountMinor, currency, initializedAt]
      properties:
        id: { type: string }
        provider: { type: string, enum: [PAYSTACK] }
        status: { type: string, enum: [INITIALIZED, PENDING, SUCCEEDED, FAILED, ABANDONED, REVERSED] }
        amountMinor: { $ref: '#/components/schemas/MinorAmount' }
        currency: { type: string, minLength: 3, maxLength: 3 }
        initializedAt: { type: string, format: date-time }
        verifiedAt: { type: [string, 'null'], format: date-time }
        failedAt: { type: [string, 'null'], format: date-time }
        booking:
          oneOf:
            - type: object
              required: [id, publicReference, bookingType, status, paymentStatus]
              properties:
                id: { type: string }
                publicReference: { type: string }
                bookingType: { type: string, enum: [PARCEL, RIDE] }
                status: { type: string }
                paymentStatus: { type: string }
            - type: 'null'


test("hub registration requires a reason and audits it without persisting it on the hub", async () => {
  assert.equal(createHubPointAdminSchema.safeParse({
    serviceZoneId: "zone-1", name: "New Hub", address: "12 Allen Avenue, Ikeja",
    latitude: 6.6, longitude: 3.35,
  }).success, false);
  const zone = { id: "zone-1", isActive: true, state: { isActive: true, country: { isActive: true } } };
  let createdData;
  let auditData;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    hubPoint: { create: async ({ data }) => { createdData = data; return { id: "hub-new", ...data }; } },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-new", ...data }; } },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await service.create({
    serviceZoneId: "zone-1", name: "New Hub", address: "12 Allen Avenue, Ikeja",
    latitude: 6.6, longitude: 3.35, reason: "Registering a new platform-operated hub",
  }, "admin-1");
  assert.equal(createdData.reason, undefined);
  assert.equal(auditData.reason, "Registering a new platform-operated hub");
  assert.equal(auditData.actorUserId, "admin-1");
});

test("public-service settings require and transactionally audit a reason", async () => {
  assert.equal(hubPublicServiceAdminSchema.safeParse({
    isDiscoverable: false, acceptsDropOff: false, supportsCollection: false,
  }).success, false);
  const before = { isDiscoverable: false, acceptsDropOff: false, supportsCollection: false };
  let upsertData;
  let auditData;
  const tx = {
    hubPoint: { findUnique: async () => ({ id: "hub-1", publicServices: [before] }) },
    hubPublicService: { upsert: async ({ create }) => { upsertData = create; return { ...create }; } },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; } },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await service.updatePublicService("hub-1", {
    isDiscoverable: true, acceptsDropOff: true, supportsCollection: false,
    reason: "Enabling customer drop-off after hub readiness review",
  }, "admin-1");
  assert.equal(upsertData.reason, undefined);
  assert.equal(auditData.reason, "Enabling customer drop-off after hub readiness review");
  assert.equal(auditData.actorUserId, "admin-1");
});
