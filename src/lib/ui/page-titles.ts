export const APP_TITLE = "eBay Management";

const EXACT_ROUTE_TITLES: Record<string, string> = {
  "/": "Operations overview",
  "/dashboard": "Operations overview",
  "/login": "Sign in",
  "/2fa/verify": "Two-step verification",
  "/2fa/enroll": "Sign-in security",
  "/rma": "Returns",
  "/rma/new": "New return",
  "/receiving": "Receive & check",
  "/inspection": "Item checks",
  "/disposition": "Processing",
  "/shipping": "Shipping",
  "/inventory": "Inventory",
  "/inventory/incoming": "Incoming stock",
  "/inventory/mark-ids": "Mark item IDs",
  "/refunds": "Supplier returns",
  "/supplier-returns": "Supplier returns",
  "/accounts": "eBay accounts",
  "/vendors": "Suppliers",
  "/reports": "Reports",
  "/logs": "Activity logs",
  "/notifications": "Notifications",
  "/search": "Search",
  "/settings": "Settings",
};

const PREFIX_ROUTE_TITLES: Array<{ prefix: string; title: string }> = [
  { prefix: "/rma/", title: "Return details" },
  { prefix: "/receiving/", title: "Check-in details" },
  { prefix: "/inspection/", title: "Item check details" },
  { prefix: "/disposition/", title: "Processing details" },
  { prefix: "/shipping/", title: "Shipment details" },
  { prefix: "/inventory/incoming/", title: "Incoming shipment" },
];

export function formatPageTitle(pageTitle: string): string {
  const clean = pageTitle.trim();
  if (!clean || clean === APP_TITLE) return APP_TITLE;
  return `${clean} | ${APP_TITLE}`;
}

export function resolvePageTitle(pathname: string | null | undefined): string {
  if (!pathname) return APP_TITLE;
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const exact = EXACT_ROUTE_TITLES[cleanPath];
  if (exact) return formatPageTitle(exact);

  for (const entry of PREFIX_ROUTE_TITLES) {
    if (cleanPath.startsWith(entry.prefix)) {
      return formatPageTitle(entry.title);
    }
  }
  return APP_TITLE;
}
