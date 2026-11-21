/**
 * Client-side label & return parcel slip printing utility.
 * Formats a clean 4x6 thermal/standard warehouse label document and triggers native print.
 * Omits internal RMA/SHIP numbers in favor of clean customer/order numbers.
 */

export interface PrintableReturnSlipData {
  rmaNumber?: string;
  orderId?: string | null;
  accountName?: string | null;
  buyerUsername?: string | null;
  buyerName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  status?: string | null;
  intakePath?: string | null;
  createdAt?: string | Date | null;
  items?: Array<{
    sku?: string | null;
    title?: string | null;
    quantity?: number | null;
  }>;
}

export interface PrintableShippingSlipData {
  orderId?: string | null;
  accountName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  recipientName?: string | null;
  destinationAddress?: string | null;
  weightGrams?: number | null;
  createdAt?: string | Date | null;
  items?: Array<{
    sku?: string | null;
    title?: string | null;
    quantity?: number | null;
  }>;
}

function escapeHtml(value: string | null | undefined): string {
  return (value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

function printHtmlInPage(html: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "none";
  iframe.style.visibility = "hidden";
  iframe.setAttribute("aria-hidden", "true");

  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const win = iframe.contentWindow;
  if (!win) {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    return;
  }

  const handlePrint = () => {
    try {
      if (typeof win.focus === "function") win.focus();
      if (typeof win.print === "function") win.print();
    } catch (err) {
      console.error("In-page print error:", err);
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1000);
    }
  };

  if (doc.readyState === "complete") {
    setTimeout(handlePrint, 250);
  } else {
    win.addEventListener("load", () => setTimeout(handlePrint, 250));
  }
}

export function printReturnParcelSlip(data: PrintableReturnSlipData): void {
  if (typeof window === "undefined") return;

  data = {
    ...data,
    orderId: escapeHtml(data.orderId),
    accountName: escapeHtml(data.accountName),
    buyerName: escapeHtml(data.buyerName),
    buyerUsername: escapeHtml(data.buyerUsername),
    carrier: escapeHtml(data.carrier),
    trackingNumber: escapeHtml(data.trackingNumber),
    intakePath: escapeHtml(data.intakePath),
    items: data.items?.map((item) => ({ ...item, sku: escapeHtml(item.sku), title: escapeHtml(item.title) })),
  };

  const itemsHtml = (data.items || [])
    .map(
      (item) => `
      <tr>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-family: monospace; font-size: 11px;">${item.sku || "N/A"}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${item.title || "Return item"}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11px; text-align: right; font-weight: bold;">${item.quantity ?? "—"}</td>
      </tr>
    `
    )
    .join("");

  const formattedDate = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "Not recorded";

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Parcel Slip - ${data.orderId || "Return"}</title>
        <style>
          @page {
            size: 4in 6in;
            margin: 0.2in;
          }
          * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color: #0f172a;
            background: #ffffff;
            padding: 16px;
            max-width: 420px;
            margin: 0 auto;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 8px;
            margin-bottom: 12px;
          }
          .header h1 {
            font-size: 16px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .header .badge {
            font-size: 11px;
            font-weight: 700;
            padding: 2px 6px;
            background: #f1f5f9;
            border: 1px solid #cbd5e1;
            border-radius: 4px;
          }
          .order-box {
            background: #f8fafc;
            border: 2px dashed #0f172a;
            padding: 12px;
            text-align: center;
            margin-bottom: 12px;
            border-radius: 6px;
          }
          .order-title {
            font-size: 10px;
            text-transform: uppercase;
            font-weight: 700;
            color: #64748b;
            letter-spacing: 1px;
          }
          .order-num {
            font-family: monospace;
            font-size: 20px;
            font-weight: 800;
            color: #0f172a;
            margin: 4px 0;
            letter-spacing: 1px;
          }
          .tracking-box {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
            border: 1px solid #e2e8f0;
            padding: 10px;
            margin-bottom: 12px;
            border-radius: 6px;
            background: #ffffff;
          }
          .field-label {
            font-size: 9px;
            text-transform: uppercase;
            color: #64748b;
            font-weight: 700;
          }
          .field-val {
            font-size: 12px;
            font-weight: 700;
            color: #0f172a;
            word-break: break-all;
            margin-top: 2px;
          }
          .table-title {
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 4px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 12px;
          }
          th {
            background: #f1f5f9;
            font-size: 9px;
            text-transform: uppercase;
            text-align: left;
            padding: 4px 8px;
            border-bottom: 1px solid #cbd5e1;
            color: #475569;
          }
          .footer {
            border-top: 1px solid #e2e8f0;
            padding-top: 8px;
            font-size: 9px;
            color: #64748b;
            display: flex;
            justify-content: space-between;
          }
          @media print {
            body {
              padding: 0;
            }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1>eBay Return Parcel Slip</h1>
            <div style="font-size: 10px; color: #64748b; margin-top: 2px;">${data.accountName || "Account not recorded"}</div>
          </div>
          <div class="badge">${data.intakePath || "Not recorded"}</div>
        </div>

        <div class="order-box">
          <div class="order-title">eBay Order Number</div>
          <div class="order-num">#${data.orderId || "N/A"}</div>
          ${data.accountName ? `<div style="font-size: 11px; color: #475569; font-weight: 600; margin-top: 4px;">Account: ${data.accountName}</div>` : ""}
        </div>

        <div class="tracking-box">
          <div>
            <div class="field-label">Delivery Company</div>
            <div class="field-val">${data.carrier || "Not recorded"}</div>
          </div>
          <div>
            <div class="field-label">Tracking Number</div>
            <div class="field-val" style="font-family: monospace;">${data.trackingNumber || "No tracking"}</div>
          </div>
          <div style="grid-column: span 2; margin-top: 4px; border-top: 1px solid #f1f5f9; padding-top: 4px;">
            <div class="field-label">Buyer</div>
            <div class="field-val">${data.buyerName || data.buyerUsername || "eBay Customer"} (${data.buyerUsername || "N/A"})</div>
          </div>
        </div>

        <div class="table-title">Returned Package Contents</div>
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Description</th>
              <th style="text-align: right;">Qty</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml || '<tr><td colspan="3" style="padding: 8px; text-align: center; color: #64748b; font-size: 11px;">No items recorded</td></tr>'}
          </tbody>
        </table>

        <div class="footer">
          <span>Date: ${formattedDate}</span>
          <span>Affix to warehouse inbound parcel</span>
        </div>

      </body>
    </html>
  `;

  printHtmlInPage(html);
}

export function printShippingParcelSlip(data: PrintableShippingSlipData): void {
  if (typeof window === "undefined") return;

  data = {
    ...data,
    orderId: escapeHtml(data.orderId),
    accountName: escapeHtml(data.accountName),
    carrier: escapeHtml(data.carrier),
    trackingNumber: escapeHtml(data.trackingNumber),
    recipientName: escapeHtml(data.recipientName),
    destinationAddress: escapeHtml(data.destinationAddress),
    items: data.items?.map((item) => ({ ...item, sku: escapeHtml(item.sku), title: escapeHtml(item.title) })),
  };

  const itemsHtml = (data.items || [])
    .map(
      (item) => `
      <tr>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-family: monospace; font-size: 11px;">${item.sku || "N/A"}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${item.title || "Outbound item"}</td>
        <td style="padding: 6px 8px; border-bottom: 1px solid #e2e8f0; font-size: 11px; text-align: right; font-weight: bold;">${item.quantity ?? "—"}</td>
      </tr>
    `
    )
    .join("");

  const formattedDate = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "Not recorded";

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Shipping Slip - ${data.orderId || "Order"}</title>
        <style>
          @page {
            size: 4in 6in;
            margin: 0.2in;
          }
          * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color: #0f172a;
            background: #ffffff;
            padding: 16px;
            max-width: 420px;
            margin: 0 auto;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 8px;
            margin-bottom: 12px;
          }
          .header h1 {
            font-size: 16px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .order-box {
            background: #f8fafc;
            border: 2px dashed #0f172a;
            padding: 12px;
            text-align: center;
            margin-bottom: 12px;
            border-radius: 6px;
          }
          .order-title {
            font-size: 10px;
            text-transform: uppercase;
            font-weight: 700;
            color: #64748b;
            letter-spacing: 1px;
          }
          .order-num {
            font-family: monospace;
            font-size: 20px;
            font-weight: 800;
            color: #0f172a;
            margin: 4px 0;
            letter-spacing: 1px;
          }
          .tracking-box {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
            border: 1px solid #e2e8f0;
            padding: 10px;
            margin-bottom: 12px;
            border-radius: 6px;
            background: #ffffff;
          }
          .field-label {
            font-size: 9px;
            text-transform: uppercase;
            color: #64748b;
            font-weight: 700;
          }
          .field-val {
            font-size: 12px;
            font-weight: 700;
            color: #0f172a;
            word-break: break-all;
            margin-top: 2px;
          }
          .table-title {
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 4px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 12px;
          }
          th {
            background: #f1f5f9;
            font-size: 9px;
            text-transform: uppercase;
            text-align: left;
            padding: 4px 8px;
            border-bottom: 1px solid #cbd5e1;
            color: #475569;
          }
          .footer {
            border-top: 1px solid #e2e8f0;
            padding-top: 8px;
            font-size: 9px;
            color: #64748b;
            display: flex;
            justify-content: space-between;
          }
          @media print {
            body {
              padding: 0;
            }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1>Outbound Shipping Slip</h1>
            <div style="font-size: 10px; color: #64748b; margin-top: 2px;">${data.accountName || "Warehouse Outbound"}</div>
          </div>
        </div>

        <div class="order-box">
          <div class="order-title">eBay Order Number</div>
          <div class="order-num">#${data.orderId || "N/A"}</div>
        </div>

        <div class="tracking-box">
          <div>
            <div class="field-label">Carrier</div>
            <div class="field-val">${data.carrier || "Not recorded"}</div>
          </div>
          <div>
            <div class="field-label">Tracking Number</div>
            <div class="field-val" style="font-family: monospace;">${data.trackingNumber || "No tracking"}</div>
          </div>
          ${
            data.recipientName
              ? `
          <div style="grid-column: span 2; margin-top: 4px; border-top: 1px solid #f1f5f9; padding-top: 4px;">
            <div class="field-label">Recipient</div>
            <div class="field-val">${data.recipientName}</div>
          </div>
          `
              : ""
          }
        </div>

        <div class="table-title">Package Contents</div>
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Description</th>
              <th style="text-align: right;">Qty</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml || '<tr><td colspan="3" style="padding: 8px; text-align: center; color: #64748b; font-size: 11px;">No items recorded</td></tr>'}
          </tbody>
        </table>

        <div class="footer">
          <span>Date: ${formattedDate}</span>
          <span>Warehouse copy</span>
        </div>

      </body>
    </html>
  `;

  printHtmlInPage(html);
}
