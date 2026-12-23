"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { PendingActionDot } from "@/components/ui/pending-action-dot";
import { getShippingPendingAction } from "@/lib/workflow/actions";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Package,
  Truck,
  CheckCircle2,
  AlertTriangle,
  Box,
  Ban,
  Clock,
  Check,
  Send,
  Upload,
  ExternalLink,
  FileText,
  Printer,
  Pencil,
  Eye,
  Camera,
  ImagePlus,
} from "lucide-react";
import { CarrierTrackingProgressBar, type TrackingScanEvent } from "@/components/rma/CarrierTrackingProgressBar";
import { printShippingParcelSlip } from "@/lib/ui/print-label";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";
import { FileUploadDropzone } from "@/components/ui/file-upload-dropzone";
import { resolveLabelMimeType, resolvePhotoMimeType } from "@/lib/storage/mime";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUserPermission, useUserAuthorization } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { formatPageTitle } from "@/lib/ui/page-titles";
import { canPerformShipmentAction } from "@/lib/shipping/states";
import { ShippingDetailSkeleton } from "@/components/ui/skeleton";

function getCarrierTrackingUrl(_carrier: string | null | undefined, tracking: string | null | undefined) {
  return tracking?.trim() ? `https://t.17track.net/en#nums=${encodeURIComponent(tracking.trim())}` : null;
}

/** Drop auto-appended Dimensions/Weight fragments when structured measurements are shown. */
function formatVisibleShippingNotes(notes: string | null | undefined, hasMeasurements: boolean): string | null {
  if (!notes?.trim()) return null;
  if (!hasMeasurements) return notes;
  const parts = notes
    .split(" | ")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith("Dimensions:") && !part.startsWith("Weight:"));
  return parts.length > 0 ? parts.join(" · ") : null;
}

