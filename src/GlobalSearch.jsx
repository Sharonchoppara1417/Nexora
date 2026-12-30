import { useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "./api";

const SEARCH_DEBOUNCE_MS = 250;
const MAX_QUERY_LENGTH = 120;

const SEARCH_GROUPS = [
  { key: "notes", label: "Notes", page: "Notes", singular: "Note" },
  { key: "projects", label: "Projects", page: "Projects", singular: "Project" },
  { key: "tasks", label: "Tasks", page: "Tasks", singular: "Task" },
  { key: "areas", label: "Areas", page: "Areas", singular: "Area" },
  { key: "resources", label: "Resources", page: "Resources", singular: "Resource" },
];

const EMPTY_RESULTS = {
  notes: [],
  projects: [],
  tasks: [],
  areas: [],
  resources: [],
};

function formatResourceHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url || "";
  }
}

function getItemDisplay(groupKey, item) {
  switch (groupKey) {
    case "notes":
      return {
        title: item.title,
        subtitle: item.snippet || `${item.category} · ${item.date}`,
        badge: item.category,
      };
    case "projects":
      return {
        title: item.name,
        subtitle: `${item.category} · ${item.priority} Priority`,
        badge: item.status,
      };
    case "tasks":
      return {
        title: item.title,
        subtitle: item.project ? `Project: ${item.project}` : "Task",
        badge: item.completed ? "Completed" : "Open",
      };
    case "areas":
      return {
        title: item.name,
        subtitle: item.description || item.category,
        badge: item.category,
      };
    case "resources":
      return {
        title: item.title,
        subtitle: formatResourceHost(item.url),
        badge: item.category,
      };
    default:
      return { title: "", subtitle: "", badge: "" };
  }
}

