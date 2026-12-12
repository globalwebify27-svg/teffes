"use client";

import React, { useState, useEffect, useRef } from "react";
import api from "@/lib/api";
import { toast } from "@/lib/toast";

export interface RiderApkRelease {
  version: string;
  versionCode?: number;
  releaseNotes?: string;
  fileName: string;
  originalFileName?: string;
  fileSizeBytes: number;
  downloadUrl: string;
  downloadPath?: string;
  provider?: string;
  updatedAt?: string | null;
  updatedBy?: {
    id?: string;
    name?: string;
    email?: string;
  } | null;
}

interface RiderApkCardProps {
  /** Super Admin sees Upload / Replace controls; Store Admin sees read-only Download & Share. */
  canManage?: boolean;
}

const MAX_APK_BYTES = 120 * 1024 * 1024; // 120 MB

const formatFileSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export default function RiderApkCard({ canManage = false }: RiderApkCardProps) {
  const [release, setRelease] = useState<RiderApkRelease | null>(null);
  const [loading, setLoading] = useState(true);
  const [showUploadForm, setShowUploadForm] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [versionInput, setVersionInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [copied, setCopied] = useState(false);

  const canSubmitUpload = Boolean(selectedFile) && Boolean(versionInput.trim().replace(/^v/i, ""));

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endpoint = canManage ? "/super-admin/rider-app" : "/store-admin/rider-app";

  const fetchRelease = async () => {
    setLoading(true);
    try {
      const res = await api.get<{ success: boolean; release: RiderApkRelease | null }>(endpoint);
      if (res.data?.success) {
        setRelease(res.data.release || null);
      }
    } catch (err) {
      console.warn("Failed to fetch Rider APK info:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRelease();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  const getShareableDownloadUrl = (): string => {
    if (!release) return "";
    const path = release.downloadPath || "/api/rider-app/download";
    if (typeof window !== "undefined") {
      const isLocalHost =
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1";
      // In production on a real HTTPS domain, use the permanent domain link.
      if (!isLocalHost && window.location.protocol === "https:") {
        return `${window.location.origin}${path}`;
      }
      // When testing on localhost/HTTP, use the public Firebase Storage HTTPS URL so WhatsApp turns it into a clickable download link.
      if (release.downloadUrl && release.downloadUrl.startsWith("https://")) {
        return release.downloadUrl;
      }
      return `${window.location.origin}${path}`;
    }
    return release.downloadUrl || path;
  };

  const handleOpenUploadForm = () => {
    setSelectedFile(null);
    setVersionInput("");
    setNotesInput("");
    setUploadProgress(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setShowUploadForm((prev) => !prev);
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".apk")) {
      toast.error("Please select a valid Android .apk file.");
      e.target.value = "";
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_APK_BYTES) {
      toast.error("APK file is larger than 120 MB.");
      e.target.value = "";
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;

    if (!selectedFile) {
      toast.error("Please choose an .apk file first.");
      return;
    }
    const cleanVersion = versionInput.trim().replace(/^v/i, "");
    if (!cleanVersion) {
      toast.error("Please enter the APK version (e.g. 1.0.0).");
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    try {
      // Upload in 600 KB chunks so proxy/Nginx body size limits (e.g. 1 MB -> HTTP 413) are never hit
      const CHUNK_SIZE = 600 * 1024;
      const totalChunks = Math.max(1, Math.ceil(selectedFile.size / CHUNK_SIZE));

      const initRes = await api.post<{ success: boolean; uploadId: string }>(
        "/super-admin/rider-app/chunk-init",
        {
          fileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          totalChunks,
          version: cleanVersion,
          releaseNotes: notesInput.trim(),
        }
      );

      const uploadId = initRes.data?.uploadId;
      if (!initRes.data?.success || !uploadId) {
        throw new Error("Could not start APK upload session.");
      }

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE;
        const end = Math.min(selectedFile.size, start + CHUNK_SIZE);
        const blob = selectedFile.slice(start, end);

        const chunkForm = new FormData();
        chunkForm.append("uploadId", uploadId);
        chunkForm.append("chunkIndex", String(i));
        chunkForm.append("chunk", blob, `${selectedFile.name}.part${i}`);

        let uploadedChunk = false;
        for (let attempt = 0; attempt < 2 && !uploadedChunk; attempt++) {
          try {
            await api.post("/super-admin/rider-app/chunk", chunkForm, {
              headers: { "Content-Type": "multipart/form-data" },
              timeout: 60000,
            });
            uploadedChunk = true;
          } catch (chunkErr) {
            if (attempt === 1) throw chunkErr;
          }
        }

        setUploadProgress(Math.min(97, Math.round(((i + 1) / totalChunks) * 97)));
      }

      setUploadProgress(98);
      const completeRes = await api.post<{
        success: boolean;
        message?: string;
        release: RiderApkRelease;
      }>(
        "/super-admin/rider-app/chunk-complete",
        { uploadId },
        { timeout: 300000 }
      );

      if (completeRes.data?.success && completeRes.data.release) {
        setUploadProgress(100);
        setRelease(completeRes.data.release);
        setShowUploadForm(false);
        setSelectedFile(null);
        toast.success(
          completeRes.data.message || `Rider APK v${completeRes.data.release.version} published!`
        );
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to upload Rider APK.";
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const handleCopyLink = async () => {
    const url = getShareableDownloadUrl();
    if (!url) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const el = document.createElement("textarea");
        el.value = url;
        el.style.position = "fixed";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      toast.success("Rider APK link copied! You can paste and send it on WhatsApp.");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Could not copy link. Please copy manually from Download.");
    }
  };

  const handleShareWhatsApp = () => {
    if (!release) return;
    const url = getShareableDownloadUrl();
    const lines = [
      `*TeFFe's Rider App (v${release.version})*`,
      release.releaseNotes ? `Update: ${release.releaseNotes}` : null,
      `Download & Install APK:`,
      url,
    ].filter(Boolean);
    window.open(`https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`, "_blank", "noopener,noreferrer");
  };

  const downloadHref = getShareableDownloadUrl() || release?.downloadUrl || "#";

  return (
    <div
      style={{
        background: "#fff",
        border: "1px solid #ede8e0",
        borderRadius: "16px",
        padding: "18px 22px",
        marginBottom: "20px",
        boxShadow: "0 2px 8px rgba(0,0,0,0.03)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: "12px", flex: 1, minWidth: "260px" }}>
          <div
            style={{
              width: "42px",
              height: "42px",
              borderRadius: "12px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#941717",
              flexShrink: 0,
            }}
          >
            <span className="material-symbols-outlined text-[22px]">android</span>
          </div>

          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <h3 style={{ fontSize: "1.02rem", fontWeight: 800, color: "#171410", margin: 0 }}>
                Teffes Rider Android App (.apk)
              </h3>
              {release ? (
                <span
                  style={{
                    fontSize: "0.72rem",
                    background: "#ecfdf5",
                    color: "#059669",
                    fontWeight: 800,
                    padding: "2px 9px",
                    borderRadius: "99px",
                    border: "1px solid #a7f3d0",
                  }}
                >
                  v{release.version}
                </span>
              ) : !loading ? (
                <span
                  style={{
                    fontSize: "0.72rem",
                    background: "#fffbeb",
                    color: "#b45309",
                    fontWeight: 800,
                    padding: "2px 9px",
                    borderRadius: "99px",
                    border: "1px solid #fde68a",
                  }}
                >
                  Not Uploaded Yet
                </span>
              ) : null}
            </div>

            {loading ? (
              <p style={{ fontSize: "0.8rem", color: "#73695b", margin: "4px 0 0 0" }}>
                Checking latest Rider APK release…
              </p>
            ) : release ? (
              <div style={{ marginTop: "5px", display: "flex", flexDirection: "column", gap: "3px" }}>
                <div style={{ fontSize: "0.78rem", color: "#423b32", display: "flex", flexWrap: "wrap", gap: "10px" }}>
                  <span>
                    <strong>File:</strong> {release.fileName} ({formatFileSize(release.fileSizeBytes)})
                  </span>
                  <span>
                    <strong>Updated:</strong> {formatDateTime(release.updatedAt)}
                  </span>
                </div>
                {release.releaseNotes && (
                  <div style={{ fontSize: "0.78rem", color: "#73695b" }}>
                    <strong>Notes:</strong> {release.releaseNotes}
                  </div>
                )}
              </div>
            ) : (
              <p style={{ fontSize: "0.8rem", color: "#73695b", margin: "4px 0 0 0" }}>
                {canManage
                  ? "Upload the signed Rider .apk file here so Store Admins and delivery partners can download the latest build anytime."
                  : "No Rider APK has been uploaded yet. Please ask Super Admin to upload the latest APK."}
              </p>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          {release && (
            <>
              <a
                href={downloadHref}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: "#059669",
                  color: "#fff",
                  border: "none",
                  borderRadius: "9px",
                  padding: "8px 14px",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  textDecoration: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  boxShadow: "0 2px 6px rgba(5,150,105,0.22)",
                }}
              >
                <span className="material-symbols-outlined text-[17px]">download</span>
                <span>Download APK</span>
              </a>

              <button
                type="button"
                onClick={handleCopyLink}
                style={{
                  background: "#fff",
                  color: "#334155",
                  border: "1px solid #cbd5e1",
                  borderRadius: "9px",
                  padding: "8px 12px",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <span className="material-symbols-outlined text-[16px]">{copied ? "check" : "content_copy"}</span>
                <span>{copied ? "Copied!" : "Copy Link"}</span>
              </button>

              <button
                type="button"
                onClick={handleShareWhatsApp}
                style={{
                  background: "#ecfdf5",
                  color: "#047857",
                  border: "1px solid #a7f3d0",
                  borderRadius: "9px",
                  padding: "8px 12px",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <span className="material-symbols-outlined text-[16px]">share</span>
                <span>WhatsApp</span>
              </button>
            </>
          )}

          {canManage && (
            <button
              type="button"
              onClick={handleOpenUploadForm}
              style={{
                background: showUploadForm ? "#faf8f5" : "#941717",
                color: showUploadForm ? "#423b32" : "#fff",
                border: showUploadForm ? "1px solid #d6cfc4" : "none",
                borderRadius: "9px",
                padding: "8px 14px",
                fontSize: "0.82rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                boxShadow: showUploadForm ? "none" : "0 2px 6px rgba(148,23,23,0.22)",
              }}
            >
              <span className="material-symbols-outlined text-[17px]">
                {showUploadForm ? "close" : release ? "published_with_changes" : "upload_file"}
              </span>
              <span>{showUploadForm ? "Cancel" : release ? "Replace APK" : "Upload APK"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Super Admin Upload / Replace Form */}
      {canManage && showUploadForm && (
        <form
          onSubmit={handleUploadSubmit}
          style={{
            marginTop: "16px",
            paddingTop: "16px",
            borderTop: "1px dashed #e2dbd0",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "12px",
            alignItems: "end",
          }}
        >
          <div>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#423b32", marginBottom: "5px" }}>
              Select Rider APK File (.apk) *
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".apk"
              onChange={handleFilePicked}
              disabled={uploading}
              style={{
                width: "100%",
                padding: "7px 10px",
                borderRadius: "8px",
                border: "1px solid #d6cfc4",
                background: "#faf8f5",
                fontSize: "0.8rem",
              }}
            />
            {selectedFile && (
              <div style={{ fontSize: "0.72rem", color: "#059669", marginTop: "4px", fontWeight: 600 }}>
                Selected: {selectedFile.name} ({formatFileSize(selectedFile.size)})
              </div>
            )}
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#423b32", marginBottom: "5px" }}>
              App Version *
            </label>
            <input
              type="text"
              placeholder="e.g. 1.2.0"
              value={versionInput}
              onChange={(e) => setVersionInput(e.target.value)}
              disabled={uploading}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #d6cfc4",
                fontSize: "0.82rem",
                outline: "none",
              }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, color: "#423b32", marginBottom: "5px" }}>
              What&apos;s New (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Improved GPS tracking & alerts"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              disabled={uploading}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "8px",
                border: "1px solid #d6cfc4",
                fontSize: "0.82rem",
                outline: "none",
              }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <button
              type="submit"
              disabled={uploading || !canSubmitUpload}
              style={{
                background: uploading || !canSubmitUpload ? "#cbd5e1" : "#941717",
                color: uploading || !canSubmitUpload ? "#64748b" : "#fff",
                border: "none",
                borderRadius: "9px",
                padding: "9px 16px",
                fontSize: "0.84rem",
                fontWeight: 700,
                cursor: uploading || !canSubmitUpload ? "not-allowed" : "pointer",
                opacity: uploading || !canSubmitUpload ? 0.85 : 1,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "6px",
              }}
            >
              <span className="material-symbols-outlined text-[17px]">
                {uploading ? "hourglass_top" : "cloud_upload"}
              </span>
              <span>
                {uploading
                  ? `Uploading ${uploadProgress}%…`
                  : release
                  ? "Publish New APK"
                  : "Upload & Publish"}
              </span>
            </button>
            {uploading && (
              <div
                style={{
                  width: "100%",
                  height: "5px",
                  borderRadius: "99px",
                  background: "#ede8e0",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${uploadProgress}%`,
                    height: "100%",
                    background: "#059669",
                    transition: "width 0.2s ease",
                  }}
                />
              </div>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
