import { PDFDocument, PrintScaling } from "pdf-lib";
import { resolveLabelMimeType } from "@/lib/storage/mime";
import type { PrintableShippingSlipData } from "./print-label";

const PAGE_WIDTH = 288;
const PAGE_HEIGHT = 432;
const MARGIN = 18;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const LIST_PAGE_SIZE = 100;

interface PackingShipment {
  id: string;
  shipmentNumber: string;
  externalOrderId: string | null;
  customerName: string | null;
  createdAt: string;
  carrier: string | null;
  trackingNumber: string | null;
  shippingLabelAttachmentId: string | null;
  shippingLabelAttachment?: { fileName?: string; mimeType?: string } | null;
  ebayAccount?: { accountName: string } | null;
  items: Array<{ sku: string; title?: string; requestedQuantity: number }>;
}

async function listPackingShipments(status: string, search: string, signal: AbortSignal) {
  const params = new URLSearchParams({ packingOnly: "true", limit: String(LIST_PAGE_SIZE) });
  if (status !== "ALL") params.set("status", status);
  if (search.trim()) params.set("search", search.trim());

  const shipments = new Map<string, PackingShipment>();
  let offset = 0;
  let total: number;
  do {
    params.set("offset", String(offset));
    const response = await fetch(`/api/shipping?${params}`, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Couldn't load shipments. Try again.");
    const result: { data: PackingShipment[]; total: number } = await response.json();
    for (const shipment of result.data) shipments.set(shipment.id, shipment);
    offset += result.data.length;
    total = result.total;
    if (result.data.length === 0) break;
  } while (offset < total);
  return [...shipments.values()];
}

function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Couldn't create a printable image."));
    }, "image/png");
  });
}

async function appendLabel(
  pdf: PDFDocument,
  attachmentId: string,
  metadata: PackingShipment["shippingLabelAttachment"],
  signal: AbortSignal,
) {
  const response = await fetch(
    `/api/storage/attachment/${encodeURIComponent(attachmentId)}`,
    { cache: "no-store", signal },
  );
  if (!response.ok) throw new Error("Couldn't load the shipping label.");
  const file = await response.blob();
  const mime = resolveLabelMimeType(metadata?.fileName || "", metadata?.mimeType || file.type);
  if (mime === "application/pdf") {
    const source = await PDFDocument.load(await file.arrayBuffer());
    if (source.getPageCount() === 0) throw new Error("The shipping label is empty.");
    const pages = await pdf.copyPages(source, source.getPageIndices());
    for (const page of pages) pdf.addPage(page);
    return;
  }

  let image;
  if (mime === "image/webp") {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Couldn't read the shipping label.");
      context.drawImage(bitmap, 0, 0);
      image = await pdf.embedPng(await (await canvasPng(canvas)).arrayBuffer());
    } finally {
      bitmap.close();
    }
  } else {
    const bytes = await file.arrayBuffer();
    image = mime === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  }
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const size = image.scaleToFit(PAGE_WIDTH, PAGE_HEIGHT);
  page.drawImage(image, {
    ...size,
    x: (PAGE_WIDTH - size.width) / 2,
    y: (PAGE_HEIGHT - size.height) / 2,
  });
}

async function appendParcelSlip(pdf: PDFDocument, data: PrintableShippingSlipData) {
  const canvas = document.createElement("canvas");
  const scale = 4;
  canvas.width = PAGE_WIDTH * scale;
  canvas.height = PAGE_HEIGHT * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn't prepare a parcel slip.");
  context.scale(scale, scale);

  let y = MARGIN;
  const drawHeader = () => {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    context.fillStyle = "#111";
    context.textBaseline = "top";
    context.font = "bold 14px sans-serif";
    context.fillText("Outbound parcel slip", MARGIN, MARGIN);
    context.font = "bold 11px sans-serif";
    context.fillText(data.orderId || "", MARGIN, MARGIN + 22, CONTENT_WIDTH);
    y = MARGIN + 44;
  };
  const savePage = async () => {
    const image = await pdf.embedPng(await (await canvasPng(canvas)).arrayBuffer());
    pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]).drawImage(image, {
      x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT,
    });
  };
  const drawText = async (value: string, bold = false) => {
    const font = `${bold ? "bold " : ""}10px sans-serif`;
    context.font = font;
    let line = "";
    const drawLine = async () => {
      if (y + 14 > PAGE_HEIGHT - MARGIN) {
        await savePage();
        drawHeader();
        context.font = font;
      }
      context.fillText(line.trimEnd(), MARGIN, y);
      y += 14;
    };
    for (const word of value.trim().split(/\s+/)) {
      const combined = line ? `${line} ${word}` : word;
      if (context.measureText(combined).width <= CONTENT_WIDTH) {
        line = combined;
        continue;
      }
      if (line) await drawLine();
      line = "";
      for (const character of word) {
        if (context.measureText(line + character).width > CONTENT_WIDTH) {
          await drawLine();
          line = "";
        }
        line += character;
      }
    }
    if (line) await drawLine();
  };

  drawHeader();
  if (data.accountName) await drawText(data.accountName);
  if (data.recipientName) await drawText(`Recipient: ${data.recipientName}`);
  if (data.carrier) await drawText(`Delivery company: ${data.carrier}`);
  if (data.trackingNumber) await drawText(`Tracking: ${data.trackingNumber}`);
  if (data.createdAt) await drawText(`Created: ${new Date(data.createdAt).toLocaleDateString()}`);
  y += 8;
  await drawText("Package contents", true);
  if (!data.items?.length) await drawText("No items recorded");
  for (const item of data.items || []) {
    const description = item.title ? ` · ${item.title}` : "";
    await drawText(`${item.quantity ?? "—"} × ${item.sku || "N/A"}${description}`);
  }
  await savePage();
}

export async function preparePackingDocuments(status: string, search: string, signal: AbortSignal) {
  const shipments = await listPackingShipments(status, search, signal);
  if (shipments.length === 0) return null;

  const pdf = await PDFDocument.create();
  pdf.setTitle("Packing documents");
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const missingLabels: string[] = [];
  for (const shipment of shipments) {
    signal.throwIfAborted();
    const orderId = shipment.externalOrderId || shipment.shipmentNumber;
    if (shipment.shippingLabelAttachmentId) {
      try {
        await appendLabel(pdf, shipment.shippingLabelAttachmentId, shipment.shippingLabelAttachment, signal);
      } catch {
        signal.throwIfAborted();
        throw new Error(`Couldn't include the shipping label for ${orderId}. Check the label and try again.`);
      }
    } else {
      missingLabels.push(orderId);
    }

    await appendParcelSlip(pdf, {
      orderId,
      accountName: shipment.ebayAccount?.accountName,
      recipientName: shipment.customerName,
      carrier: shipment.carrier,
      trackingNumber: shipment.trackingNumber,
      createdAt: shipment.createdAt,
      items: shipment.items.map((item) => ({
        sku: item.sku,
        title: item.title,
        quantity: item.requestedQuantity,
      })),
    });
  }
  signal.throwIfAborted();
  return {
    pdf: new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }),
    shipmentCount: shipments.length,
    missingLabels,
  };
}
