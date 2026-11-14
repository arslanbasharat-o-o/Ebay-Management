"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { validateLuhnChecksum } from "@/lib/scanner/barcode";
import { CATEGORY_CHECKLIST_DEFINITIONS } from "@/lib/inspection/checklists";
import { CheckCircle2, XCircle, ArrowLeft, Camera, ShieldCheck, AlertCircle } from "lucide-react";

// Build the form from the same question metadata used by server-side validation.

export default function InspectionDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();

  const [rma, setRma] = React.useState<any>(null);
  const [selectedLineId, setSelectedLineId] = React.useState<string>("");
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  // Inspection Form States
  const [skuVerified, setSkuVerified] = React.useState(true);
  const [modelVerified, setModelVerified] = React.useState(true);
  const [serialImeiVerified, setSerialImeiVerified] = React.useState(true);
  const [imeiInput, setImeiInput] = React.useState("");
  const [appearanceGrade, setAppearanceGrade] = React.useState("GRADE_A");
  const [functionalStatus, setFunctionalStatus] = React.useState("PASS");
  const [functionalTestPassed, setFunctionalTestPassed] = React.useState(true);
  const [checklistData, setChecklistData] = React.useState<Record<string, any>>({});
  const [recommendation, setRecommendation] = React.useState("RESTOCK");
  const [inspectorNotes, setInspectorNotes] = React.useState("");
  const [photos, setPhotos] = React.useState<CapturedPhoto[]>([]);

  React.useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        // Try inspection API first, then RMA API
        let res = await fetch(`/api/inspection/${id}`);
        if (!res.ok) {
          res = await fetch(`/api/rma/${id}`);
        }
        if (res.ok) {
          const json = await res.json();
          const rmaData = json.data?.rma || json.data;
          setRma(rmaData);
          if (rmaData?.lineItems?.length > 0) {
            const first = rmaData.lineItems[0];
            setSelectedLineId(first.id);
            setChecklistData({});
          }
        }
      } catch (e) {
        console.error("Failed to load RMA for inspection:", e);
      } finally {
        setLoading(false);
      }
    }
    if (id) load();
  }, [id]);

  const activeLine = rma?.lineItems?.find((l: any) => l.id === selectedLineId);
  const category = activeLine?.category || "LCD_ASSEMBLY";
  const categoryDefinition = CATEGORY_CHECKLIST_DEFINITIONS[category as keyof typeof CATEGORY_CHECKLIST_DEFINITIONS];
  const isLuhnValid = imeiInput.length === 15 ? validateLuhnChecksum(imeiInput) : null;

  const handleSubmit = async () => {
    if (!activeLine) return;
    try {
      setSubmitting(true);
      setErrorMessage(null);

      const res = await fetch("/api/inspection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rma.id,
          rmaLineItemId: activeLine.id,
          category: activeLine.category,
          skuVerified,
          modelVerified,
          serialImeiVerified,
          imei: imeiInput || undefined,
          appearanceGrade,
          functionalStatus,
          functionalTestPassed,
          checklistDetails: checklistData,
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
        setErrorMessage(err.error || "Inspection submission failed");
      }
    } catch (e: any) {
      console.error("Submit error:", e);
      setErrorMessage(e.message || "An unexpected error occurred during submission.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !rma) {
    return (
      <AppShell>
        <div className="p-8 text-center text-muted-foreground">Loading inspection details...</div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex flex-col gap-6 max-w-4xl mx-auto">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.push("/inspection")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Inspection Triage — {rma.rmaNumber}</h1>
            <p className="text-xs text-muted-foreground">
              Account: {rma.ebayAccount?.accountName || "eBay Seller"} | Carrier: {rma.carrier || "Standard"} ({rma.trackingNumber || "No tracking"})
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="p-4 rounded border border-rose-500/50 bg-rose-500/10 text-rose-600 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Line Selector */}
        {rma.lineItems?.length > 1 && (
          <div className="flex gap-2 flex-wrap">
            {rma.lineItems.map((line: any, idx: number) => (
              <Button
                key={line.id}
                size="sm"
                variant={selectedLineId === line.id ? "default" : "outline"}
                onClick={() => {
                  setSelectedLineId(line.id);
                  setChecklistData({});
                }}
              >
                Line #{idx + 1}: {line.sku} ({line.category})
              </Button>
            ))}
          </div>
        )}

        {/* 1. General Verification */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              1. General Multi-Criteria Verification ({activeLine?.sku})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="flex items-center gap-2 border p-3 rounded cursor-pointer">
                <input
                  type="checkbox"
                  checked={skuVerified}
                  onChange={(e) => setSkuVerified(e.target.checked)}
                />
                <span className="text-xs font-medium">SKU Verified Match</span>
              </label>

              <label className="flex items-center gap-2 border p-3 rounded cursor-pointer">
                <input
                  type="checkbox"
                  checked={modelVerified}
                  onChange={(e) => setModelVerified(e.target.checked)}
                />
                <span className="text-xs font-medium">Device Model Matches</span>
              </label>

              <label className="flex items-center gap-2 border p-3 rounded cursor-pointer">
                <input
                  type="checkbox"
                  checked={serialImeiVerified}
                  onChange={(e) => setSerialImeiVerified(e.target.checked)}
                />
                <span className="text-xs font-medium">Serial / IMEI Verified</span>
              </label>
            </div>

            {/* Serial / IMEI Check */}
            <div>
              <label className="text-xs font-medium block mb-1">
                Hardware IMEI / Serial Barcode (15-Digit Mod-10 Luhn Validation)
              </label>
              <div className="flex items-center gap-2">
                <Input
                  placeholder="Scan or enter 15-digit IMEI..."
                  value={imeiInput}
                  onChange={(e) => setImeiInput(e.target.value.trim())}
                  className="font-mono text-xs max-w-sm"
                />
                {isLuhnValid === true && (
                  <span className="text-xs text-emerald-600 flex items-center gap-1 font-semibold">
                    <CheckCircle2 className="h-4 w-4" /> Luhn Mod-10 Valid
                  </span>
                )}
                {isLuhnValid === false && (
                  <span className="text-xs text-rose-600 flex items-center gap-1 font-semibold">
                    <XCircle className="h-4 w-4" /> Invalid Luhn Check Digit
                  </span>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 2. Category-Specific Checklist */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">
              2. Category Checklist — {category}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {categoryDefinition?.questions.map((question) => {
              const key = question.id;
              const val = checklistData[key];
              return (
                <div key={key} className="flex items-center justify-between border-b pb-2 text-xs">
                  <span title={question.description}>{question.label}{question.required ? " *" : ""}</span>
                  {question.type === "BOOLEAN" ? (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={val === true ? "default" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => setChecklistData((prev) => ({ ...prev, [key]: true }))}
                      >
                        Pass
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={val === false ? "destructive" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => setChecklistData((prev) => ({ ...prev, [key]: false }))}
                      >
                        Fail
                      </Button>
                    </div>
                  ) : question.type === "SELECT" ? (
                    <select
                      value={typeof val === "string" ? val : ""}
                      onChange={(e) => setChecklistData((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="max-w-xs text-xs border rounded p-1.5 bg-background"
                    >
                      <option value="">Select…</option>
                      {question.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  ) : question.type === "NUMBER" ? (
                    <Input
                      type="number"
                      value={checklistData[key] ?? ""}
                      min={question.min}
                      max={question.max}
                      step={question.unit === "V" || question.unit === "A" || question.unit === "Ohms" ? "any" : 1}
                      onChange={(e) =>
                        setChecklistData((prev) => ({
                          ...prev,
                          [key]: e.target.value === "" ? undefined : Number(e.target.value),
                        }))
                      }
                      className="w-24 h-7 text-xs font-mono"
                    />
                  ) : <Input value={String(val ?? "")} onChange={(e) => setChecklistData((prev) => ({ ...prev, [key]: e.target.value }))} />}
                </div>
              );
            })}
          </CardContent>
        </Card>

        {/* 3. Grading & Triage */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">
              3. Cosmetic & Functional Grading
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-medium block mb-1">Cosmetic Condition Grade</label>
              <select
                value={appearanceGrade}
                onChange={(e) => setAppearanceGrade(e.target.value)}
                className="w-full text-xs border rounded p-2 bg-background"
              >
                <option value="GRADE_A">Grade A (Pristine / Like-New)</option>
                <option value="GRADE_B">Grade B (Light wear / micro-scratches)</option>
                <option value="GRADE_C">Grade C (Heavy cosmetic scratches/dents)</option>
                <option value="DEFECTIVE">Defective / Cracked Component</option>
                <option value="UNTESTED">Untested Condition</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium block mb-1">Functional Status</label>
              <select
                value={functionalStatus}
                onChange={(e) => {
                  setFunctionalStatus(e.target.value);
                  setFunctionalTestPassed(e.target.value === "PASS");
                }}
                className="w-full text-xs border rounded p-2 bg-background"
              >
                <option value="PASS">Pass (Fully Functional)</option>
                <option value="PARTIAL_FAIL">Partial Fail (Minor secondary failure)</option>
                <option value="FAIL">Fail (Non-functional defect)</option>
                <option value="UNTESTED">Untested</option>
              </select>
            </div>
          </CardContent>
        </Card>

        {/* 4. Photos */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Camera className="h-4 w-4" />
              4. Inspection Defect & Proof Photos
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
            <CardTitle className="text-sm font-semibold">
              5. Inspector Recommendation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              {["RESTOCK", "RELIST", "RETURN_TO_VENDOR", "REPAIR", "SCRAP", "HOLD"].map((ch) => (
                <Button
                  key={ch}
                  type="button"
                  variant={recommendation === ch ? "default" : "outline"}
                  size="sm"
                  className="text-xs"
                  onClick={() => setRecommendation(ch)}
                >
                  {ch}
                </Button>
              ))}
            </div>

            <div>
              <label className="text-xs font-medium block mb-1">Inspector Notes</label>
              <textarea
                value={inspectorNotes}
                onChange={(e) => setInspectorNotes(e.target.value)}
                rows={3}
                placeholder="Diagnostic notes, observed defects, or disposition guidance..."
                className="w-full text-xs border rounded p-2 bg-background"
              />
            </div>

            <Button
              onClick={handleSubmit}
              disabled={submitting}
              className="w-full"
            >
              {submitting ? "Submitting Inspection..." : "Submit Inspection & Advance to Disposition"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
