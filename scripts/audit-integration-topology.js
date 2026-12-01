import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(absolute);
  }
  return files;
}

const relative = file => path.relative(ROOT, file).split(path.sep).join("/");
const files = (await walk(SRC)).sort((a, b) => a.localeCompare(b));
const sources = new Map();
for (const file of files) sources.set(relative(file), await readFile(file, "utf8"));

const envPath = "src/config/env.js";
const envSource = sources.get(envPath);
if (!envSource) throw new Error("Environment schema not found: " + envPath);

const declaredKeys = [...envSource.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):\s*z\./gm)].map(match => match[1]);
const declaredSet = new Set(declaredKeys);
const allSource = [...sources.entries()];
const hostPattern = /https:\/\/([a-zA-Z0-9.-]+)/g;

function evidenceForKeys(keys) {
  return allSource.filter(([, source]) => keys.some(key =>
    new RegExp("(?:env|process\\.env|config|parsed\\.data)\\." + key + "\\b").test(source)
  )).map(([file]) => file);
}

function hostsForFiles(fileNames) {
  const hosts = new Set();
  for (const file of fileNames) {
    const source = sources.get(file) ?? "";
    for (const match of source.matchAll(hostPattern)) hosts.add(match[1].toLowerCase());
  }
  return [...hosts].sort();
}

