"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ModelChoice } from "@/lib/gateway-types";

interface ChatControlsProps {
  connected: boolean;
  models: ModelChoice[];
  selectedModel: string;
  onSelectModel: (model: string) => void;
  showThinking: boolean;
  onToggleThinking: () => void;
  showTools: boolean;
  onToggleTools: () => void;
}

function DropdownButton({
  label,
  active,
  open,
  onClick,
}: {
  label: string;
  active?: boolean;
  open?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`pixel-button ${active ? "pixel-button--primary" : ""}`}
      style={{
        fontSize: 7,
        padding: "3px 8px",
        whiteSpace: "nowrap",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        minWidth: 132,
        maxWidth: 184,
      }}
      onClick={onClick}
    >
      <span
        style={{
          overflow: "hidden",
          textOverflow: "ellipsis",
          display: "block",
          flex: 1,
          minWidth: 0,
        }}
      >
        {label}
      </span>
      <ChevronDown
        size={10}
        style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : undefined }}
      />
    </button>
  );
}

export default function ChatControls({
  connected,
  models,
  selectedModel,
  onSelectModel,
  showThinking,
  onToggleThinking,
  showTools,
  onToggleTools,
}: ChatControlsProps) {
  const [modelOpen, setModelOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setModelOpen(false);
      }
    };

    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  const modelLabel = selectedModel || "Default model";
  const modelOptions = useMemo(
    () => [...models].sort((a, b) => a.id.localeCompare(b.id)),
    [models],
  );

  return (
    <div ref={rootRef} className="chat-controls">
      <div className="chat-controls__group">
        <div className="chat-controls__dropdown-wrap chat-controls__dropdown-wrap--model">
          <DropdownButton
            label={modelLabel}
            open={modelOpen}
            active={Boolean(selectedModel)}
            onClick={() => {
              setModelOpen((prev) => !prev);
            }}
          />
          {modelOpen && (
            <div className="session-dropdown chat-controls__dropdown chat-controls__dropdown--model">
              <button
                type="button"
                className={`session-dropdown__item ${selectedModel === "" ? "session-dropdown__item--active" : ""}`}
                onClick={() => {
                  onSelectModel("");
                  setModelOpen(false);
                }}
              >
                <div style={{ fontWeight: selectedModel === "" ? "bold" : "normal" }}>
                  Default model
                </div>
                <div className="session-dropdown__time">Use agent/session default</div>
              </button>
              {modelOptions.map((model) => {
                const value = model.provider ? `${model.provider}/${model.id}` : model.id;
                const isActive = value === selectedModel;
                return (
                  <button
                    key={value}
                    type="button"
                    className={`session-dropdown__item ${isActive ? "session-dropdown__item--active" : ""}`}
                    onClick={() => {
                      onSelectModel(value);
                      setModelOpen(false);
                    }}
                  >
                    <div style={{ fontWeight: isActive ? "bold" : "normal" }}>{value}</div>
                    <div className="session-dropdown__time">
                      {model.contextWindow
                        ? `${model.contextWindow.toLocaleString()} ctx`
                        : model.provider}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="chat-controls__group">
        <button
          type="button"
          className={`pixel-button ${showThinking ? "pixel-button--primary" : ""}`}
          style={{ fontSize: 7, padding: "3px 8px", whiteSpace: "nowrap" }}
          onClick={onToggleThinking}
          disabled={!connected}
        >
          Thinking
        </button>
        <button
          type="button"
          className={`pixel-button ${showTools ? "pixel-button--primary" : ""}`}
          style={{ fontSize: 7, padding: "3px 8px", whiteSpace: "nowrap" }}
          onClick={onToggleTools}
          disabled={!connected}
        >
          Tools
        </button>
      </div>
    </div>
  );
}
