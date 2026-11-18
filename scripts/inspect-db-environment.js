const raw = process.env.DATABASE_URL;

if (!raw) {
  console.log("DATABASE_URL is not loaded");
  process.exit(1);
}

const url = new URL(raw);

console.log({
  nodeVersion: process.version,
  protocol: url.protocol,
  host: url.hostname,
  port: url.port,
  database: url.pathname,
  queryParameters: [...url.searchParams.keys()]
});
