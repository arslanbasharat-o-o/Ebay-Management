"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { ArrowLeft, Camera, ShieldCheck, AlertCircle } from "lucide-react";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { PageSkeleton } from "@/components/ui/skeleton";

export default function InspectionDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canExecuteInspection = role ? hasPermission(role, PERMISSIONS.INSPECTION_EXECUTE) : false;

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
          throw new Error(error?.error || "We couldn't load this return. Refresh the page and try again.");
        }
        if (!res.ok) {
          const error = await res.json().catch(() => null);
          throw new Error(error?.error || "We couldn't load this return. Refresh the page and try again.");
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
        if (!rmaData?.id) throw new Error("We couldn't find the inspection details for this return.");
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
          message: e instanceof Error ? e.message : "We couldn't load this return. Refresh the page and try again.",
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
      setErrorMessage("Complete each check and choose what should happen to the item before submitting.");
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
        router.push("/disposition");
      } else {
        const err = await res.json();
        setErrorMessage(err.error || "We couldn't save the inspection. Please try again.");
      }
    } catch (e: any) {
      console.error("Submit error:", e);
      setErrorMessage(e.message || "Something went wrong while saving the inspection. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <PageSkeleton label="Loading item check" variant="detail" />
      </AppShell>
    );
  }

  if (loadError || !rma) {
    return (
      <AppShell>
        <Card className="mx-auto max-w-xl border-destructive/25">
          <CardContent className="flex flex-col items-center gap-4 p-6 text-center">
            <AlertCircle aria-hidden="true" className="h-8 w-8 text-destructive" />
            <div>
              <h1 className="type-state-title">Item check unavailable</h1>
              <p role="alert" className="mt-1 text-sm text-muted-foreground">
                {loadError || "Couldn't load this item check."}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" onClick={() => setLoadRetry((attempt) => attempt + 1)}>
                Try again
              </Button>
              <Button variant="ghost" onClick={() => router.push("/inspection")}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to item checks
              </Button>
            </div>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <Button className="mt-0.5 shrink-0 sm:mt-0" variant="ghost" size="icon" aria-label="Back to item checks" onClick={() => router.push("/inspection")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <h1 className="type-page-title">
              Check return <span className="break-all font-mono">{rma.rmaNumber}</span>
            </h1>
            <p className="mt-1 break-all text-sm text-muted-foreground">
              {rma.ebayAccount?.accountName || "eBay account"} · {rma.carrier || "Delivery company not added"} · {rma.trackingNumber || "No tracking number"}
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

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
              <ShieldCheck className="h-4 w-4 text-primary" />
              Confirm item details · {activeLine?.itemId || activeLine?.sku}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                { label: "Item code", value: skuVerified, setValue: setSkuVerified },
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
              <select
                value={appearanceGrade}
                onChange={(e) => setAppearanceGrade(e.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="GRADE_A">Like new</option>
                <option value="GRADE_B">Light wear</option>
                <option value="GRADE_C">Visible wear or damage</option>
                <option value="DEFECTIVE">Damaged</option>
                <option value="UNTESTED">Not checked</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">Does it work?</label>
              <select
                value={functionalStatus}
                onChange={(e) => {
                  setFunctionalStatus(e.target.value);
                  setFunctionalTestPassed(e.target.value === "PASS");
                }}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="PASS">Works</option>
                <option value="PARTIAL_FAIL">Works, with a problem</option>
                <option value="FAIL">Does not work</option>
                <option value="UNTESTED">Not checked</option>
              </select>
            </div>
          </CardContent>
        </Card>

        {/* 4. Photos */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Camera className="h-4 w-4" />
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
                className="w-full rounded-md border border-input bg-background p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <Button
              onClick={handleSubmit}
              loading={submitting}
              className="w-full"
            >
              {submitting ? "Saving item check…" : "Save item check"}
            </Button>
          </CardContent>
        </Card>
        </fieldset>
      </div>
    </AppShell>
  );
}