export default function ShippingWorkstationDetailPage() {
  const pendingAuthorization = useUserAuthorization();
  const params = useParams();
  const id = params?.id as string;
  const canPick = useUserPermission(PERMISSIONS.SHIPPING_PICK);
  const canPack = useUserPermission(PERMISSIONS.SHIPPING_PACK);
  const canCreateLabel = useUserPermission(PERMISSIONS.SHIPPING_CREATE_LABEL);
  const canDispatch = useUserPermission(PERMISSIONS.SHIPPING_DISPATCH);
  const canCancel = useUserPermission(PERMISSIONS.SHIPPING_CANCEL);
  const canSubmitDisposition = useUserPermission(PERMISSIONS.DISPOSITION_PROPOSE);
  const canAdjustInventory = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);

  const [shipment, setShipment] = React.useState<any>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const error = getResourceLoadError(loadState);
  const requestId = React.useRef(0);

  // Picking State
  const [pickLoading, setPickLoading] = React.useState(false);
  const [pickMessage, setPickMessage] = React.useState<{ text: string; type: "success" | "error" } | null>(null);
  const [selectedSerials, setSelectedSerials] = React.useState<Record<string, string>>({});

  // Packing & Dimensions Form States
  const [packingLoading, setPackingLoading] = React.useState(false);
  const [packingError, setPackingError] = React.useState<string | null>(null);
  const [dimLength, setDimLength] = React.useState("");
  const [dimWidth, setDimWidth] = React.useState("");
  const [dimHeight, setDimHeight] = React.useState("");
  const [dimUnit, setDimUnit] = React.useState<"in" | "cm">("in");
  const [packageWeight, setPackageWeight] = React.useState("");
  const [weightUnit, setWeightUnit] = React.useState<"lbs" | "oz" | "kg" | "g">("lbs");
  const [shippingLabelAttachmentId, setShippingLabelAttachmentId] = React.useState<string | null>(null);
  const [labelUploading, setLabelUploading] = React.useState(false);
  const [labelUploadError, setLabelUploadError] = React.useState<string | null>(null);
  const [labelSubmitting, setLabelSubmitting] = React.useState(false);
  const [labelCarrier, setLabelCarrier] = React.useState("");
  const [labelTracking, setLabelTracking] = React.useState("");
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const [previewGallery, setPreviewGallery] = React.useState<{
    files: DocumentPreviewFile[];
    index: number;
  } | null>(null);
  const [itemPhotoTarget, setItemPhotoTarget] = React.useState<{
    productId: string;
    sku: string;
    title: string | null;
    hasExistingCatalogImage: boolean;
  } | null>(null);
  const [itemPhotoUploading, setItemPhotoUploading] = React.useState(false);
  const [itemPhotoError, setItemPhotoError] = React.useState<string | null>(null);

  // Dispatch & Tracking Form States
  const [carrier, setCarrier] = React.useState("");
  const [carrierTracking, setCarrierTracking] = React.useState<{
    status: string;
    statusDetail?: string | null;
    eventAt?: string | null;
    updatedAt?: string | null;
    events: TrackingScanEvent[];
  } | null>(null);
  const [refreshingTracking, setRefreshingTracking] = React.useState(false);
  const [trackingError, setTrackingError] = React.useState<string | null>(null);
  const [editingTracking, setEditingTracking] = React.useState(false);
  const [editCarrier, setEditCarrier] = React.useState("");
  const [editTrackingNumber, setEditTrackingNumber] = React.useState("");
  const [savingTracking, setSavingTracking] = React.useState(false);
  const [trackingUpdateError, setTrackingUpdateError] = React.useState<string | null>(null);
  const refreshCarrierTracking = async () => {
    if (refreshingTracking) return;
    setRefreshingTracking(true);
    setTrackingError(null);
    try {
      const response = await workflowFetch(`/api/shipping/${id}/track`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't refresh tracking.");
      setCarrierTracking(result.data);
      await fetchShipment();
    } catch (error) {
      setTrackingError(error instanceof Error ? error.message : "Couldn't refresh tracking.");
    } finally { setRefreshingTracking(false); }
  };
  const handleSaveTrackingCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTracking) return;
    setSavingTracking(true);
    setTrackingUpdateError(null);
    try {
      const response = await workflowFetch(`/api/shipping/${id}/track`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrier: editCarrier,
          trackingNumber: editTrackingNumber.trim(),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't update tracking number.");
      setEditingTracking(false);
      await fetchShipment();
      if (result.trackingWarning) {
        setTrackingError(result.trackingWarning);
      }
    } catch (error) {
      setTrackingUpdateError(error instanceof Error ? error.message : "Couldn't update tracking number.");
    } finally {
      setSavingTracking(false);
    }
  };
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [dispatchLoading, setDispatchLoading] = React.useState(false);
  const [dispatchError, setDispatchError] = React.useState<string | null>(null);

  // Cancellation State
  const [showCancelModal, setShowCancelModal] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [cancelLoading, setCancelLoading] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  const [showLabelHistory, setShowLabelHistory] = React.useState(false);

  const fetchShipment = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const res = await workflowFetch(`/api/shipping/${id}`);
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error || "Couldn't load this shipment. Reload the page and try again.");
      }
      const json = await res.json();
      if (currentRequestId !== requestId.current) return;
      setShipment(json.data);
      const orderTitle = json.data.externalOrderId
        ? `Order #${json.data.externalOrderId}`
        : json.data.shipmentNumber || json.data.customerName || "Shipment details";
      document.title = formatPageTitle(orderTitle);
      setShippingLabelAttachmentId(json.data.shippingLabelAttachmentId || null);
      if (json.data.dimensions) {
        setDimLength(String(json.data.dimensions.length ?? ""));
        setDimWidth(String(json.data.dimensions.width ?? ""));
        setDimHeight(String(json.data.dimensions.height ?? ""));
        setDimUnit(json.data.dimensions.unit === "cm" ? "cm" : "in");
      }
      if (json.data.packageWeight) setPackageWeight(String(json.data.packageWeight));
      if (json.data.packageWeightUnit) setWeightUnit(json.data.packageWeightUnit);
      if (json.data.carrier) {
        setCarrier(json.data.carrier);
        setLabelCarrier(json.data.carrier);
        setEditCarrier(json.data.carrier);
      }
      if (json.data.trackingNumber) {
        setTrackingNumber(json.data.trackingNumber);
        setLabelTracking(json.data.trackingNumber);
        setEditTrackingNumber(json.data.trackingNumber);
      }
      if (json.data.trackingStatus || (Array.isArray(json.data.trackingEvents) && json.data.trackingEvents.length > 0)) {
        setCarrierTracking({
          status: json.data.trackingStatus || "UNKNOWN",
          statusDetail: json.data.trackingStatusDetail ?? null,
          eventAt: json.data.trackingEventAt ?? null,
          updatedAt: json.data.trackingUpdatedAt ?? null,
          events: json.data.trackingEvents ?? [],
        });
      } else {
        setCarrierTracking(null);
      }
      setTrackingError(
        json.data.trackingRegistrationError && json.data.trackingRegistrationError !== "Carrier scans not yet available"
          ? json.data.trackingRegistrationError
          : null
      );
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load this shipment. Reload the page and try again.",
      });
    }
  }, [id]);

  const handleCarrierLabelUpload = async (file: File) => {
    if (!file) return;

    const isAwaiting = shipment?.status === "AWAITING_LABEL";
    const effectiveTracking = labelTracking.trim() || shipment?.trackingNumber?.trim() || "";
    if (!isAwaiting && !effectiveTracking) {
      setLabelUploadError("Enter a tracking number before uploading a shipping label.");
      return;
    }

    setLabelUploading(true);
    setLabelUploadError(null);
    try {
      const mimeType = resolveLabelMimeType(file.name, file.type);
      const presignRes = await workflowFetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          category: "CARRIER_LABEL",
          entityType: "SHIPMENT_ORDER",
          entityId: id,
        }),
      });
      const presignData = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignData.error || "Couldn't prepare the label upload. Try again.");

      const uploaded = await workflowFetch(presignData.data.uploadUrl, {
        method: "PUT",
        headers: presignData.data.uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });
      if (!uploaded.ok) throw new Error(`Couldn't upload the shipping label (storage returned ${uploaded.status}). Try again.`);

      const registerRes = await workflowFetch(`/api/shipping/${id}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          fileKey: presignData.data.fileKey,
          mimeType,
          fileSizeBytes: file.size,
          carrier: labelCarrier || undefined,
          trackingNumber: effectiveTracking || undefined,
          ...(isAwaiting ? { completeLabelRequest: false } : {}),
        }),
      });
      const registerData = await registerRes.json();
      if (!registerRes.ok) throw new Error(registerData.error || "Couldn't attach the shipping label. Try again.");

      setShippingLabelAttachmentId(registerData.data.attachmentId);
      await fetchShipment();
    } catch (uploadError: any) {
      setLabelUploadError(
        uploadError?.name === "TypeError"
          ? "Couldn't reach secure file storage. Check the connection and try again."
          : uploadError.message || "Couldn't upload the shipping label. Try again."
      );
    } finally {
      setLabelUploading(false);
    }
  };

  const handleRemoveLabel = async () => {
    try {
      const res = await workflowFetch(`/api/shipping/${id}/label`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Couldn't remove the shipping label.");
      }
      setShippingLabelAttachmentId(null);
      await fetchShipment();
    } catch (err: any) {
      setLabelUploadError(err.message || "Couldn't remove the shipping label.");
    }
  };

  const handleCompleteLabelRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const attachmentId = shipment?.shippingLabelAttachment?.id || shippingLabelAttachmentId;
    if (!attachmentId) {
      setLabelUploadError("Upload a shipping label file first.");
      return;
    }
    const effectiveTracking = labelTracking.trim() || shipment?.trackingNumber?.trim() || "";
    if (!effectiveTracking) {
      setLabelUploadError("Enter a tracking number before sending the label to warehouse.");
      return;
    }
    setLabelSubmitting(true);
    setLabelUploadError(null);
    try {
      const res = await workflowFetch(`/api/shipping/${id}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attachmentId,
          carrier: labelCarrier || undefined,
          trackingNumber: effectiveTracking,
          completeLabelRequest: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't save the shipping label. Try again.");
      }
      await fetchShipment();
      if (data.trackingWarning) {
        setTrackingError(data.trackingWarning);
      }
    } catch (err: any) {
      setLabelUploadError(err.message || "Couldn't save the shipping label. Try again.");
    } finally {
      setLabelSubmitting(false);
    }
  };

  React.useEffect(() => {
    if (id) fetchShipment();
    return () => {
      requestId.current += 1;
    };
  }, [id, fetchShipment]);

  const gatherItem = async (item: any) => {
    if (pickLoading) return;
    if (!isGiftShipment && !item.imageUrl) {
      setPickMessage({ text: "Upload an item photo before gathering this item.", type: "error" });
      return;
    }
    const serialUnitId = selectedSerials[item.id];
    if (item.isSerialized && !serialUnitId) {
      setPickMessage({ text: "Choose the serial number for this item first.", type: "error" });
      return;
    }

    setPickLoading(true);
    setPickMessage(null);
    try {
      const res = await workflowFetch(`/api/shipping/${id}/pick`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          picks: [
            {
              itemId: item.id,
              quantity: 1,
              serializedUnitIds: item.isSerialized ? [serialUnitId] : undefined,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't gather this item. Try again.");
      setPickMessage({ text: `Gathered one item: ${item.sku}`, type: "success" });
      if (item.isSerialized) {
        setSelectedSerials((current) => ({ ...current, [item.id]: "" }));
      }
      fetchShipment();
    } catch (err: any) {
      setPickMessage({ text: err.message || "Couldn't gather this item. Try again.", type: "error" });
    } finally {
      setPickLoading(false);
    }
  };

  const handleItemPhotoUpload = async (file: File) => {
    if (!file || !itemPhotoTarget || itemPhotoUploading) return;
    const mimeType = resolvePhotoMimeType(file.name, file.type);
    if (!mimeType) {
      setItemPhotoError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setItemPhotoError("Choose an image smaller than 25 MB.");
      return;
    }

    setItemPhotoUploading(true);
    setItemPhotoError(null);
    try {
      const presignRes = await workflowFetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          category: "OTHER",
          entityType: "INVENTORY_ITEM",
          entityId: itemPhotoTarget.productId,
        }),
      });
      const presignData = await presignRes.json().catch(() => null);
      if (!presignRes.ok) {
        throw new Error(presignData?.error || "Couldn't prepare the photo upload. Try again.");
      }

      const uploaded = await workflowFetch(presignData.data.uploadUrl, {
        method: "PUT",
        headers: presignData.data.uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });
      if (!uploaded.ok) {
        throw new Error(`Couldn't upload the item photo (storage returned ${uploaded.status}). Try again.`);
      }

      const saveRes = await workflowFetch(`/api/inventory/items/${itemPhotoTarget.productId}/image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          fileKey: presignData.data.fileKey,
          mimeType,
          fileSizeBytes: file.size,
        }),
      });
      const saveData = await saveRes.json().catch(() => null);
      if (!saveRes.ok) {
        throw new Error(saveData?.error || "Couldn't save this item photo. Try again.");
      }

      setItemPhotoTarget(null);
      setPickMessage({ text: `Photo saved for ${itemPhotoTarget.sku}.`, type: "success" });
      await fetchShipment();
    } catch (uploadError: any) {
      setItemPhotoError(
        uploadError?.name === "TypeError"
          ? "Couldn't reach secure file storage. Check the connection and try again."
          : uploadError?.message || "Couldn't save this item photo. Try again."
      );
    } finally {
      setItemPhotoUploading(false);
    }
  };

  // Handle Packing & Dimensions Submit
  const submitPacking = async (requestLabel: boolean) => {
    setPackingLoading(true);
    setPackingError(null);
    try {
      const lengthNum = Number(dimLength);
      const widthNum = Number(dimWidth);
      const heightNum = Number(dimHeight);
      const weightNum = Number(packageWeight);
      const hasAnyDim = dimLength.trim() !== "" || dimWidth.trim() !== "" || dimHeight.trim() !== "";

      if (requestLabel) {
        if (
          !Number.isFinite(lengthNum) || lengthNum <= 0 ||
          !Number.isFinite(widthNum) || widthNum <= 0 ||
          !Number.isFinite(heightNum) || heightNum <= 0
        ) {
          throw new Error("Enter valid package length, width, and height greater than 0.");
        }
        if (!Number.isFinite(weightNum) || weightNum <= 0) {
          throw new Error("Enter a valid package weight greater than 0.");
        }
      } else if (hasAnyDim && (
        !Number.isFinite(lengthNum) || lengthNum <= 0 ||
        !Number.isFinite(widthNum) || widthNum <= 0 ||
        !Number.isFinite(heightNum) || heightNum <= 0
      )) {
        throw new Error("Enter all three dimensions greater than 0.");
      }

      const dimensionsPayload =
        Number.isFinite(lengthNum) && lengthNum > 0 &&
        Number.isFinite(widthNum) && widthNum > 0 &&
        Number.isFinite(heightNum) && heightNum > 0
          ? { length: lengthNum, width: widthNum, height: heightNum, unit: dimUnit }
          : undefined;

      const res = await workflowFetch(`/api/shipping/${id}/pack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packageCount: 1,
          dimensions: dimensionsPayload,
          packageWeight: Number.isFinite(weightNum) && weightNum > 0 ? weightNum : undefined,
          packageWeightUnit: Number.isFinite(weightNum) && weightNum > 0 ? weightUnit : undefined,
          requestLabel,
          shippingLabelAttachmentId: shippingLabelAttachmentId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't save packing details. Try again.");
      }

      fetchShipment();
    } catch (err: any) {
      setPackingError(err.message || "Couldn't save packing details. Try again.");
    } finally {
      setPackingLoading(false);
    }
  };

  const handlePackingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const shouldRequestLabel = !shippingLabelAttachmentId && shipment?.status !== "PACKED";
    await submitPacking(shouldRequestLabel);
  };

  // Handle Dispatch Submit
  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!carrier) {
      setDispatchError("Select a delivery company.");
      return;
    }
    setDispatchLoading(true);
    setDispatchError(null);
    try {
      const res = await workflowFetch(`/api/shipping/${id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrier,
          trackingNumber: trackingNumber.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't mark this shipment as shipped. Try again.");
      }

      await fetchShipment();
      if (data.trackingWarning) {
        setTrackingError(data.trackingWarning);
      }
    } catch (err: any) {
      setDispatchError(`Couldn't mark this shipment as shipped: ${err.message}`);
    } finally {
      setDispatchLoading(false);
    }
  };

  // Handle Cancel Submit
  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) return;

    setCancelLoading(true);
    setCancelError(null);
    try {
      const res = await workflowFetch(`/api/shipping/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't cancel the shipment. Try again.");
      }

      setShowCancelModal(false);
      setCancelReason("");
      fetchShipment();
    } catch (err: any) {
      setCancelError(`Couldn't cancel the shipment: ${err.message}`);
    } finally {
      setCancelLoading(false);
    }
  };

  if (loading && !shipment) {
    return (
      <AppShell>
        <ShippingDetailSkeleton />
      </AppShell>
    );
  }

  if (!shipment) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Shipment unavailable"
          description={error || "Couldn't load this shipment. Try again or return to shipping."}
          actions={
            <>
              <Button onClick={fetchShipment}>Try again</Button>
              <PageBackLink href="/shipping" label="Back to shipping" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  const totalReq = shipment.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
  const totalPick = shipment.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
  const isFullyPicked = totalPick >= totalReq && totalReq > 0;
  const isPartiallyPicked = totalPick > 0 && !isFullyPicked;
  const isAwaitingLabel = shipment.status === "AWAITING_LABEL";
  const isDeliveredShipment = shipment.status === "DELIVERED";
  const isDispatched = shipment.status === "DISPATCHED" || isDeliveredShipment;
  const isMeasuredAndPacked = isAwaitingLabel || shipment.status === "PACKED" || isDispatched;
  const isPacked = shipment.status === "PACKED" || isDispatched;
  const isSupplierReturn = shipment.purpose === "SUPPLIER_RETURN";
  const isGiftShipment = shipment.purpose === "GIFT";
  const awaitingSupplierLabel = isSupplierReturn && shipment.status === "DRAFT";
  const shipmentCanBePicked = !awaitingSupplierLabel && canPerformShipmentAction(shipment.status, "PICK");
  const shipmentCanBePacked = canPerformShipmentAction(shipment.status, "PACK");
  const shipmentCanBeDispatched = canPerformShipmentAction(shipment.status, "DISPATCH");
  const shipmentCanBeCancelled = canPerformShipmentAction(shipment.status, "CANCEL");
  const shipmentCanUploadLabel = canPerformShipmentAction(shipment.status, "UPLOAD_LABEL");
  const progressSteps = [
    { label: "Items set aside", state: "complete" as const },
    {
      label: `Gathered ${totalPick}/${totalReq}`,
      state: isFullyPicked ? "complete" as const : isPartiallyPicked ? "active" as const : "pending" as const,
    },
    {
      label: "Dimensions & weight",
      state: isMeasuredAndPacked ? "complete" as const : isFullyPicked && shipment.status !== "CANCELLED" ? "active" as const : "pending" as const,
    },
    {
      label: "Label",
      state: isPacked ? "complete" as const : isAwaitingLabel ? "active" as const : "pending" as const,
    },
    {
      label: "Ship",
      state: isDispatched ? "complete" as const : shipment.status === "PACKED" ? "active" as const : "pending" as const,
    },
    {
      label: "Delivered",
      state: isDeliveredShipment ? "complete" as const : shipment.status === "DISPATCHED" ? "active" as const : "pending" as const,
    },
  ];

  const renderLabelCarrierAndTrackingFields = (trackingInputId: string) => (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label className="mb-1 block text-sm font-medium">Delivery company</label>
        <SearchableSelect
          aria-label="Label delivery company"
          value={labelCarrier}
          onChange={(val) => setLabelCarrier(val)}
          disabled={labelUploading || labelSubmitting}
          placeholder="Select delivery company"
          searchPlaceholder="Search carriers..."
          options={[
            { value: "USPS", label: "USPS" },
            { value: "UPS", label: "UPS" },
            { value: "FEDEX", label: "FedEx" },
            { value: "DHL", label: "DHL" },
            { value: "OTHER", label: "Other" },
          ]}
        />
      </div>
      <div>
        <label htmlFor={trackingInputId} className="mb-1 block text-sm font-medium">
          Tracking number *
        </label>
        <Input
          id={trackingInputId}
          value={labelTracking}
          onChange={(e) => setLabelTracking(e.target.value)}
          disabled={labelUploading || labelSubmitting}
          placeholder="Enter tracking number"
          required
          className="font-mono"
        />
      </div>
    </div>
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 pb-6">
        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error} Showing the last loaded version.
          </p>
        )}
        {/* Navigation & Header */}
        <div className="flex flex-col gap-3">
          <PageBackLink href="/shipping" label="Back to shipments" />
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="type-page-title break-all">
                  {shipment.externalOrderId
                    ? `Order #${shipment.externalOrderId}`
                    : shipment.customerName || "Shipment"}
                 <PendingActionDot count={shipment && pendingAuthorization && getShippingPendingAction(shipment, pendingAuthorization) ? 1 : 0} /></h1>
                <Badge
                  variant={
                    shipment.status === "DELIVERED"
                      ? "success"
                      : shipment.status === "DISPATCHED"
                      ? "secondary"
                      : shipment.status === "CANCELLED"
                      ? "destructive"
                      : shipment.status === "AWAITING_LABEL"
                      ? "warning"
                      : shipment.status === "PACKED"
                      ? "default"
                      : isFullyPicked
                      ? "info"
                      : isPartiallyPicked
                      ? "warning"
                      : "outline"
                  }
                >
                  {formatDisplayValue(shipment.status)}
                </Badge>
                {isGiftShipment && (
                  <Badge variant="secondary">
                    Gift
                  </Badge>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() =>
                  printShippingParcelSlip({
                    orderId: shipment.externalOrderId,
                    accountName: shipment.ebayAccount?.accountName,
                    carrier: shipment.carrier,
                    trackingNumber: shipment.trackingNumber,
                    recipientName: shipment.customerName,
                    destinationAddress: [shipment.shippingAddress?.street1, shipment.shippingAddress?.street2, shipment.shippingAddress?.city, shipment.shippingAddress?.state, shipment.shippingAddress?.postalCode, shipment.shippingAddress?.country].filter(Boolean).join(", "),
                    createdAt: shipment.createdAt,
                    items: shipment.items?.map((item: any) => ({
                      sku: item.sku,
                      title: item.title,
                      quantity: item.requestedQuantity,
                    })),
                  })
                }
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print parcel slip
              </Button>
              {canCancel && !isSupplierReturn && shipmentCanBeCancelled && shipment.status !== "CANCELLED" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:bg-destructive/5"
                  onClick={() => setShowCancelModal(true)}
                >
                  <Ban className="h-4 w-4 mr-1" aria-hidden="true" />
                  Cancel shipment
                </Button>
              )}
            </div>
          </div>
        </div>

        {!awaitingSupplierLabel && (
          <ol aria-label="Shipment steps" className="grid grid-cols-2 gap-x-4 gap-y-2 border-b sm:grid-cols-6 sm:gap-x-0">
            {progressSteps.map((step, index) => (
              <li
                key={step.label}
                aria-current={step.state === "active" ? "step" : undefined}
                className={`flex min-w-0 items-center gap-2 border-b-2 px-2 py-3 text-sm ${
                  step.state === "active"
                    ? "border-primary text-foreground"
                    : step.state === "complete"
                    ? "border-transparent text-secondary-foreground"
                    : "border-transparent text-muted-foreground"
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
                    step.state === "active"
                      ? "border-primary bg-primary text-primary-foreground"
                      : step.state === "complete"
                      ? "border-border bg-muted text-foreground"
                      : "border-border bg-background text-muted-foreground"
                  }`}
                >
                  {step.state === "complete" ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> : index + 1}
                </span>
                <span className="truncate">{step.label}</span>
              </li>
            ))}
          </ol>
        )}

        {Array.isArray(shipment.labelChangeEvents) && shipment.labelChangeEvents.length > 0 && (() => {
          const events = shipment.labelChangeEvents as Array<{
            id: string;
            action: string;
            actorName: string;
            actorEmail: string;
            actorRole: string;
            oldValues: Record<string, unknown> | null;
            newValues: Record<string, unknown> | null;
            createdAt: string;
          }>;
          const formatEventLabel = (action: string) =>
            action === "SHIPMENT_LABEL_REMOVED"
              ? "Label removed"
              : action === "SHIPMENT_TRACKING_UPDATED"
              ? "Tracking updated"
              : "Label changed";
          const formatDiff = (event: (typeof events)[number]) => {
            const oldVals = event.oldValues ?? {};
            const newVals = event.newValues ?? {};
            const parts: string[] = [];
            if (oldVals.fileName !== newVals.fileName && (oldVals.fileName || newVals.fileName)) {
              parts.push(`Label: ${String(oldVals.fileName ?? "none")} → ${String(newVals.fileName ?? "removed")}`);
            }
            if (oldVals.carrier !== newVals.carrier && (oldVals.carrier || newVals.carrier)) {
              parts.push(`Carrier: ${String(oldVals.carrier ?? "none")} → ${String(newVals.carrier ?? "none")}`);
            }
            if (oldVals.trackingNumber !== newVals.trackingNumber && (oldVals.trackingNumber || newVals.trackingNumber)) {
              parts.push(`Tracking: ${String(oldVals.trackingNumber ?? "none")} → ${String(newVals.trackingNumber ?? "none")}`);
            }
            return parts;
          };
          const latest = events[0]!;
          const latestParts = formatDiff(latest);
          const olderEvents = showLabelHistory ? events.slice(1) : [];

          return (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/[0.07] p-3.5 text-sm"
              data-testid="shipment-label-change-banner"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-destructive text-destructive-foreground">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="destructive" className="text-[10px] leading-tight">
                        {formatEventLabel(latest.action)}
                      </Badge>
                      <span className="font-semibold text-foreground">{latest.actorName}</span>
                      <time
                        dateTime={latest.createdAt}
                        className="text-xs tabular-nums text-muted-foreground"
                      >
                        {new Date(latest.createdAt).toLocaleString()}
                      </time>
                    </div>
                    {latestParts.length > 0 && (
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-xs text-foreground">
                        {latestParts.map((part) => (
                          <span key={part}>{part}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {events.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 border-destructive/30 bg-background px-2.5 text-xs"
                    onClick={() => setShowLabelHistory((prev) => !prev)}
                  >
                    {showLabelHistory ? "Hide history" : `History (${events.length})`}
                  </Button>
                )}
              </div>
              {olderEvents.length > 0 && (
                <div className="mt-3 space-y-2 border-t border-destructive/20 pt-2.5 pl-9">
                  {olderEvents.map((event) => {
                    const parts = formatDiff(event);
                    return (
                      <div key={event.id} className="space-y-0.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-destructive">{formatEventLabel(event.action)}</span>
                          <span className="font-medium text-foreground">{event.actorName}</span>
                          <time dateTime={event.createdAt} className="tabular-nums text-muted-foreground">
                            {new Date(event.createdAt).toLocaleString()}
                          </time>
                        </div>
                        {parts.length > 0 && (
                          <div className="flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-muted-foreground">
                            {parts.map((part) => (
                              <span key={part}>{part}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {awaitingSupplierLabel && (
          <Card>
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Supplier return label
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {canSubmitDisposition ? (
                <div className="space-y-4">
                  {renderLabelCarrierAndTrackingFields("supplier-label-tracking-number")}
                  <FileUploadDropzone
                    title="Attach supplier return label *"
                    hint="Drag and drop or browse · PDF, PNG, JPEG, or WebP up to 10 MB"
                    uploading={labelUploading}
                    uploadingText="Uploading label…"
                    error={labelUploadError}
                    disabled={labelUploading}
                    file={
                      shipment.shippingLabelAttachment?.viewUrl
                        ? {
                            url: shipment.shippingLabelAttachment.viewUrl,
                            fileName: shipment.shippingLabelAttachment.fileName || "Supplier return label",
                            mimeType: shipment.shippingLabelAttachment.mimeType,
                            fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                            category: "CARRIER_LABEL",
                          }
                        : null
                    }
                    onFileSelect={handleCarrierLabelUpload}
                    onPreview={() => {
                      if (shipment.shippingLabelAttachment?.viewUrl) {
                        setPreviewFile({
                          url: shipment.shippingLabelAttachment.viewUrl,
                          fileName: shipment.shippingLabelAttachment.fileName || "Supplier return label",
                          mimeType: shipment.shippingLabelAttachment.mimeType,
                          fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                          category: "CARRIER_LABEL",
                        });
                      }
                    }}
                    onRemove={handleRemoveLabel}
                  />
                </div>
              ) : shipment.shippingLabelAttachment?.viewUrl ? (
                <FilePreviewCard
                  file={{
                    url: shipment.shippingLabelAttachment.viewUrl,
                    fileName: shipment.shippingLabelAttachment.fileName || "Supplier return label",
                    mimeType: shipment.shippingLabelAttachment.mimeType,
                    fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                    category: "CARRIER_LABEL",
                  }}
                  onPreview={() => setPreviewFile({
                    url: shipment.shippingLabelAttachment.viewUrl,
                    fileName: shipment.shippingLabelAttachment.fileName || "Supplier return label",
                    mimeType: shipment.shippingLabelAttachment.mimeType,
                    fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                    category: "CARRIER_LABEL",
                  })}
                />
              ) : (
                <p className="text-muted-foreground">This shipment is waiting for its supplier-provided label.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Shipment Details */}
        <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-start gap-4">
          <Card className="lg:col-span-5">
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {isSupplierReturn ? "Supplier details" : isGiftShipment ? "Gift order details" : "Order details"}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="block text-xs text-muted-foreground">Order / Customer name</span>
                  <span className="font-medium text-foreground">{shipment.customerName || "—"}</span>
                </div>
                {shipment.externalOrderId && (
                  <div>
                    <span className="block text-xs text-muted-foreground">eBay order number</span>
                    <span className="font-mono font-medium text-foreground">{shipment.externalOrderId}</span>
                  </div>
                )}
                {isSupplierReturn && shipment.vendor?.contactPerson && (
                  <div>
                    <span className="block text-xs text-muted-foreground">Supplier contact</span>
                    <span className="font-medium text-foreground">{shipment.vendor.contactPerson}</span>
                  </div>
                )}
                {isSupplierReturn && shipment.rmaRecord && (
                  <div>
                    <span className="block text-xs text-muted-foreground">Original order</span>
                    <Link href={`/rma/${shipment.rmaRecord.id}`} className="font-mono font-medium text-primary hover:underline">
                      {shipment.rmaRecord.orderId ? `Order #${shipment.rmaRecord.orderId}` : "View return"}
                    </Link>
                  </div>
                )}
                {shipment.shippingAddress?.phone && (
                  <div>
                    <span className="block text-xs text-muted-foreground">Customer phone</span>
                    <span className="font-medium text-foreground">{shipment.shippingAddress.phone}</span>
                  </div>
                )}
                {(shipment.shippingAddress?.street1 ||
                  shipment.shippingAddress?.street2 ||
                  shipment.shippingAddress?.city ||
                  shipment.shippingAddress?.state ||
                  shipment.shippingAddress?.postalCode ||
                  shipment.shippingAddress?.country) && (
                  <div className="sm:col-span-2">
                    <span className="block text-xs text-muted-foreground">
                      {isSupplierReturn ? "Supplier address" : "Customer address"}
                    </span>
                    <span className="font-medium text-foreground">
                      {[
                        shipment.shippingAddress.street1,
                        shipment.shippingAddress.street2,
                        [shipment.shippingAddress.city, shipment.shippingAddress.state, shipment.shippingAddress.postalCode].filter(Boolean).join(", "),
                        shipment.shippingAddress.country,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                )}
                {shipment.ebayAccount?.accountName && (
                  <div>
                    <span className="block text-xs text-muted-foreground">eBay account</span>
                    <span className="font-medium text-foreground">{shipment.ebayAccount.accountName}</span>
                  </div>
                )}
                {(() => {
                  const visibleNotes = formatVisibleShippingNotes(
                    shipment.notes,
                    Boolean(shipment.dimensions || shipment.packageWeight)
                  );
                  return visibleNotes ? (
                    <div className="sm:col-span-2">
                      <span className="block text-xs text-muted-foreground">Shipping notes</span>
                      <span className="text-foreground">{visibleNotes}</span>
                    </div>
                  ) : null;
                })()}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader className="py-3">
              <CardTitle className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Box className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Delivery details
                </span>
                {shipment.trackingNumber &&
                  shipment.status !== "CANCELLED" &&
                  (canDispatch || canCreateLabel) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setTrackingUpdateError(null);
                        setEditCarrier(shipment.carrier || "");
                        setEditTrackingNumber(shipment.trackingNumber || "");
                        setEditingTracking((prev) => !prev);
                      }}
                    >
                      <Pencil className="mr-1 h-3 w-3" aria-hidden="true" />
                      {editingTracking ? "Cancel" : "Edit tracking"}
                    </Button>
                  )}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-3">
              {editingTracking && (
                <form onSubmit={handleSaveTrackingCorrection} className="space-y-3 rounded-md border bg-muted/20 p-3">
                  {trackingUpdateError && (
                    <p role="alert" className="text-xs font-medium text-destructive">
                      {trackingUpdateError}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-xs font-medium">Delivery company *</label>
                      <SearchableSelect
                        aria-label="Edit delivery company"
                        value={editCarrier}
                        onChange={(val) => setEditCarrier(val)}
                        disabled={savingTracking}
                        placeholder="Select delivery company"
                        searchPlaceholder="Search carriers..."
                        options={[
                          { value: "USPS", label: "USPS" },
                          { value: "UPS", label: "UPS" },
                          { value: "FEDEX", label: "FedEx" },
                          { value: "DHL", label: "DHL" },
                          { value: "OTHER", label: "Other" },
                        ]}
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-tracking-number" className="mb-1 block text-xs font-medium">Tracking number *</label>
                      <Input
                        id="edit-tracking-number"
                        value={editTrackingNumber}
                        onChange={(e) => setEditTrackingNumber(e.target.value)}
                        disabled={savingTracking}
                        required
                        className="font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={savingTracking || !editCarrier || !editTrackingNumber.trim()}
                      isPending={savingTracking}
                      loadingText="Updating tracking…"
                    >
                      Save tracking &amp; track
                    </Button>
                  </div>
                </form>
              )}
              {shipment.trackingNumber ? (
                <CarrierTrackingProgressBar
                  carrier={shipment.carrier}
                  trackingNumber={shipment.trackingNumber}
                  trackingStatus={carrierTracking?.status}
                  trackingStatusDetail={carrierTracking?.statusDetail}
                  trackingEventAt={carrierTracking?.eventAt}
                  trackingUpdatedAt={carrierTracking?.updatedAt}
                  events={carrierTracking?.events}
                  onRefresh={refreshCarrierTracking}
                  isRefreshing={refreshingTracking}
                  errorMessage={trackingError}
                />
              ) : <p>No tracking number recorded.</p>}

              {shipment.shippingLabelAttachment?.viewUrl && (
                <div className="pt-2 border-t border-border">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">Shipping label</span>
                    {!isDispatched && shipmentCanUploadLabel && (canCreateLabel || canPack) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                        onClick={handleRemoveLabel}
                        disabled={labelUploading || labelSubmitting}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  <FilePreviewCard
                    file={{
                      url: shipment.shippingLabelAttachment.viewUrl,
                      fileName: shipment.shippingLabelAttachment.fileName || "Shipping label",
                      mimeType: shipment.shippingLabelAttachment.mimeType,
                      fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                      category: "CARRIER_LABEL",
                    }}
                    onPreview={() =>
                      setPreviewFile({
                        url: shipment.shippingLabelAttachment!.viewUrl!,
                        fileName: shipment.shippingLabelAttachment!.fileName || "Shipping label",
                        mimeType: shipment.shippingLabelAttachment!.mimeType,
                        fileSizeBytes: shipment.shippingLabelAttachment!.fileSizeBytes,
                        category: "CARRIER_LABEL",
                      })
                    }
                  />
                </div>
              )}

              {shipment.dispatchedAt && (
                <div className="text-xs tabular-nums text-muted-foreground pt-1">
                  Sent on: {new Date(shipment.dispatchedAt).toLocaleString()}
                </div>
              )}
              {shipment.deliveredAt && (
                <div className="text-xs tabular-nums text-success pt-0.5 font-medium">
                  Delivered on: {new Date(shipment.deliveredAt).toLocaleString()}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Picking */}
        {shipment.status !== "CANCELLED" && !awaitingSupplierLabel && (
          <Card className="border-primary/20">
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Package className="h-5 w-5 text-primary" aria-hidden="true" />
                  Gather items
                </div>
                <div className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
                  {totalPick} / {totalReq} items gathered
                </div>
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* Gather Feedback Banner */}
              {pickMessage && (
                <div
                  className={`flex items-center gap-2 rounded-md p-3 text-sm ${
                    pickMessage.type === "success"
                      ? "bg-success/10 text-success"
                      : "bg-destructive/15 text-destructive"
                  }`}
                >
                  {pickMessage.type === "success" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  {pickMessage.text}
                </div>
              )}

              {/* Line Items Table */}
              <Table caption="Items in this shipment">
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Item type</TableHead>
                    <TableHead className="text-right">Needed</TableHead>
                    <TableHead className="text-right">Gathered</TableHead>
                    <TableHead className="text-right">Packed</TableHead>
                    <TableHead>Progress</TableHead>
                    {shipmentCanBePicked && (
                      <TableHead className="text-right">Action</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shipment.items?.map((item: any) => {
                    const isItemFull = item.pickedQuantity >= item.requestedQuantity;
                    const isItemPart = item.pickedQuantity > 0 && !isItemFull;
                    const serialOptions = (shipment.availableSerials ?? []).filter(
                      (option: any) => option.itemId === item.id
                    );
                    const checkinPhotos = (
                      item.imageSource === "CHECKIN" && Array.isArray(item.checkinPhotos)
                        ? item.checkinPhotos
                        : []
                    ) as Array<{
                      id: string;
                      url: string;
                      fileName: string;
                      mimeType?: string | null;
                      fileSizeBytes?: number | null;
                      category?: string | null;
                    }>;
                    const hasPhoto = Boolean(item.imageUrl);
                    const needsMandatoryPhoto = !isGiftShipment && !hasPhoto;
                    const canUploadPhoto =
                      Boolean(item.productId) &&
                      (canAdjustInventory || (canPick && item.imageSource !== "CATALOG"));
                    const itemDisplayName = item.title || item.sku;
                    const previewFiles: DocumentPreviewFile[] =
                      item.imageSource === "CHECKIN" && checkinPhotos.length > 0
                        ? checkinPhotos.map((photo) => ({
                            url: photo.url,
                            fileName: photo.fileName || `${itemDisplayName} (${item.sku})`,
                            mimeType: photo.mimeType ?? undefined,
                            fileSizeBytes: photo.fileSizeBytes ?? undefined,
                            category: photo.category ?? "RECEIVING_PHOTO",
                          }))
                        : item.imageUrl
                        ? [
                            {
                              url: item.imageUrl,
                              fileName: item.imageFileName || `${itemDisplayName} (${item.sku})`,
                              mimeType: item.imageMimeType ?? undefined,
                              fileSizeBytes: item.imageSizeBytes ?? undefined,
                              category: "INVENTORY_ITEM",
                            },
                          ]
                        : [];
                    const openItemPreview = () => {
                      if (previewFiles.length > 0) {
                        setPreviewFile(null);
                        setPreviewGallery({ files: previewFiles, index: 0 });
                      }
                    };
                    const openPhotoDialog = () => {
                      if (!item.productId) return;
                      setItemPhotoError(null);
                      setItemPhotoTarget({
                        productId: item.productId,
                        sku: item.sku,
                        title: item.title ?? null,
                        hasExistingCatalogImage: item.imageSource === "CATALOG",
                      });
                    };

                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex items-center gap-3 min-w-0">
                            {hasPhoto ? (
                              <button
                                type="button"
                                onClick={openItemPreview}
                                aria-label={
                                  item.imageSource === "CHECKIN"
                                    ? `Preview check-in photo for ${itemDisplayName}`
                                    : `Preview photo for ${itemDisplayName}`
                                }
                                title={item.imageSource === "CHECKIN" ? "Check-in photo" : `Preview photo of ${itemDisplayName}`}
                                className="group relative flex size-10 shrink-0 cursor-zoom-in items-center justify-center overflow-hidden rounded-lg border border-border bg-muted"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={item.imageUrl}
                                  alt={itemDisplayName}
                                  width={40}
                                  height={40}
                                  loading="lazy"
                                  decoding="async"
                                  className="size-full object-cover transition-transform group-hover:scale-110"
                                />
                                <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                                  <Eye className="size-3.5 text-white" aria-hidden="true" />
                                </span>
                              </button>
                            ) : canUploadPhoto && !isGiftShipment ? (
                              <button
                                type="button"
                                onClick={openPhotoDialog}
                                aria-label={`Add required photo for ${item.sku}`}
                                title={`Add required photo for ${item.sku}`}
                                className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-dashed border-warning/60 bg-warning/10 text-warning transition-colors hover:bg-warning/20"
                              >
                                <ImagePlus className="size-4" aria-hidden="true" />
                              </button>
                            ) : (
                              <span
                                className={`flex size-10 shrink-0 items-center justify-center rounded-lg border ${
                                  needsMandatoryPhoto
                                    ? "border-dashed border-warning/60 bg-warning/10 text-warning"
                                    : "border-border bg-muted text-muted-foreground"
                                }`}
                              >
                                <Package className="size-4" aria-hidden="true" />
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-foreground">{item.sku}</div>
                              {item.title && (
                                <p className="max-w-[240px] truncate text-xs text-muted-foreground" title={item.title}>
                                  {item.title}
                                </p>
                              )}
                              {item.imageSource === "CHECKIN" && checkinPhotos.length > 0 && (
                                <button
                                  type="button"
                                  onClick={openItemPreview}
                                  className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                                >
                                  <Camera className="size-3 shrink-0" aria-hidden="true" />
                                  Check-in photo{checkinPhotos.length > 1 ? `s (${checkinPhotos.length})` : ""}
                                </button>
                              )}
                              {needsMandatoryPhoto && (
                                canUploadPhoto ? (
                                  <button
                                    type="button"
                                    onClick={openPhotoDialog}
                                    className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-warning hover:underline"
                                  >
                                    Add photo *
                                  </button>
                                ) : (
                                  <Link
                                    href="/inventory"
                                    className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-warning hover:underline"
                                  >
                                    Photo required
                                  </Link>
                                )
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {item.isSerialized ? (
                            <span className="text-xs font-mono text-primary">
                              Serial number
                            </span>
                          ) : (
                            <span className="text-xs font-mono text-muted-foreground">
                              Item ID
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{item.requestedQuantity}</TableCell>
                        <TableCell className="text-right font-mono font-medium tabular-nums text-primary">
                          {item.pickedQuantity}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">{item.packedQuantity}</TableCell>
                        <TableCell>
                          {isItemFull ? (
                            <Badge variant="success" className="gap-1">
                              <Check className="h-3 w-3" aria-hidden="true" /> All items gathered
                            </Badge>
                          ) : isItemPart ? (
                            <Badge variant="warning" className="gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" /> Some items gathered
                            </Badge>
                          ) : (
                            <span className="inline-flex items-center text-xs font-medium text-muted-foreground">
                              Not gathered yet
                            </span>
                          )}
                        </TableCell>
                        {canPick && shipmentCanBePicked && (
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              {item.isSerialized && !isItemFull && (
                                <Select
                                  value={selectedSerials[item.id] ?? ""}
                                  onValueChange={(value) =>
                                    setSelectedSerials((current) => ({ ...current, [item.id]: value }))
                                  }
                                  disabled={pickLoading || serialOptions.length === 0}
                                >
                                  <SelectTrigger
                                    className="h-9 min-h-0 w-40 text-sm"
                                    aria-label={`Serial number for ${item.sku}`}
                                  >
                                    <SelectValue
                                      placeholder={serialOptions.length ? "Choose serial" : "No serials available"}
                                    />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {serialOptions.map((option: any) => (
                                      <SelectItem key={option.unitId} value={option.unitId}>
                                        {option.serialNumber}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  isItemFull ||
                                  pickLoading ||
                                  needsMandatoryPhoto ||
                                  (item.isSerialized && !selectedSerials[item.id])
                                }
                                title={needsMandatoryPhoto ? "Add an item photo before gathering" : undefined}
                                onClick={() => gatherItem(item)}
                              >
                                Gather item
                              </Button>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* Packing */}
        {shipment.status !== "CANCELLED" && !awaitingSupplierLabel && (
          <Card className={(!isFullyPicked || !shipmentCanBePacked) && !isMeasuredAndPacked ? "opacity-75 border-border" : ""}>
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Box className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Dimensions &amp; weight
                </div>
                {isPacked ? (
                  <Badge variant="success">Packed</Badge>
                ) : isAwaitingLabel ? (
                  <Badge variant="warning">Needs label</Badge>
                ) : (
                  <Badge variant={isFullyPicked ? "outline" : "warning"}>
                    {isFullyPicked ? "Ready to measure" : "More items needed"}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {(!isFullyPicked || !shipmentCanBePacked) && !isMeasuredAndPacked && (
                <div className="space-y-2 rounded-md border border-warning/30 bg-warning/10 p-4 text-warning">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    Gather all items before entering package details
                  </div>
                  <p className="text-sm">
                    {totalPick} of {totalReq} items are gathered. Gather the rest to continue.
                  </p>
                </div>
              )}

              {isMeasuredAndPacked ? (
                <div className="space-y-3 rounded-md bg-muted/40 p-4 text-sm">
                  <div className="flex items-center gap-1.5 font-medium text-success">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {isAwaitingLabel ? "Measurements submitted — waiting for label" : "Packing complete"}
                  </div>
                  {(shipment.dimensions || shipment.packageWeight) && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                      {shipment.dimensions && (
                        <div>
                          <span className="text-xs text-muted-foreground block">Dimensions (L × W × H)</span>
                          <span className="font-medium tabular-nums">
                            {shipment.dimensions.length} × {shipment.dimensions.width} × {shipment.dimensions.height}{" "}
                            {shipment.dimensions.unit || "in"}
                          </span>
                        </div>
                      )}
                      {shipment.packageWeight && (
                        <div>
                          <span className="text-xs text-muted-foreground block">Weight</span>
                          <span className="font-medium tabular-nums">
                            {shipment.packageWeight} {shipment.packageWeightUnit || "lbs"}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : canPack ? (
                <form onSubmit={handlePackingSubmit} className="space-y-4">
                  {packingError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{packingError}</p>}

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                    <div>
                      <label htmlFor="pack-dim-length" className="mb-1 block text-xs font-medium">Length *</label>
                      <Input
                        id="pack-dim-length"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={dimLength}
                        onChange={(e) => setDimLength(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                        placeholder="0"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="pack-dim-width" className="mb-1 block text-xs font-medium">Width *</label>
                      <Input
                        id="pack-dim-width"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={dimWidth}
                        onChange={(e) => setDimWidth(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                        placeholder="0"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="pack-dim-height" className="mb-1 block text-xs font-medium">Height *</label>
                      <Input
                        id="pack-dim-height"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={dimHeight}
                        onChange={(e) => setDimHeight(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                        placeholder="0"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="pack-dim-unit" className="mb-1 block text-xs font-medium">Unit</label>
                      <Select value={dimUnit} onValueChange={(v) => setDimUnit(v as "in" | "cm")} disabled={!isFullyPicked || packingLoading}>
                        <SelectTrigger id="pack-dim-unit" aria-label="Dimension unit">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="in">in</SelectItem>
                          <SelectItem value="cm">cm</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label htmlFor="pack-weight" className="mb-1 block text-xs font-medium">Weight *</label>
                      <Input
                        id="pack-weight"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={packageWeight}
                        onChange={(e) => setPackageWeight(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                        placeholder="0"
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="pack-weight-unit" className="mb-1 block text-xs font-medium">Weight unit</label>
                      <Select value={weightUnit} onValueChange={(v) => setWeightUnit(v as "lbs" | "oz" | "kg" | "g")} disabled={!isFullyPicked || packingLoading}>
                        <SelectTrigger id="pack-weight-unit" aria-label="Weight unit">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="lbs">lbs</SelectItem>
                          <SelectItem value="oz">oz</SelectItem>
                          <SelectItem value="kg">kg</SelectItem>
                          <SelectItem value="g">g</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="submit"
                      disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                      isPending={packingLoading}
                      loadingText="Submitting…"
                      className={!isFullyPicked ? "cursor-not-allowed opacity-70" : ""}
                    >
                      <Check className="h-4 w-4 mr-1" aria-hidden="true" />
                      {shippingLabelAttachmentId ? "Finish packing" : "Submit measurements & request label"}
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">You can view these details, but you can&apos;t enter packing measurements.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Shipping Label Creation (only shown while awaiting a label or missing one) */}
        {shipment.status !== "CANCELLED" &&
          !awaitingSupplierLabel &&
          (isAwaitingLabel ||
            (isPacked &&
              !shipment.shippingLabelAttachment?.viewUrl &&
              !isDispatched &&
              shipmentCanUploadLabel &&
              (canCreateLabel || canPack))) && (
          <Card className={isAwaitingLabel ? "border-warning/40" : ""}>
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Shipping label
                </div>
                {isPacked && shipment.shippingLabelAttachment?.viewUrl ? (
                  <Badge variant="success">Label attached</Badge>
                ) : isAwaitingLabel ? (
                  <Badge variant="warning">Needs label</Badge>
                ) : (
                  <Badge variant="outline">Optional</Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {isAwaitingLabel && (
                <div className="grid grid-cols-1 gap-3 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-3">
                  <div>
                    <span className="text-xs text-muted-foreground block">Dimensions (L × W × H)</span>
                    <span className="font-medium tabular-nums">
                      {shipment.dimensions
                        ? `${shipment.dimensions.length} × ${shipment.dimensions.width} × ${shipment.dimensions.height} ${shipment.dimensions.unit || "in"}`
                        : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">Weight</span>
                    <span className="font-medium tabular-nums">
                      {shipment.packageWeight
                        ? `${shipment.packageWeight} ${shipment.packageWeightUnit || "lbs"}`
                        : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">Destination</span>
                    <span className="font-medium">
                      {[
                        shipment.shippingAddress?.street1,
                        shipment.shippingAddress?.city,
                        shipment.shippingAddress?.state,
                        shipment.shippingAddress?.postalCode,
                      ]
                        .filter(Boolean)
                        .join(", ") || shipment.customerName}
                    </span>
                  </div>
                </div>
              )}

              {(isAwaitingLabel && canCreateLabel) || (!isDispatched && shipmentCanUploadLabel && (canCreateLabel || canPack) && !isAwaitingLabel) ? (
                <div className="space-y-4">
                  {renderLabelCarrierAndTrackingFields("label-tracking-number")}

                  <FileUploadDropzone
                    title={isAwaitingLabel ? "Upload shipping label *" : "Attach shipping label (optional)"}
                    hint="Drag and drop or browse · PDF, PNG, JPEG, or WebP up to 10 MB"
                    uploading={labelUploading}
                    uploadingText="Uploading shipping label…"
                    error={labelUploadError}
                    disabled={!shipmentCanUploadLabel || labelUploading || labelSubmitting}
                    file={
                      shipment.shippingLabelAttachment?.viewUrl
                        ? {
                            url: shipment.shippingLabelAttachment.viewUrl,
                            fileName: shipment.shippingLabelAttachment.fileName || "Shipping label",
                            mimeType: shipment.shippingLabelAttachment.mimeType,
                            fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                            category: "CARRIER_LABEL",
                          }
                        : null
                    }
                    onFileSelect={handleCarrierLabelUpload}
                    onPreview={() => {
                      if (shipment.shippingLabelAttachment?.viewUrl) {
                        setPreviewFile({
                          url: shipment.shippingLabelAttachment.viewUrl,
                          fileName: shipment.shippingLabelAttachment.fileName || "Shipping label",
                          mimeType: shipment.shippingLabelAttachment.mimeType,
                          fileSizeBytes: shipment.shippingLabelAttachment.fileSizeBytes,
                          category: "CARRIER_LABEL",
                        });
                      }
                    }}
                    onRemove={handleRemoveLabel}
                  />
                  {isAwaitingLabel && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        onClick={handleCompleteLabelRequest}
                        disabled={
                          labelUploading ||
                          labelSubmitting ||
                          !shipment.shippingLabelAttachment?.id ||
                          !(labelTracking.trim() || shipment.trackingNumber?.trim())
                        }
                        isPending={labelSubmitting}
                        loadingText="Sending label to warehouse…"
                      >
                        <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Send label to warehouse
                      </Button>
                    </div>
                  )}
                </div>
              ) : shipment.shippingLabelAttachment?.viewUrl ? (
                <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 p-3">
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium">{shipment.shippingLabelAttachment.fileName || "Shipping label"}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setPreviewFile({
                        url: shipment.shippingLabelAttachment!.viewUrl!,
                        fileName: shipment.shippingLabelAttachment!.fileName || "Shipping label",
                        mimeType: shipment.shippingLabelAttachment!.mimeType,
                        fileSizeBytes: shipment.shippingLabelAttachment!.fileSizeBytes,
                        category: "CARRIER_LABEL",
                      })
                    }
                    className="gap-1.5"
                  >
                    <FileText className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    Preview shipping label
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {isAwaitingLabel ? "Waiting for Label Creator to upload the shipping label." : "No label attached."}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Dispatch */}
        {shipment.status !== "CANCELLED" && !awaitingSupplierLabel && isPacked && (
          <Card>
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Send className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Shipping details
                </div>
                {isDeliveredShipment ? (
                  <Badge variant="success">Delivered</Badge>
                ) : shipment.status === "DISPATCHED" ? (
                  <Badge variant="secondary">Shipped</Badge>
                ) : (
                  <Badge variant="default">Ready to ship</Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {isDispatched ? (
                <div className="space-y-3 rounded-md border border-success/20 bg-success/5 p-4 text-success">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    {isDeliveredShipment ? "Shipment delivered" : "Shipment sent"}
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">Delivery company:</span> {shipment.carrier} •{" "}
                      <span className="font-medium font-mono">Tracking:</span> {shipment.trackingNumber || "None"}
                      {getCarrierTrackingUrl(shipment.carrier, shipment.trackingNumber) && (
                        <a
                          href={getCarrierTrackingUrl(shipment.carrier, shipment.trackingNumber)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs underline font-medium text-success"
                        >
                          Track online <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Items in this shipment are marked as shipped and inventory balances updated.
                    </div>
                  </div>
                </div>
              ) : canDispatch ? (
                <form onSubmit={handleDispatchSubmit} className="space-y-4">
                  {dispatchError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{dispatchError}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-sm font-medium">Delivery company *</label>
                      <SearchableSelect
                        aria-label="Delivery company"
                        value={carrier}
                        onChange={(val) => setCarrier(val)}
                        disabled={!shipmentCanBeDispatched || dispatchLoading}
                        placeholder="Select delivery company"
                        searchPlaceholder="Search carriers..."
                        options={[
                          { value: "USPS", label: "USPS" },
                          { value: "UPS", label: "UPS" },
                          { value: "FEDEX", label: "FedEx" },
                          { value: "DHL", label: "DHL" },
                          { value: "OTHER", label: "Other" },
                        ]}
                      />
                    </div>

                    <div>
                      <label htmlFor="dispatch-tracking-number" className="mb-1 block text-sm font-medium">Tracking number *</label>
                      <Input
                        id="dispatch-tracking-number"
                        value={trackingNumber}
                        onChange={(e) => setTrackingNumber(e.target.value)}
                        disabled={!shipmentCanBeDispatched || dispatchLoading}
                        required
                        className="font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={!shipmentCanBeDispatched || dispatchLoading || !trackingNumber.trim()}
                      isPending={dispatchLoading}
                      loadingText="Saving tracking details…"
                    >
                      <Truck className="h-4 w-4 mr-1" aria-hidden="true" />
                      Mark as shipped
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">You can view these details, but you can&apos;t mark the shipment as shipped.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Cancellation Notice if Cancelled */}
        {shipment.status === "CANCELLED" && (
          <Card className="border-destructive/30 bg-destructive/5">
            <CardContent className="p-6 space-y-2">
                <div className="flex items-center gap-2 font-medium text-destructive">
                <Ban className="h-5 w-5" aria-hidden="true" />
                  This shipment has been cancelled
              </div>
              {shipment.cancellationReason && (
                <div className="text-xs pt-1">
                  <span className="font-medium">Reason:</span> {shipment.cancellationReason}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Modal: Cancel Shipment */}
        {canCancel && (
          <Dialog
            open={showCancelModal}
            onOpenChange={(open) => {
              if (!cancelLoading) setShowCancelModal(open);
            }}
          >
            <DialogContent className="sm:max-w-md border-destructive/30">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-destructive">
                  <Ban className="h-5 w-5" aria-hidden="true" />
                  Cancel shipment
                </DialogTitle>
                <DialogDescription>
                  Cancelling this shipment makes its set-aside items available again.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCancelSubmit}>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="cancellation-reason" className="mb-1 block text-sm font-medium">Cancellation reason *</label>
                    <Input
                      id="cancellation-reason"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      required
                    />
                  </div>
                </div>
                {cancelError && <p role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{cancelError}</p>}
                <DialogFooter className="mt-4 gap-2 border-t bg-muted/10 p-4 sm:space-x-0">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCancelModal(false)}
                    disabled={cancelLoading}
                  >
                    Keep shipment
                  </Button>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={cancelLoading || !cancelReason.trim()}
                    isPending={cancelLoading}
                    loadingText="Making items available…"
                  >
                    Cancel shipment
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>

      <Dialog
        open={Boolean(itemPhotoTarget)}
        onOpenChange={(open) => {
          if (!open && !itemPhotoUploading) {
            setItemPhotoTarget(null);
            setItemPhotoError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {itemPhotoTarget?.hasExistingCatalogImage ? "Update item photo" : "Add item photo"}
            </DialogTitle>
            <DialogDescription>
              {itemPhotoTarget
                ? itemPhotoTarget.title
                  ? `${itemPhotoTarget.sku} · ${itemPhotoTarget.title}`
                  : itemPhotoTarget.sku
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <FileUploadDropzone
              title="Item photo *"
              hint="JPG, PNG, or WebP · max 25 MB"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              maxSizeBytes={25 * 1024 * 1024}
              uploading={itemPhotoUploading}
              uploadingText="Uploading photo…"
              error={itemPhotoError}
              disabled={itemPhotoUploading}
              onFileSelect={handleItemPhotoUpload}
              aria-label="Choose item photo"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={itemPhotoUploading}
              onClick={() => {
                setItemPhotoTarget(null);
                setItemPhotoError(null);
              }}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DocumentPreviewModal
        file={previewGallery ? previewGallery.files[previewGallery.index] ?? null : previewFile}
        isOpen={Boolean(previewGallery?.files[previewGallery.index] ?? previewFile)}
        onClose={() => {
          setPreviewFile(null);
          setPreviewGallery(null);
        }}
        positionLabel={
          previewGallery && previewGallery.files.length > 1
            ? `${previewGallery.index + 1} / ${previewGallery.files.length}`
            : undefined
        }
        onPrevious={
          previewGallery && previewGallery.files.length > 1
            ? () =>
                setPreviewGallery((current) =>
                  current
                    ? {
                        ...current,
                        index: (current.index - 1 + current.files.length) % current.files.length,
                      }
                    : null
                )
            : undefined
        }
        onNext={
          previewGallery && previewGallery.files.length > 1
            ? () =>
                setPreviewGallery((current) =>
                  current
                    ? {
                        ...current,
                        index: (current.index + 1) % current.files.length,
                      }
                    : null
                )
            : undefined
        }
      />
    </AppShell>
  );
}
