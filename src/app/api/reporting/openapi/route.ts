import { NextResponse } from "next/server";
import packageJson from "../../../../../package.json";

const dateParameter = (name: string) => ({
  name, in: "query", required: false,
  schema: { type: "string", format: "date" },
});
const accountParameter = {
  name: "accountId", in: "query", required: false,
  schema: { type: "string", format: "uuid" },
};
const responses = (schema: string) => ({
  "200": { description: "Successful response", content: { "application/json": { schema: { $ref: "#/components/schemas/" + schema } } } },
  ...Object.fromEntries([
    ["400", "Invalid filters"], ["401", "Missing, expired or revoked token"],
    ["403", "Access denied"], ["404", "Report not found"], ["429", "Rate limit exceeded"],
    ["500", "Request failed"], ["503", "Reporting temporarily unavailable"],
  ].map(([status, description]) => [status, {
    description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
  }])),
});

const specification = {
  openapi: "3.1.0",
  info: {
    title: "eBay Management Reporting API",
    version: packageJson.version,
    description: "Read-only reporting for connected agents. Create a scoped bearer key in Settings, then discover available reports with the catalog operation.",
  },
  servers: [{ url: "/api" }],
  security: [{ reportingBearer: [] }],
  paths: {
    "/reporting": {
      get: {
        operationId: "listReportingCapabilities",
        summary: "List reports and analytics available to this key",
        responses: responses("Catalog"),
      },
    },
    "/reporting/reports/{reportId}": {
      get: {
        operationId: "getOperationalReport",
        summary: "Read an authorized operational report",
        description: "Use the catalog to select a report and discover supported filters. Date filters use YYYY-MM-DD. The maximum offset plus limit is 9999.",
        parameters: [
          { name: "reportId", in: "path", required: true, schema: { type: "string" } },
          dateParameter("startDate"), dateParameter("endDate"), accountParameter,
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 1000, default: 100 } },
          { name: "offset", in: "query", schema: { type: "integer", minimum: 0, maximum: 9998, default: 0 } },
        ],
        responses: responses("Report"),
      },
    },
    "/reporting/analytics": {
      get: {
        operationId: "getReportingAnalytics",
        summary: "Read reporting dashboard analytics",
        description: "Requires analytics access on the key and full reporting permission.",
        parameters: [
          dateParameter("startDate"), dateParameter("endDate"), accountParameter,
          { name: "destination", in: "query", schema: { type: "string", enum: ["ALL", "WAREHOUSE", "SUPPLIER", "DISPOSED"] } },
          { name: "search", in: "query", schema: { type: "string", maxLength: 200 } },
        ],
        responses: responses("Analytics"),
      },
    },
  },
  components: {
    securitySchemes: { reportingBearer: { type: "http", scheme: "bearer", description: "Scoped reporting key created in Settings." } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "string" } }, required: ["error"] },
      Catalog: {
        type: "object",
        properties: {
          reports: { type: "array", items: { type: "object", properties: {
            id: { type: "string" }, title: { type: "string" }, description: { type: "string" },
            category: { type: "string" }, columns: { type: "array", items: { type: "object", properties: { key: { type: "string" }, label: { type: "string" } } } },
            filters: { type: "object", properties: { dates: { type: "boolean" }, accountId: { type: "boolean" } } },
            path: { type: "string" },
          } } },
          analytics: { type: ["object", "null"], properties: { path: { type: "string" } } },
          openapi: { type: "string" },
          limits: { type: "object" },
        },
      },
      Report: {
        type: "object",
        properties: {
          definition: { type: "object" },
          data: { type: "array", items: { type: "object", additionalProperties: true } },
          pagination: { type: "object", properties: {
            offset: { type: "integer" }, limit: { type: "integer" }, hasMore: { type: "boolean" },
            nextOffset: { type: ["integer", "null"] }, nextLimit: { type: ["integer", "null"] },
          } },
        },
      },
      Analytics: { type: "object", properties: { analytics: { type: "object", additionalProperties: true } } },
    },
  },
};

export function GET() {
  let apiUrl = "/api";
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL;
  if (configuredUrl) {
    try {
      const url = new URL(configuredUrl);
      if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
        apiUrl = url.origin + "/api";
      }
    } catch {
      // Keep the relative server URL when no valid public origin is configured.
    }
  }
  return NextResponse.json(
    { ...specification, servers: [{ url: apiUrl }] },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
