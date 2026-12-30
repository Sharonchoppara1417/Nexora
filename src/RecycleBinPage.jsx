import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";

function formatDeletedDate(isoString, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export default function RecycleBinPage({
  timeZone,
  isSaving,
  onRestoreComplete,
  onOpenConfirm,
  onShowToast,
  onSessionExpired,
}) {
  const [items, setItems] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);
  const [pendingKey, setPendingKey] = useState("");

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    const controller = new AbortController();

    async function loadRecycleBin() {
      setIsLoading(true);
      setError("");
      try {
        const data = await apiRequest("/recycle-bin", {
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current) return;
        setItems(Array.isArray(data) ? data : []);
      } catch (err) {
        if (err?.name === "AbortError" || seq !== requestSeqRef.current) return;
        if (err?.status === 401) {
          onSessionExpired?.();
          return;
        }
        setError(err?.message || "Unable to load Recycle Bin.");
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    }

    void loadRecycleBin();
    return () => controller.abort();
  }, [retryNonce, onSessionExpired]);

  async function handleRestore(item) {
    const key = `${item.type}-${item.id}`;
    if (pendingKey) return;
    setPendingKey(key);
    try {
      await apiRequest("/recycle-bin/restore", {
        method: "POST",
        body: { type: item.type, id: item.id },
      });
      await onRestoreComplete?.();
      setRetryNonce((n) => n + 1);
      onShowToast?.(`Restored "${item.title}" to ${item.module}.`, "success");
    } catch (err) {
      if (err?.status === 401) {
        onSessionExpired?.();
        return;
      }
      onShowToast?.(err?.message || "Unable to restore item.", "error");
    } finally {
      setPendingKey("");
    }
  }

  function handlePermanentDelete(item) {
    onOpenConfirm(
      "Delete permanently",
      `Permanently delete "${item.title}"? This action cannot be undone.`,
      async () => {
        const key = `${item.type}-${item.id}`;
        setPendingKey(key);
        try {
          await apiRequest(`/recycle-bin/${item.type}/${item.id}`, {
            method: "DELETE",
          });
          setItems((prev) =>
            prev.filter((entry) => !(entry.type === item.type && entry.id === item.id)),
          );
          onShowToast?.("Item permanently deleted.", "success");
        } catch (err) {
          if (err?.status === 401) {
            onSessionExpired?.();
            return;
          }
          onShowToast?.(err?.message || "Unable to permanently delete item.", "error");
        } finally {
          setPendingKey("");
        }
      },
    );
  }

  function handleEmptyRecycleBin() {
    onOpenConfirm(
      "Empty Recycle Bin",
      `Permanently delete all ${items.length} items in the Recycle Bin? This cannot be undone.`,
      async () => {
        setPendingKey("empty-all");
        try {
          await apiRequest("/recycle-bin", { method: "DELETE" });
          setItems([]);
          onShowToast?.("Recycle Bin emptied.", "success");
        } catch (err) {
          if (err?.status === 401) {
            onSessionExpired?.();
            return;
          }
          onShowToast?.(err?.message || "Unable to empty Recycle Bin.", "error");
        } finally {
          setPendingKey("");
        }
      },
    );
  }

  return (
    <section className="panel page-panel recycle-bin-page">
      <div className="page-section-heading calendar-header-row">
        <div>
          <h2>Recycle Bin</h2>
          <p>Restore deleted items to their original module or permanently remove them.</p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            className="danger-button recycle-empty-btn"
            disabled={isSaving || Boolean(pendingKey)}
            onClick={handleEmptyRecycleBin}
          >
            Empty Recycle Bin
          </button>
        )}
      </div>

      {error ? (
        <div className="calendar-state-card" role="alert">
          <h3>Unable to load Recycle Bin</h3>
          <p>{error}</p>
          <button type="button" onClick={() => setRetryNonce((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : isLoading ? (
        <div className="calendar-state-card" role="status">
          <p>Loading deleted items…</p>
        </div>
      ) : items.length === 0 ? (
        <div className="calendar-empty-state">
          <h3>Recycle Bin is empty</h3>
          <p>Items you delete from Notes, Projects, Tasks, Areas, or Resources will appear here.</p>
        </div>
      ) : (
        <div className="workspace-list recycle-bin-list" role="list" aria-label="Deleted items">
          {items.map((item) => {
            const key = `${item.type}-${item.id}`;
            const isBusy = pendingKey === key || pendingKey === "empty-all" || isSaving;

            return (
              <div key={key} className="workspace-item recycle-bin-row" role="listitem">
                <div className="recycle-bin-copy">
                  <div className="recycle-bin-title-row">
                    <h3>{item.title}</h3>
                    <span className="status-label">{item.module}</span>
                  </div>
                  <small>
                    {item.category} · Deleted {formatDeletedDate(item.deletedAt, timeZone)}
                  </small>
                </div>

                <div className="action-buttons">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRestore(item)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    disabled={isBusy}
                    onClick={() => handlePermanentDelete(item)}
                  >
                    Delete Permanently
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
