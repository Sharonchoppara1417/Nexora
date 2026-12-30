import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

const QUICK_PROMPTS = [
  "Summarize my active projects",
  "What tasks are pending?",
  "Summarize my saved resources",
];

function formatRelativeActivity(isoDate) {
  if (!isoDate) return "";
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "Just now";
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m ago`;
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function QAssistPanel({
  conversations,
  activeConversationId,
  messages,
  chatInput,
  onChatInputChange,
  onSendMessage,
  onNewChat,
  onClearConversations,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onNavigateToReference,
  hasWorkspaceData = true,
  isLoading,
  isLoadingConversation,
  isLoadingWorkspace,
  isSaving,
  workspaceError,
  chatError,
  failedPrompt,
  onRetry,
  onDismissError,
}) {
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, isLoading, activeConversationId]);

  const activeConversation = conversations.find(
    (conversation) => conversation.id === activeConversationId,
  );

  function startRename(conversation) {
    setEditingId(conversation.id);
    setEditTitle(conversation.title);
  }

  async function submitRename(event, conversationId) {
    event.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    const ok = await onRenameConversation(conversationId, trimmed);
    if (ok) {
      setEditingId(null);
      setEditTitle("");
    }
  }

  const inputDisabled =
    isLoading || isLoadingConversation || isLoadingWorkspace || Boolean(workspaceError);

  return (
    <section className="assistant-section" aria-labelledby="qassist-heading">
      <div className="assistant-heading">
        <div className="assistant-title-group">
          <h3 id="qassist-heading">QAssist</h3>
          {activeConversation && (
            <span className="assistant-active-title" title={activeConversation.title}>
              {activeConversation.title}
            </span>
          )}
        </div>

        <div className="assistant-actions">
          <button
            type="button"
            className="qassist-action-button"
            onClick={() => {
              onNewChat();
              setIsHistoryOpen(false);
              inputRef.current?.focus();
            }}
            disabled={isLoading || isLoadingWorkspace}
            title="Start a new conversation"
          >
            + New
          </button>

          <button
            type="button"
            className={`qassist-action-button ${isHistoryOpen ? "active" : ""}`}
            aria-expanded={isHistoryOpen}
            aria-controls="qassist-history-panel"
            onClick={() => setIsHistoryOpen((prev) => !prev)}
            disabled={isLoadingWorkspace}
          >
            History ({conversations.length})
          </button>

          {(messages.length > 0 || conversations.length > 0) && (
            <button
              type="button"
              className="qassist-action-button"
              onClick={onClearConversations}
              disabled={isLoading || isLoadingWorkspace || isSaving}
              title="Clear all conversations"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {isHistoryOpen && (
        <div
          id="qassist-history-panel"
          className="qassist-history"
          role="region"
          aria-label="Conversation history"
        >
          {conversations.length === 0 ? (
            <p className="qassist-history-empty">
              No saved conversations yet. Ask QAssist a question to start one.
            </p>
          ) : (
            <ul className="qassist-history-list">
              {conversations.map((conversation) => {
                const isActive = conversation.id === activeConversationId;
                const isEditing = editingId === conversation.id;

                return (
                  <li
                    key={conversation.id}
                    className={`qassist-history-item ${isActive ? "active" : ""}`}
                  >
                    {isEditing ? (
                      <form
                        className="qassist-rename-form"
                        onSubmit={(event) => submitRename(event, conversation.id)}
                      >
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          aria-label="Rename conversation"
                          maxLength={120}
                          autoFocus
                          required
                        />
                        <button type="submit" disabled={isSaving || !editTitle.trim()}>
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditTitle("");
                          }}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="qassist-history-select"
                          onClick={() => {
                            onSelectConversation(conversation.id);
                            setIsHistoryOpen(false);
                          }}
                        >
                          <span className="qassist-history-title">{conversation.title}</span>
                          <span className="qassist-history-meta">
                            {conversation.messageCount} msgs
                            {conversation.updatedAt
                              ? ` · ${formatRelativeActivity(conversation.updatedAt)}`
                              : ""}
                          </span>
                        </button>
                        <div className="qassist-history-buttons">
                          <button
                            type="button"
                            aria-label={`Rename ${conversation.title}`}
                            onClick={() => startRename(conversation)}
                            disabled={isSaving}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            className="danger"
                            aria-label={`Delete ${conversation.title}`}
                            onClick={() => onDeleteConversation(conversation)}
                            disabled={isSaving}
                          >
                            Delete
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div
        className="chat-messages"
        role="log"
        aria-label="QAssist conversation"
        aria-relevant="additions text"
        aria-busy={isLoading || isLoadingConversation}
      >
        {isLoadingConversation ? (
          <div className="qassist-empty-state" role="status">
            <p>Loading conversation...</p>
          </div>
        ) : messages.length === 0 && !isLoading ? (
          <div className="qassist-empty-state">
            <h4>Ask QAssist anything</h4>
            <p>
              {hasWorkspaceData
                ? "Get clear explanations or ask about your saved projects, tasks, notes, areas, and resources."
                : "Your workspace has no saved items yet. Add notes, projects, tasks, areas, or resources to ask workspace-grounded questions."}
            </p>
            <div className="qassist-suggestions">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="qassist-suggestion-chip"
                  disabled={inputDisabled}
                  onClick={() => onSendMessage(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message, index) => (
            <div className={`message ${message.type}`} key={message.id ?? `msg-${index}`}>
              {message.type === "assistant" && (
                <span className="assistant-icon" aria-hidden="true">⌕</span>
              )}
              <div className="message-content">
                {message.type === "assistant" ? (
                  <>
                    <ReactMarkdown
                      components={{
                        a: ({ node: _node, ...props }) => (
                          <a {...props} target="_blank" rel="noopener noreferrer" />
                        ),
                      }}
                    >
                      {message.text}
                    </ReactMarkdown>
                    {Array.isArray(message.references) && message.references.length > 0 && (
                      <div className="qassist-references" aria-label="Referenced workspace items">
                        {message.references.map((ref) => (
                          <button
                            key={`${ref.type}-${ref.id}`}
                            type="button"
                            className="qassist-reference-chip"
                            onClick={() => onNavigateToReference?.(ref)}
                            title={`Open ${ref.page}: ${ref.title}`}
                          >
                            <span className="qassist-reference-type">{ref.type}</span>
                            <span>{ref.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p>{message.text}</p>
                )}
              </div>
            </div>
          ))
        )}

        {isLoading && (
          <div className="message assistant" role="status">
            <span className="assistant-icon" aria-hidden="true">⌕</span>
            <div className="message-content qassist-thinking">
              <p>QAssist is thinking...</p>
            </div>
          </div>
        )}

        {chatError && (
          <div className="qassist-error-banner" role="alert">
            <p>{chatError}</p>
            <div className="qassist-error-actions">
              {failedPrompt && (
                <button
                  type="button"
                  onClick={onRetry}
                  disabled={isLoading || isLoadingWorkspace}
                >
                  Retry
                </button>
              )}
              <button type="button" className="secondary" onClick={onDismissError}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      <form
        className="chat-input"
        onSubmit={(event) => {
          event.preventDefault();
          onSendMessage();
        }}
      >
        <label className="sr-only" htmlFor="qassist-input">Ask QAssist a question</label>
        <input
          id="qassist-input"
          ref={inputRef}
          type="text"
          value={chatInput}
          onChange={(event) => onChatInputChange(event.target.value)}
          placeholder="Ask about your workspace or any topic..."
          disabled={inputDisabled}
          required
        />

        <button
          type="submit"
          aria-label="Send message"
          disabled={inputDisabled || !chatInput.trim()}
        >
          {isLoading ? "..." : "↑"}
        </button>
      </form>

      <p className="ai-disclaimer">
        Powered by Google Gemini · Workspace-aware · AI responses may be inaccurate
      </p>
    </section>
  );
}

export default QAssistPanel;