function networkSites(fileNames) {
  return fileNames.filter(file => {
    const source = sources.get(file) ?? "";
    return /\bfetch(?:Impl)?\s*\(/.test(source)
      || /\bhttps\.request\s*\(/.test(source)
      || /\.uploader\.(?:upload|destroy)\s*\(/.test(source)
      || /\.private_download_url\s*\(/.test(source)
      || /\$queryRaw|\$connect\s*\(/.test(source);
  });
}

function webhookRoutes() {
  const routes = [];
  for (const [file, source] of allSource) {
    if (!file.endsWith(".routes.js") && !file.endsWith(".route.js")) continue;
    const pattern = /\brouter\.(post|put|patch)\s*\(\s*["']([^"']*webhook[^"']*)["']/gi;
    for (const match of source.matchAll(pattern)) {
      routes.push({ method: match[1].toUpperCase(), path: match[2], sourceFile: file });
    }
  }
  return routes.sort((a, b) => a.sourceFile.localeCompare(b.sourceFile) || a.path.localeCompare(b.path));
}

const providers = [
  {
    id: "postgresql",
    name: "PostgreSQL",
    kind: "DATABASE",
    configKeys: ["DATABASE_URL"],
    pathHints: ["src/db/prisma.js"],
    hostHints: [],
    activation: ["DATABASE_URL is required by the environment schema.", "Runtime readiness is checked through Prisma connectivity."],
    dataBoundary: "Primary persistence; database credentials and host are never emitted.",
  },
  {
    id: "google-maps",
    name: "Google Maps Platform",
    kind: "EXTERNAL_API",
    configKeys: ["MAPS_PROVIDER", "GOOGLE_MAPS_API_KEY"],
    pathHints: ["src/modules/maps/"],
    hostHints: ["maps.googleapis.com", "places.googleapis.com", "routes.googleapis.com"],
    activation: ["MAPS_PROVIDER selects none or google.", "GOOGLE_MAPS_API_KEY is required when MAPS_PROVIDER=google."],
    dataBoundary: "Geocoding, Places autocomplete/details and route computation.",
  },
  {
    id: "resend",
    name: "Resend",
    kind: "EXTERNAL_API",
    configKeys: ["EMAIL_PROVIDER", "RESEND_API_KEY", "RESEND_FROM_EMAIL", "OUTBOX_ENCRYPTION_KEY"],
    pathHints: ["src/shared/email/", "src/shared/jobs/outbox"],
    hostHints: ["api.resend.com"],
    activation: ["EMAIL_PROVIDER=resend requires API key and valid sender.", "Production requires EMAIL_PROVIDER=resend.", "Email sends are dispatched through the transactional outbox worker."],
    dataBoundary: "Transactional email delivery; API keys, recipient content and encrypted outbox payloads are not emitted.",
  },
  {
    id: "paystack",
    name: "Paystack",
    kind: "EXTERNAL_API",
    configKeys: ["PAYSTACK_SECRET_KEY", "PAYMENTS_ENABLED", "REFUNDS_ENABLED"],
    pathHints: ["src/modules/payments/"],
    hostHints: ["api.paystack.co"],
    activation: ["PAYMENTS_ENABLED=true is explicitly blocked by the current environment contract.", "Refund activation requires PAYSTACK_SECRET_KEY.", "Payment and refund webhook processing is independently gated."],
    dataBoundary: "Payment initialization, verification, refund operations and signed inbound webhooks.",
  },
  {
    id: "cloudinary",
    name: "Cloudinary",
    kind: "OBJECT_STORAGE",
    configKeys: ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"],
    pathHints: ["src/modules/media/cloudinary-storage.js"],
    hostHints: [],
    activation: ["Cloudinary credentials must be configured together.", "Storage calls fail closed when credentials are absent."],
    dataBoundary: "Authenticated media upload, download and delete operations.",
  },
  {
    id: "firebase-storage",
    name: "Firebase / Google Cloud Storage",
    kind: "OBJECT_STORAGE",
    configKeys: ["FIREBASE_SERVICE_ACCOUNT_BASE64", "FIREBASE_STORAGE_BUCKET"],
    pathHints: ["src/modules/media/firebase-storage.js"],
    hostHints: ["oauth2.googleapis.com", "storage.googleapis.com"],
    activation: ["Service-account credentials and storage bucket must be configured together.", "Firebase is retained as a legacy storage adapter for assets marked FIREBASE."],
    dataBoundary: "OAuth service-account token exchange and object upload, download and delete.",
  },
  {
    id: "partner-webhooks",
    name: "Partner-configured webhook destinations",
    kind: "DYNAMIC_EXTERNAL_API",
    configKeys: ["WEBHOOK_SECRET_ENCRYPTION_KEY"],
    pathHints: ["src/modules/integrations/integration-webhook.service.js", "src/shared/jobs/integration-webhook-delivery-worker.service.js"],
    hostHints: [],
    activation: ["Webhook signing-secret encryption key is required to encrypt/decrypt endpoint secrets.", "Destination URLs are stored per integration endpoint and validated at registration and every delivery.", "Delivery is HTTPS-only, DNS-validated against public addresses, pinned to the validated IP, retried and dead-lettered."],
    dataBoundary: "Destination URLs and signing secrets are database-managed; values are never emitted.",
  },
];

const routeInventory = webhookRoutes();
const inboundWebhookRoutes = routeInventory.filter(route => route.path.includes("/webhook/") && !route.path.includes("/webhooks/"));
const webhookManagementRoutes = routeInventory.filter(route => route.sourceFile.includes("/integrations/"));
const providerReports = providers.map(provider => {
  const referencedFiles = evidenceForKeys(provider.configKeys);
  const hintedFiles = allSource.map(([file]) => file).filter(file =>
    provider.pathHints.some(hint => hint.endsWith("/") ? file.startsWith(hint) : file === hint)
  );
  const candidateFiles = [...new Set([...referencedFiles, ...hintedFiles])].sort();
  const hosts = hostsForFiles(candidateFiles).filter(host =>
    provider.hostHints.includes(host)
    || provider.id === "firebase-storage" && provider.hostHints.includes(host)
  );
  const inboundRoutes = provider.id === "paystack"
    ? inboundWebhookRoutes.filter(route => route.sourceFile.includes("/payments/"))
    : [];
  const managementRoutes = provider.id === "partner-webhooks" ? webhookManagementRoutes : [];
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    configKeys: provider.configKeys,
    declaredConfigKeys: provider.configKeys.filter(key => declaredSet.has(key)),
    missingSchemaKeys: provider.configKeys.filter(key => !declaredSet.has(key)),
    sourceFiles: candidateFiles,
    endpointHosts: hosts,
    networkCallSites: networkSites(candidateFiles),
    inboundWebhookRoutes: inboundRoutes,
    endpointManagementRoutes: managementRoutes,
    activationAndSecurity: provider.activation,
    dataBoundary: provider.dataBoundary,
  };
});

const report = {
  reportType: "LOGISTIC_HUB_EXTERNAL_INTEGRATION_TOPOLOGY",
  schemaVersion: 1,
  source: "Static scan of src/config/env.js and JavaScript source under src/; configuration values are never read or emitted.",
  counts: {
    providers: providerReports.length,
    environmentKeysDeclared: declaredKeys.length,
    providerConfigKeys: providerReports.reduce((sum, item) => sum + item.configKeys.length, 0),
    missingProviderSchemaKeys: providerReports.reduce((sum, item) => sum + item.missingSchemaKeys.length, 0),
    endpointHosts: new Set(providerReports.flatMap(item => item.endpointHosts)).size,
    networkCallSites: new Set(providerReports.flatMap(item => item.networkCallSites)).size,
    inboundWebhookRoutes: inboundWebhookRoutes.length,
    webhookEndpointManagementRoutes: webhookManagementRoutes.length,
  },
  environmentContract: {
    schemaFile: envPath,
    declaredKeys,
    sensitiveValuesExcluded: true,
  },
  providers: providerReports,
  inboundWebhookRoutes,
  webhookEndpointManagementRoutes: webhookManagementRoutes,
  dynamicDestinations: [{
    provider: "partner-webhooks",
    storageModel: "IntegrationWebhookEndpoint.url",
    source: "src/modules/integrations/integration-webhook.service.js",
    deliveryWorker: "src/shared/jobs/integration-webhook-delivery-worker.service.js",
    destinationHostKnownAtBuildTime: false,
  }],
  interpretation: [
    "This is a static source/configuration inventory, not a live secret, DNS, provider-account or production-availability check.",
    "Environment variable names and source references are reported; environment values, credentials, connection strings and webhook destinations are never read or emitted.",
    "A provider being present in source does not mean it is configured, enabled, paid for or approved for production use.",
    "Partner webhook destinations are dynamic database records and cannot be enumerated from source code.",
    "Endpoint host discovery is literal-string based; SDK-internal endpoints and computed URLs may not appear.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Providers: " + report.counts.providers,
    "Environment keys declared: " + report.counts.environmentKeysDeclared,
    "Missing provider schema keys: " + report.counts.missingProviderSchemaKeys,
    "Distinct literal endpoint hosts: " + report.counts.endpointHosts,
    "Network call sites: " + report.counts.networkCallSites,
    "Inbound webhook routes: " + report.counts.inboundWebhookRoutes,
    "Webhook endpoint management routes: " + report.counts.webhookEndpointManagementRoutes,
    ...providerReports.map(item => item.id + ": " + item.sourceFiles.length + " source files; " + item.endpointHosts.length + " literal hosts"),
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
