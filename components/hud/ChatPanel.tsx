"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { SendHorizontal, ChevronDown } from "lucide-react";
import { useStudio } from "@/lib/store";
import { gameEvents } from "@/lib/events";
import type { ChatMessage, SessionRecord, TaskItem, SeatState } from "@/types/game";
import { findTask, MAIN_SESSION_KEY, generateSessionKey } from "@/lib/reducer";
import type { ModelChoice } from "@/lib/gateway-types";
import { createLogger } from "@/lib/logger";
import HudFlyout from "./HudFlyout";
import MessageBubble from "./MessageBubble";
import SessionSwitcher from "./SessionSwitcher";
import ChatControls from "./ChatControls";

const log = createLogger("ChatPanel");

function createAgentSessionKey(agentId?: string) {
  if (!agentId) return generateSessionKey();
  return `agent:${agentId}:${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function ChatPanel({
  messages,
  tasks,
  isConnected,
  sessions,
  activeSessionKey,
  seats,
}: {
  messages: ChatMessage[];
  tasks: TaskItem[];
  isConnected: boolean;
  sessions: SessionRecord[];
  activeSessionKey?: string;
  seats: SeatState[];
}) {
  const { assignTask, switchSession, listSessionsForAgent, loadSessionChat } = useStudio();
  const [input, setInput] = useState("");
  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [agentSessions, setAgentSessions] = useState<SessionRecord[]>(sessions);
  const [scopedActiveSessionKey, setScopedActiveSessionKey] = useState<string | undefined>(
    activeSessionKey,
  );
  const [selectedModel, setSelectedModel] = useState("");
  const [showThinking, setShowThinking] = useState(false);
  const [showTools, setShowTools] = useState(true);
  const [chatModels, setChatModels] = useState<ModelChoice[]>([]);
  const [agentSelectorOpen, setAgentSelectorOpen] = useState(false);
  const agentSelectorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const availableAvatars = useMemo(
    () =>
      seats.filter(
        (seat) => seat.assigned && seat.seatType === "agent" && Boolean(seat.agentConfig?.agentId),
      ),
    [seats],
  );

  const selectedSeat = useMemo(
    () => availableAvatars.find((seat) => seat.seatId === selectedSeatId) ?? null,
    [availableAvatars, selectedSeatId],
  );

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (agentSelectorRef.current && !agentSelectorRef.current.contains(event.target as Node)) {
        setAgentSelectorOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  useEffect(() => {
    if (!selectedSeatId) return;
    if (!availableAvatars.some((seat) => seat.seatId === selectedSeatId)) {
      setSelectedSeatId(null);
    }
  }, [availableAvatars, selectedSeatId]);

  useEffect(() => {
    let cancelled = false;

    async function refreshSessions() {
      const agentId = selectedSeat?.agentConfig?.agentId;
      const nextSessions = await listSessionsForAgent(agentId);
      if (cancelled) return;
      setAgentSessions(nextSessions.length > 0 ? nextSessions : sessions);

      const preferredKey =
        scopedActiveSessionKey &&
        nextSessions.some((session) => session.key === scopedActiveSessionKey)
          ? scopedActiveSessionKey
          : activeSessionKey && nextSessions.some((session) => session.key === activeSessionKey)
            ? activeSessionKey
            : (nextSessions[0]?.key ??
              (agentId ? `agent:${agentId}:main` : (activeSessionKey ?? MAIN_SESSION_KEY)));

      setScopedActiveSessionKey(preferredKey);
      if (preferredKey && preferredKey !== activeSessionKey) {
        await switchSession(preferredKey);
        await loadSessionChat(preferredKey);
      }
    }

    void refreshSessions();

    return () => {
      cancelled = true;
    };
  }, [
    selectedSeat,
    sessions,
    activeSessionKey,
    listSessionsForAgent,
    switchSession,
    loadSessionChat,
    scopedActiveSessionKey,
  ]);

  useEffect(() => {
    setScopedActiveSessionKey(activeSessionKey);
  }, [activeSessionKey]);

  useEffect(() => {
    if (!selectedSeat?.agentConfig?.model) {
      setSelectedModel("");
      return;
    }
    setSelectedModel((current) => current || selectedSeat.agentConfig?.model || "");
  }, [selectedSeat]);

  useEffect(() => {
    let cancelled = false;

    async function loadModels() {
      try {
        const response = await fetch("/api/internal/models", { cache: "no-store" });
        if (!response.ok) return;
        const payload = (await response.json()) as { models?: ModelChoice[] };
        if (cancelled) return;
        setChatModels(Array.isArray(payload.models) ? payload.models : []);
      } catch {
        // best effort only
      }
    }

    void loadModels();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredMessages = useMemo(() => {
    return messages.filter((message) => {
      if (message.sessionKey !== (scopedActiveSessionKey ?? MAIN_SESSION_KEY)) return false;
      if (!showThinking && message.role === "thinking") return false;
      if (!showTools && message.role === "tool") return false;
      return true;
    });
  }, [messages, scopedActiveSessionKey, showThinking, showTools]);

  const filteredTasks = useMemo(
    () => tasks.filter((task) => task.sessionKey === (scopedActiveSessionKey ?? MAIN_SESSION_KEY)),
    [tasks, scopedActiveSessionKey],
  );

  const actorByRunId = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of filteredTasks) {
      if (!task.actorName) continue;
      if (task.runId) map.set(task.runId, task.actorName);
      map.set(task.taskId, task.actorName);
    }
    return map;
  }, [filteredTasks]);

  const stopHandler = useCallback((runId: string, seatId: string) => {
    gameEvents.emit("stop-task", runId, seatId);
  }, []);

  const virtualizer = useVirtualizer({
    count: filteredMessages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 80,
    overscan: 5,
  });

  useEffect(() => {
    if (filteredMessages.length > 0) {
      virtualizer.scrollToIndex(filteredMessages.length - 1, { align: "end" });
    }
  }, [filteredMessages.length, virtualizer]);

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || !isConnected) return;
    const sessionKey =
      scopedActiveSessionKey ??
      (selectedSeat?.agentConfig?.agentId
        ? `agent:${selectedSeat.agentConfig.agentId}:main`
        : MAIN_SESSION_KEY);
    log.info("handleSend", {
      message: trimmed,
      activeSessionKey: sessionKey,
      selectedSeatId,
      selectedModel,
      messageLength: trimmed.length,
      showThinking,
    });
    assignTask(trimmed, {
      seatId: selectedSeat?.seatId,
      sessionKey,
      model: selectedModel || undefined,
      thinking: showThinking ? "high" : undefined,
    });
    setInput("");
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  const handleSessionSwitch = async (sessionKey: string) => {
    setScopedActiveSessionKey(sessionKey);
    await switchSession(sessionKey);
    await loadSessionChat(sessionKey);
  };

  const handleNewSession = async () => {
    const agentId = selectedSeat?.agentConfig?.agentId;
    const sessionKey = agentId ? createAgentSessionKey(agentId) : generateSessionKey();
    const sessionRecord: SessionRecord = {
      key: sessionKey,
      label: `Session ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      createdAt: new Date().toISOString(),
    };
    setAgentSessions((current) => [
      sessionRecord,
      ...current.filter((session) => session.key !== sessionKey),
    ]);
    setScopedActiveSessionKey(sessionKey);
    await switchSession(sessionKey);
    await loadSessionChat(sessionKey);
  };

  const agentLabel = selectedSeat?.agentConfig?.identity?.name || selectedSeat?.label || "Main";

  return (
    <HudFlyout
      title="Chat"
      subtitle={isConnected ? "Send messages and view execution" : "Connect to start"}
      headerAction={
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <div ref={agentSelectorRef} className="chat-controls__dropdown-wrap">
            <button
              type="button"
              className={`pixel-button ${selectedSeatId !== null ? "pixel-button--primary" : ""}`}
              style={{
                fontSize: 7,
                padding: "3px 8px",
                whiteSpace: "nowrap",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                maxWidth: 150,
              }}
              onClick={() => setAgentSelectorOpen((prev) => !prev)}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{agentLabel}</span>
              <ChevronDown
                size={10}
                style={{
                  flexShrink: 0,
                  transform: agentSelectorOpen ? "rotate(180deg)" : undefined,
                }}
              />
            </button>
            {agentSelectorOpen && (
              <div className="session-dropdown chat-controls__dropdown">
                <button
                  type="button"
                  className={`session-dropdown__item ${selectedSeatId === null ? "session-dropdown__item--active" : ""}`}
                  onClick={() => {
                    setSelectedSeatId(null);
                    setAgentSelectorOpen(false);
                  }}
                >
                  <div style={{ fontWeight: selectedSeatId === null ? "bold" : "normal" }}>
                    Main
                  </div>
                  <div className="session-dropdown__time">Default worker routing</div>
                </button>
                {availableAvatars.map((avatar) => {
                  const isActive = avatar.seatId === selectedSeatId;
                  const displayName = avatar.agentConfig?.identity?.name || avatar.label;
                  return (
                    <button
                      key={avatar.seatId}
                      type="button"
                      className={`session-dropdown__item ${isActive ? "session-dropdown__item--active" : ""}`}
                      onClick={() => {
                        setSelectedSeatId(avatar.seatId);
                        setAgentSelectorOpen(false);
                      }}
                    >
                      <div style={{ fontWeight: isActive ? "bold" : "normal" }}>{displayName}</div>
                      <div className="session-dropdown__time">{avatar.agentConfig?.agentId}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <SessionSwitcher
            sessions={agentSessions}
            activeKey={scopedActiveSessionKey}
            onSwitchSession={(sessionKey) => {
              void handleSessionSwitch(sessionKey);
            }}
            onNewSession={() => {
              void handleNewSession();
            }}
          />
        </div>
      }
      bodyClass="hud-flyout__body--chat"
    >
      <div className="hud-chat-layout">
        <div className="hud-chat-toolbar-wrap">
          <ChatControls
            connected={isConnected}
            models={chatModels}
            selectedModel={selectedModel}
            onSelectModel={setSelectedModel}
            showThinking={showThinking}
            onToggleThinking={() => setShowThinking((prev) => !prev)}
            showTools={showTools}
            onToggleTools={() => setShowTools((prev) => !prev)}
          />
        </div>

        <div ref={scrollRef} className="hud-chat">
          {filteredMessages.length === 0 ? (
            <div className="hud-empty">No conversation yet. Type a message to begin.</div>
          ) : (
            <div
              style={{ height: virtualizer.getTotalSize(), width: "100%", position: "relative" }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const message = filteredMessages[virtualRow.index];
                const task = findTask(filteredTasks, message.runId);
                const canStop = task?.status === "running" && (task.runId ?? task.taskId);
                return (
                  <div
                    key={virtualRow.key}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <div style={{ paddingBottom: 8 }}>
                      <MessageBubble
                        msg={message}
                        actorName={actorByRunId.get(message.runId)}
                        canStop={!!canStop}
                        onStop={
                          canStop
                            ? () => stopHandler(task.runId ?? task.taskId, task.seatId ?? "")
                            : undefined
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="hud-chat-input-row">
          <textarea
            ref={inputRef}
            className="pixel-input"
            style={{ flex: 1, minHeight: 40, height: 40, resize: "none", padding: "8px 10px" }}
            placeholder={isConnected ? `Message ${agentLabel}...` : "Connect first..."}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!isConnected}
          />
          <button
            type="button"
            className="pixel-icon-btn pixel-icon-btn--primary"
            style={{ width: 40, height: 40, minWidth: 40, minHeight: 40 }}
            onClick={handleSend}
            disabled={!isConnected || !input.trim()}
            title="Send"
          >
            <SendHorizontal size={16} />
          </button>
        </div>
      </div>
    </HudFlyout>
  );
}
