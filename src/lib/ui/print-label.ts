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

export function isMobilePrintDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) {
    return true;
  }
  return Boolean(
    window.matchMedia?.("(pointer: coarse)")?.matches && window.innerWidth < 1024
  );
}

function removeExistingPrintSurface() {
  const existing = document.getElementById("txparts-print-surface");
  if (existing?.parentNode) existing.parentNode.removeChild(existing);
  delete document.body.dataset.txpartsPrinting;
}

/**
 * Renders escaped printable HTML into `#txparts-print-surface` and calls `window.print()`
 * synchronously inside the caller's user-gesture turn so mobile Safari/Chrome open the
 * native print sheet reliably.
 */
function printHtmlOnMainWindowSurface(html: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    removeExistingPrintSurface();
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const surface = document.createElement("div");
    surface.id = "txparts-print-surface";

    const styles = parsed.head.querySelectorAll("style");
    styles.forEach((styleNode) => {
      const style = document.createElement("style");
      style.textContent = styleNode.textContent || "";
      surface.appendChild(style);
    });

    const contentWrapper = document.createElement("div");
    contentWrapper.innerHTML = parsed.body.innerHTML;
    surface.appendChild(contentWrapper);

    document.body.appendChild(surface);
    document.body.dataset.txpartsPrinting = "true";

    const cleanup = () => {
      window.removeEventListener("afterprint", cleanup);
      clearTimeout(safetyTimer);
      removeExistingPrintSurface();
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    const safetyTimer = window.setTimeout(cleanup, 60000);

    window.print();
    return true;
  } catch (err) {
    console.error("Mobile in-page print error:", err);
    removeExistingPrintSurface();
    return false;
  }
}

function openDocumentUrlForMobilePrint(url: string): void {
  const popup = window.open(url, "_blank", "noopener,noreferrer");
  if (!popup) {
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

export function printAttachmentDocument(options: {
  url: string;
  fileName: string;
  isPdf: boolean;
  pageCss?: string;
  rotation?: number;
  existingPdfIframe?: HTMLIFrameElement | null;
  onError?: () => void;
}): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const {
    url,
    fileName,
    isPdf,
    pageCss = "@page { size: auto; margin: 10mm; }",
    rotation = 0,
    existingPdfIframe,
    onError,
  } = options;
  const isMobile = isMobilePrintDevice();

  if (isPdf) {
    if (isMobile) {
      openDocumentUrlForMobilePrint(url);
      return;
    }

    if (existingPdfIframe?.contentWindow) {
      try {
        existingPdfIframe.contentWindow.focus();
        existingPdfIframe.contentWindow.print();
        return;
      } catch {
        // Fall through to offscreen iframe or new-tab fallback
      }
    }

    try {
      const printIframe = document.createElement("iframe");
      printIframe.style.position = "fixed";
      printIframe.style.left = "-9999px";
      printIframe.style.top = "0";
      printIframe.style.width = "8.5in";
      printIframe.style.height = "11in";
      printIframe.style.border = "0";
      printIframe.setAttribute("aria-hidden", "true");
      printIframe.src = url;
      document.body.appendChild(printIframe);

      printIframe.onload = () => {
        try {
          printIframe.contentWindow?.focus();
          printIframe.contentWindow?.print();
        } catch {
          openDocumentUrlForMobilePrint(url);
        }
      };

      window.setTimeout(() => {
        if (printIframe.parentNode) printIframe.parentNode.removeChild(printIframe);
      }, 60000);
    } catch {
      openDocumentUrlForMobilePrint(url);
    }
    return;
  }

  if (isMobile) {
    const safeUrl = escapeHtml(url);
    const safeName = escapeHtml(fileName || "Print attachment");
    const safeRotation = Number.isFinite(rotation) ? rotation : 0;
    const imageHtml = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${safeName}</title>
    <style>
      ${pageCss}
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
      }
      .print-img-wrap {
        width: 100%;
        min-height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #fff;
      }
      .print-img-wrap img {
        max-width: 100%;
        max-height: 98vh;
        object-fit: contain;
        transform: rotate(${safeRotation}deg);
      }
    </style>
  </head>
  <body>
    <div class="print-img-wrap">
      <img src="${safeUrl}" alt="${safeName}" />
    </div>
  </body>
</html>`;
    if (!printHtmlOnMainWindowSurface(imageHtml)) {
      onError?.();
    }
    return;
  }

  const printIframe = document.createElement("iframe");
  printIframe.setAttribute("sandbox", "allow-same-origin allow-modals");
  printIframe.style.position = "fixed";
  printIframe.style.right = "0";
  printIframe.style.bottom = "0";
  printIframe.style.width = "0";
  printIframe.style.height = "0";
  printIframe.style.border = "0";
  printIframe.style.visibility = "hidden";
  printIframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(printIframe);

  const doc = printIframe.contentWindow?.document;
  if (!doc) {
    printIframe.remove();
    onError?.();
    return;
  }

  const safeRotation = Number.isFinite(rotation) ? rotation : 0;
  doc.open();
  doc.write(`<!DOCTYPE html>
<html>
  <head>
    <title>Print attachment</title>
    <style>
      ${pageCss}
      html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #fff;
      }
      img {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        transform: rotate(${safeRotation}deg);
      }
    </style>
  </head>
  <body></body>
</html>`);
  doc.close();

  doc.title = fileName;
  const img = doc.createElement("img");
  img.alt = fileName;
  img.onload = () => {
    setTimeout(() => {
      try {
        printIframe.contentWindow?.focus();
        printIframe.contentWindow?.print();
      } catch {
        onError?.();
      }
    }, 150);
  };
  img.onerror = () => {
    onError?.();
    if (printIframe.parentNode) printIframe.parentNode.removeChild(printIframe);
  };
  img.src = url;
  doc.body.appendChild(img);

  window.setTimeout(() => {
    if (printIframe.parentNode) printIframe.parentNode.removeChild(printIframe);
  }, 60000);
}

function printHtmlInPage(html: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  if (isMobilePrintDevice() && printHtmlOnMainWindowSurface(html)) {
    return;
  }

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

  let printed = false;
  const cleanup = () => {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  const handlePrint = () => {
    if (printed) return;
    printed = true;
    try {
      if (typeof win.focus === "function") win.focus();
      if (typeof win.print === "function") win.print();
    } catch (err) {
      console.error("In-page print error:", err);
      printHtmlOnMainWindowSurface(html);
    } finally {
      win.addEventListener("afterprint", cleanup, { once: true });
      window.setTimeout(cleanup, 60000);
    }
  };

  if (doc.readyState === "complete") {
    setTimeout(handlePrint, 120);
  } else {
    win.addEventListener("load", () => setTimeout(handlePrint, 120), { once: true });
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
