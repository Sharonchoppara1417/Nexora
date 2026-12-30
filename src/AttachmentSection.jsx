import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";

const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const CLIENT_MAX_BYTES = 5 * 1024 * 1024;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAttachmentDate(isoString) {
  try {
    return new Date(isoString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return isoString;
  }
}

function formatTypeLabel(contentType) {
  if (contentType === "application/pdf") return "PDF";
  if (String(contentType).startsWith("image/")) {
    return contentType.slice(6).toUpperCase();
  }
  return "FILE";
}

function AttachmentPreviewModal({ attachment, onClose }) {
  const closeBtnRef = useRef(null);

  useEffect(() => {
    closeBtnRef.current?.focus();
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const inlineUrl = `${API_BASE_URL}/attachments/${attachment.id}/content?disposition=inline`;
  const downloadUrl = `${API_BASE_URL}/attachments/${attachment.id}/content?disposition=attachment`;
  const isImage = attachment.contentType.startsWith("image/");

  return (
    <div className="confirm-dialog-overlay" onClick={onClose} role="presentation">
      <section
        className="confirm-dialog attachment-preview-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attachment-preview-title"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="calendar-modal-header">
          <h2 id="attachment-preview-title">{attachment.fileName}</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="calendar-modal-close"
            onClick={onClose}
            aria-label="Close preview"
          >
            ×
          </button>
        </div>

        <div className="attachment-preview-frame">
          {isImage ? (
            <img
              src={inlineUrl}
              alt={attachment.fileName}
              className="attachment-preview-image"
            />
          ) : (
            <iframe
              src={inlineUrl}
              title={attachment.fileName}
              className="attachment-preview-pdf"
            />
          )}
        </div>

        <div className="confirm-dialog-actions">
          <a
            href={downloadUrl}
            download={attachment.fileName}
            className="attachment-download-link"
          >
            Download
          </a>
          <button type="button" className="cancel-button" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    </div>
  );
}

export default function AttachmentSection({
  entityType,
  entityId,
  attachments,
  disabled,
  onUploaded,
  onDeleted,
  onShowToast,
  onSessionExpired,
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [error, setError] = useState("");
  const [previewItem, setPreviewItem] = useState(null);
  const fileInputRef = useRef(null);

  const items = attachments.filter(
    (item) => item.entityType === entityType && item.entityId === entityId,
  );

  function handleFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError("");
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setError("Only PDF, PNG, JPEG, WEBP, and GIF files are supported.");
      return;
    }
    if (file.size === 0) {
      setError("File cannot be empty.");
      return;
    }
    if (file.size > CLIENT_MAX_BYTES) {
      setError("File exceeds the 5 MB upload limit.");
      return;
    }

    const formData = new FormData();
    formData.append("entityType", entityType);
    formData.append("entityId", String(entityId));
    formData.append("file", file);

    setUploadProgress(0);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}/attachments`, true);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (progressEvent) => {
      if (progressEvent.lengthComputable) {
        setUploadProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploadProgress(null);
      if (xhr.status === 401) {
        onSessionExpired?.();
        return;
      }
      let payload = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload) {
        onUploaded?.(payload);
        setIsExpanded(true);
        onShowToast?.(`Uploaded "${payload.fileName}".`, "success");
      } else {
        const message = payload?.error || `Upload failed (${xhr.status}).`;
        setError(message);
        onShowToast?.(message, "error");
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      const message = "Network error while uploading attachment.";
      setError(message);
      onShowToast?.(message, "error");
    };

    xhr.send(formData);
  }

  async function handleRemove(attachment) {
    try {
      await apiRequest(`/attachments/${attachment.id}`, { method: "DELETE" });
      onDeleted?.(attachment.id);
      onShowToast?.(`Removed "${attachment.fileName}".`, "success");
    } catch (err) {
      if (err?.status === 401) {
        onSessionExpired?.();
        return;
      }
      const message = err?.message || "Unable to remove attachment.";
      setError(message);
      onShowToast?.(message, "error");
    }
  }

  return (
    <div className="attachment-section">
      <div className="attachment-toolbar">
        <button
          type="button"
          className="secondary-action attachment-toggle-btn"
          onClick={() => setIsExpanded((open) => !open)}
        >
          Attachments ({items.length})
        </button>
        <button
          type="button"
          className="secondary-action attachment-upload-btn"
          disabled={disabled || uploadProgress !== null}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploadProgress !== null ? `Uploading ${uploadProgress}%` : "+ Attach"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          accept=".pdf,image/png,image/jpeg,image/webp,image/gif"
          aria-label={`Attach file to ${entityType}`}
          onChange={handleFileChange}
        />
      </div>

      {uploadProgress !== null && (
        <div
          className="attachment-progress-track"
          role="progressbar"
          aria-valuenow={uploadProgress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="attachment-progress-fill"
            style={{ width: `${uploadProgress}%` }}
          />
        </div>
      )}

      {error && (
        <small className="form-error" role="alert">
          {error}
        </small>
      )}

      {isExpanded && items.length > 0 && (
        <div className="attachment-list" role="list" aria-label="Attachments">
          {items.map((item) => {
            const downloadUrl = `${API_BASE_URL}/attachments/${item.id}/content?disposition=attachment`;
            return (
              <div key={item.id} className="attachment-row" role="listitem">
                <div className="attachment-row-meta">
                  <span className="attachment-type-badge">
                    {formatTypeLabel(item.contentType)}
                  </span>
                  <strong className="attachment-file-name">{item.fileName}</strong>
                  <small>
                    {formatBytes(item.sizeBytes)} · {formatAttachmentDate(item.createdAt)}
                  </small>
                </div>
                <div className="attachment-row-actions">
                  <button
                    type="button"
                    className="secondary-action task-inline-btn"
                    onClick={() => setPreviewItem(item)}
                  >
                    Preview
                  </button>
                  <a
                    href={downloadUrl}
                    download={item.fileName}
                    className="attachment-download-btn"
                  >
                    Download
                  </a>
                  <button
                    type="button"
                    className="secondary-action task-inline-btn"
                    disabled={disabled}
                    onClick={() => void handleRemove(item)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewItem && (
        <AttachmentPreviewModal
          attachment={previewItem}
          onClose={() => setPreviewItem(null)}
        />
      )}
    </div>
  );
}
