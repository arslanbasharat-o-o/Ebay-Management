"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Camera, ShieldCheck, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { InspectionDetailSkeleton } from "@/components/ui/skeleton";

export default function InspectionDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canExecuteInspection = useUserPermission(PERMISSIONS.INSPECTION_EXECUTE);

  const [rma, setRma] = React.useState<any>(null);
  const [selectedLineId, setSelectedLineId] = React.useState<string>("");
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const [submitting, setSubmitting] = React.useState(false);
  const loadError = getResourceLoadError(loadState);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const requestId = React.useRef(0);
  const [loadRetry, setLoadRetry] = React.useState(0);

  // Inspection Form States
  const [skuVerified, setSkuVerified] = React.useState<boolean | null>(null);
  const [itemIdVerified, setItemIdVerified] = React.useState<boolean | null>(null);
  const [serialVerified, setSerialVerified] = React.useState<boolean | null>(null);
  const [appearanceGrade, setAppearanceGrade] = React.useState("UNTESTED");
  const [functionalStatus, setFunctionalStatus] = React.useState("UNTESTED");
  const [functionalTestPassed, setFunctionalTestPassed] = React.useState(false);
  const [recommendation, setRecommendation] = React.useState("");
  const [inspectorNotes, setInspectorNotes] = React.useState("");
  const [photos, setPhotos] = React.useState<CapturedPhoto[]>([]);

  const resetLineAnswers = React.useCallback(() => {
    setSkuVerified(null);
    setItemIdVerified(null);
    setSerialVerified(null);
    setAppearanceGrade("UNTESTED");
    setFunctionalStatus("UNTESTED");
    setFunctionalTestPassed(false);
    setRecommendation("");
    setInspectorNotes("");
    setPhotos([]);
  }, []);

  React.useEffect(() => {
    const currentRequestId = ++requestId.current;
    async function load() {
      try {
        setLoadState({ status: "loading" });
        // Try inspection API first, then RMA API
        let res = await fetch(`/api/inspection/${id}`);
        if (res.status === 404) {
          res = await fetch(`/api/rma/${id}`);
        } else if (!res.ok) {
          const error = await res.json().catch(() => null);
          throw new Error(error?.error || "Couldn't load this return. Reload the page and try again.");
        }
        if (!res.ok) {
          const error = await res.json().catch(() => null);
          throw new Error(error?.error || "Couldn't load this return. Reload the page and try again.");
        }
        const json = await res.json();
        if (currentRequestId !== requestId.current) return;
        const details = json.data;
        // The inspection endpoint returns { rma, ebayAccount, lineItems, ... }.
        // Keep the related data alongside the RMA for the workstation form.
        const rmaData = details?.rma
          ? {
              ...details.rma,
              ebayAccount: details.ebayAccount,
              lineItems: details.lineItems ?? [],
            }
          : details;
        if (!rmaData?.id) throw new Error("Couldn't find the inspection details for this return.");
        setRma(rmaData);
        const inspectableLineItems = (rmaData.lineItems ?? []).filter(
          (line: any) => (line.receivedQuantity ?? 0) > 0
        );
        if (inspectableLineItems.length > 0) {
          setSelectedLineId(inspectableLineItems[0].id);
          resetLineAnswers();
        }
        setLoadState({ status: "ready" });
      } catch (e) {
        if (currentRequestId !== requestId.current) return;
        console.error("Failed to load RMA for inspection:", e);
        setLoadState({
          status: "unavailable",
          message: e instanceof Error ? e.message : "Couldn't load this return. Reload the page and try again.",
        });
      }
    }
    if (id) load();
    return () => {
      requestId.current += 1;
    };
  }, [id, loadRetry, resetLineAnswers]);

  const inspectableLineItems = (rma?.lineItems ?? []).filter(
    (line: any) => (line.receivedQuantity ?? 0) > 0
  );
  const activeLine = inspectableLineItems.find((l: any) => l.id === selectedLineId);

  const handleSubmit = async () => {
    if (!activeLine) return;
    if (
      skuVerified === null ||
      itemIdVerified === null ||
      serialVerified === null ||
      !recommendation
    ) {
      const msg = "Complete each check and choose a next step.";
      setErrorMessage(msg);
      toast.error(msg);
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage(null);

      const res = await fetch("/api/inspection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rma.id,
          rmaLineItemId: activeLine.id,
          skuVerified,
          itemIdVerified,
          serialVerified,
          appearanceGrade,
          functionalStatus,
          functionalTestPassed,
          inspectionDetails: {},
          recommendedDisposition: recommendation,
          inspectorNotes,
          photoAttachments: photos.map((p) => ({
            fileName: p.fileName,
            fileKey: p.fileKey,
            mimeType: p.mimeType,
            fileSizeBytes: p.fileSizeBytes,
          })),
        }),
      });

      if (res.ok) {
        toast.success("Item check saved.");
        router.push("/disposition");
      } else {
        const err = await res.json();
        const msg = err.error || "Couldn't save the inspection. Try again.";
        setErrorMessage(msg);
        toast.error(msg);
      }
    } catch (e: any) {
      console.error("Submit error:", e);
      const msg = e.message || "Couldn't save the item check. Try again.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <InspectionDetailSkeleton />
      </AppShell>
    );
  }

  if (loadError || !rma) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Item check unavailable"
          description={loadError || "Couldn't load this item check."}
          actions={
            <>
              <Button onClick={() => setLoadRetry((attempt) => attempt + 1)}>Try again</Button>
              <PageBackLink href="/inspection" label="Back to item checks" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <PageBackLink href="/inspection" label="Back to item checks" />
          <div className="min-w-0">
            <h1 className="type-page-title">
              Check return <span className="break-all font-mono">{rma.rmaNumber}</span>
            </h1>
            <p className="mt-1 break-all text-sm text-muted-foreground">
              {rma.ebayAccount?.accountName || "eBay account"} · {rma.carrier || "Delivery company not added"} · {rma.trackingNumber || "No tracking number"}
            </p>
          </div>
        </div>

        {!canExecuteInspection && (
          <p className="rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
            You can view this item check, but you can&apos;t enter or save results.
          </p>
        )}

        <fieldset disabled={!canExecuteInspection} className="contents">
        {/* Line Selector */}
        {inspectableLineItems.length > 1 && (
          <div className="flex gap-2 flex-wrap">
            {inspectableLineItems.map((line: any, idx: number) => (
              <Button
                key={line.id}
                size="sm"
                variant={selectedLineId === line.id ? "default" : "outline"}
                className="h-auto min-w-0 whitespace-normal text-left"
                onClick={() => {
                  setSelectedLineId(line.id);
                  resetLineAnswers();
                }}
              >
                Item {idx + 1} · {line.itemId || line.sku} · {line.title}
              </Button>
            ))}
          </div>
        )}

        {/* 1. General Verification */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              Confirm item details · {activeLine?.itemId || activeLine?.sku}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                { label: "Item ID", value: skuVerified, setValue: setSkuVerified },
                { label: "eBay item number", value: itemIdVerified, setValue: setItemIdVerified },
                { label: "Serial number", value: serialVerified, setValue: setSerialVerified },
              ].map((verification) => (
                <div key={verification.label} role="group" aria-label={`${verification.label} verification`} className="rounded-lg border border-border p-4">
                  <p className="mb-3 text-sm font-medium">Does the {verification.label} match?</p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={verification.value === true ? "default" : "outline"}
                      aria-pressed={verification.value === true}
                      onClick={() => verification.setValue(true)}
                    >
                      Match
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={verification.value === false ? "destructive" : "outline"}
                      aria-pressed={verification.value === false}
                      onClick={() => verification.setValue(false)}
                    >
                      Doesn&apos;t match
                    </Button>
                  </div>
                </div>
              ))}
            </div>

          </CardContent>
        </Card>

        {/* 2. Grading & Triage */}
        <Card>
          <CardHeader>
            <CardTitle>
              Condition and whether it works
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-sm font-medium">Condition</label>
              <SearchableSelect
                value={appearanceGrade}
                onChange={(val) => setAppearanceGrade(val)}
                placeholder="Select condition"
                searchPlaceholder="Search condition..."
                options={[
                  { value: "GRADE_A", label: "Like new" },
                  { value: "GRADE_B", label: "Light wear" },
                  { value: "GRADE_C", label: "Visible wear or damage" },
                  { value: "DEFECTIVE", label: "Damaged" },
                  { value: "UNTESTED", label: "Not checked" },
                ]}
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">Does it work?</label>
              <SearchableSelect
                value={functionalStatus}
                onChange={(val) => {
                  setFunctionalStatus(val);
                  setFunctionalTestPassed(val === "PASS");
                }}
                placeholder="Select functional status"
                searchPlaceholder="Search functional status..."
                options={[
                  { value: "PASS", label: "Works" },
                  { value: "PARTIAL_FAIL", label: "Works, with a problem" },
                  { value: "FAIL", label: "Does not work" },
                  { value: "UNTESTED", label: "Not checked" },
                ]}
              />
            </div>
          </CardContent>
        </Card>

        {/* 4. Photos */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Camera className="h-4 w-4" aria-hidden="true" />
              Item photos
            </CardTitle>
          </CardHeader>
          <CardContent>
            <PhotoCapture
              photos={photos}
              onChange={setPhotos}
              entityType="INSPECTION_SESSION"
            />
          </CardContent>
        </Card>

        {/* 5. Recommendation & Submission */}
        <Card>
          <CardHeader>
            <CardTitle>
              Suggested next step
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              {["RESTOCK", "RELIST", "RETURN_TO_VENDOR", "REPAIR", "SCRAP", "HOLD"].map((ch) => (
                <Button
                  key={ch}
                  type="button"
                  variant={recommendation === ch ? "default" : "outline"}
                  size="sm"
                  className="h-auto min-h-8 whitespace-normal text-center text-sm leading-tight"
                  onClick={() => setRecommendation(ch)}
                >
                  {ch === "RESTOCK" ? "Return to stock" : ch === "RELIST" ? "List on eBay" : ch === "RETURN_TO_VENDOR" ? "Send back to supplier" : ch === "REPAIR" ? "Repair" : ch === "SCRAP" ? "Dispose" : "Set aside"}
                </Button>
              ))}
            </div>

            <div>
              <label htmlFor="inspector-notes" className="mb-1 block text-sm font-medium">Notes about these items</label>
              <textarea
                id="inspector-notes"
                value={inspectorNotes}
                onChange={(e) => setInspectorNotes(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-input bg-background p-3 text-sm focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input"
              />
            </div>

            {errorMessage && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            <Button
              onClick={handleSubmit}
              isPending={submitting}
              loadingText="Saving item check…"
              className="w-full"
            >
              Save item check
            </Button>
          </CardContent>
        </Card>
        </fieldset>
      </div>
    </AppShell>
  );
}