export default function GlobalSearch({
  onClose,
  onSelectResult,
  onSessionExpired,
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(EMPTY_RESULTS);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);

  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const previousFocusRef = useRef(null);
  const requestSeqRef = useRef(0);
  const itemRefs = useRef([]);

  const trimmedQuery = query.trim();

  const groupedSections = useMemo(() => {
    let runningIndex = 0;
    return SEARCH_GROUPS.map((group) => {
      const items = Array.isArray(results[group.key]) ? results[group.key] : [];
      const indexedItems = items.map((item) => {
        const flatIndex = runningIndex;
        runningIndex += 1;
        return {
          ...item,
          flatIndex,
          groupKey: group.key,
          page: group.page,
          singular: group.singular,
        };
      });
      return {
        ...group,
        items: indexedItems,
      };
    }).filter((group) => group.items.length > 0);
  }, [results]);

  const flatItems = useMemo(
    () => groupedSections.flatMap((section) => section.items),
    [groupedSections],
  );

  // Focus input on mount and restore previous focus on unmount.
  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 0);

    return () => {
      clearTimeout(focusTimer);
      requestSeqRef.current += 1;
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  // Debounced search request with cancellation and stale-response protection.
  useEffect(() => {
    if (!trimmedQuery || trimmedQuery.length > MAX_QUERY_LENGTH) {
      return undefined;
    }

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      setIsLoading(true);
      setError("");
      try {
        const data = await apiRequest(
          `/search?q=${encodeURIComponent(trimmedQuery)}`,
          { signal: controller.signal },
        );

        if (requestSeq !== requestSeqRef.current) return;

        setResults(data?.results || EMPTY_RESULTS);
        setActiveIndex(0);
        setError("");
      } catch (err) {
        if (err?.name === "AbortError" || requestSeq !== requestSeqRef.current) {
          return;
        }
        if (err?.status === 401) {
          onSessionExpired?.();
          onClose();
          return;
        }
        setResults(EMPTY_RESULTS);
        setError(err?.message || "Unable to complete search.");
      } finally {
        if (requestSeq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, retryNonce, onClose, onSessionExpired]);

  // Keep active keyboard selection visible inside the scrollable results list.
  useEffect(() => {
    if (flatItems.length === 0) return;
    const activeNode = itemRefs.current[activeIndex];
    activeNode?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, flatItems.length]);

  // Dialog-level keyboard handling (Escape + Tab focus trap).
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = dialogRef.current.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const firstEl = focusable[0];
      const lastEl = focusable[focusable.length - 1];

      if (!firstEl) {
        event.preventDefault();
        dialogRef.current.focus();
      } else if (
        event.shiftKey &&
        (document.activeElement === firstEl || !dialogRef.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        lastEl.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === lastEl || !dialogRef.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        firstEl.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  function handleQueryChange(nextValue) {
    setQuery(nextValue);
    const nextTrimmed = nextValue.trim();
    if (!nextTrimmed) {
      requestSeqRef.current += 1;
      setResults(EMPTY_RESULTS);
      setError("");
      setIsLoading(false);
      setActiveIndex(0);
    } else if (nextTrimmed.length > MAX_QUERY_LENGTH) {
      requestSeqRef.current += 1;
      setResults(EMPTY_RESULTS);
      setIsLoading(false);
      setError(`Search query must be at most ${MAX_QUERY_LENGTH} characters.`);
    } else {
      setError("");
      setIsLoading(true);
    }
  }

  function handleClear() {
    requestSeqRef.current += 1;
    setQuery("");
    setResults(EMPTY_RESULTS);
    setError("");
    setIsLoading(false);
    setActiveIndex(0);
    inputRef.current?.focus();
  }

  function handleInputKeyDown(event) {
    if (flatItems.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = flatItems[activeIndex] || flatItems[0];
      if (target) {
        onSelectResult(target);
      }
    }
  }

  const activeItem = flatItems[activeIndex];
  const activeDescendantId = activeItem
    ? `global-search-item-${activeItem.groupKey}-${activeItem.id}`
    : undefined;

  return (
    <div
      className="global-search-overlay"
      onClick={onClose}
      role="presentation"
    >
      <section
        ref={dialogRef}
        className="global-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
        tabIndex="-1"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="global-search-input-row">
          <svg
            className="global-search-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>

          <label htmlFor="global-search-input" className="sr-only">
            Search Nexora workspace
          </label>
          <input
            id="global-search-input"
            ref={inputRef}
            type="search"
            className="global-search-input"
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search notes, projects, tasks, areas, resources..."
            autoComplete="off"
            aria-autocomplete="list"
            aria-controls="global-search-results"
            aria-activedescendant={activeDescendantId}
          />

          {query && (
            <button
              type="button"
              className="global-search-clear"
              onClick={handleClear}
              aria-label="Clear search"
            >
              Clear
            </button>
          )}

          <button
            type="button"
            className="global-search-close"
            onClick={onClose}
            aria-label="Close search"
          >
            Esc
          </button>
        </div>

        <div
          id="global-search-results"
          className="global-search-body"
          role="listbox"
          aria-label="Search results"
        >
          {!trimmedQuery ? (
            <div className="global-search-state">
              <p className="global-search-state-title">Search your workspace</p>
              <p className="global-search-state-subtitle">
                Find notes, projects, tasks, areas, and resources by title or description.
              </p>
            </div>
          ) : isLoading ? (
            <div className="global-search-state" role="status">
              <p className="global-search-state-title">Searching workspace…</p>
            </div>
          ) : error ? (
            <div className="global-search-state global-search-error" role="alert">
              <p className="global-search-state-title">Search failed</p>
              <p className="global-search-state-subtitle">{error}</p>
              {trimmedQuery.length <= MAX_QUERY_LENGTH && (
                <button
                  type="button"
                  className="global-search-retry"
                  onClick={() => setRetryNonce((n) => n + 1)}
                >
                  Retry
                </button>
              )}
            </div>
          ) : flatItems.length === 0 ? (
            <div className="global-search-state" role="status">
              <p className="global-search-state-title">
                No results for “{trimmedQuery}”
              </p>
              <p className="global-search-state-subtitle">
                Try a different keyword or clear the search to start over.
              </p>
              <button
                type="button"
                className="global-search-retry"
                onClick={handleClear}
              >
                Clear search
              </button>
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.key} className="global-search-group">
                <div className="global-search-group-header">
                  <span>{section.label}</span>
                  <span className="global-search-group-count">
                    {section.items.length}
                  </span>
                </div>

                <div className="global-search-group-list">
                  {section.items.map((item) => {
                    const display = getItemDisplay(section.key, item);
                    const isActive = item.flatIndex === activeIndex;

                    return (
                      <button
                        key={`${section.key}-${item.id}`}
                        id={`global-search-item-${section.key}-${item.id}`}
                        ref={(el) => {
                          itemRefs.current[item.flatIndex] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={`global-search-result ${isActive ? "active" : ""}`}
                        onMouseEnter={() => setActiveIndex(item.flatIndex)}
                        onClick={() => onSelectResult(item)}
                      >
                        <div className="global-search-result-main">
                          <span className="global-search-result-title">
                            {display.title}
                          </span>
                          {display.subtitle && (
                            <span className="global-search-result-subtitle">
                              {display.subtitle}
                            </span>
                          )}
                        </div>
                        {display.badge && (
                          <span className="global-search-result-badge">
                            {display.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="global-search-footer" aria-hidden="true">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>Esc Close</span>
        </div>
      </section>
    </div>
  );
}
