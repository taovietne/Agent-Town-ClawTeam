"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { SendHorizontal, ChevronDown } from "lucide-react";
import { useStudio } from "@/lib/store";
import { gameEvents } from "@/lib/events";
import type { ChatMessage, SessionRecord, TaskItem, SeatState, SessionMetrics } from "@/types/game";
import { findTask, MAIN_SESSION_KEY, generateSessionKey } from "@/lib/reducer";
import type { ModelChoice } from "@/lib/gateway-types";
import { createLogger } from "@/lib/logger";
import {
  getSlashCommandSummary,
  isKnownSlashCommand,
  renderSlashCommandHelp,
  suggestSlashCommands,
} from "@/lib/chat-slash-commands";
import HudFlyout from "./HudFlyout";
import MessageBubble from "./MessageBubble";
import SessionSwitcher from "./SessionSwitcher";
import ChatControls from "./ChatControls";

const log = createLogger("ChatPanel");

function createAgentSessionKey(agentId?: string) {
  if (!agentId) return generateSessionKey();
  return `agent:${agentId}:${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function mergeSessionRecords(...groups: SessionRecord[][]) {
  const byKey = new Map<string, SessionRecord>();

  for (const sessions of groups) {
    for (const session of sessions) {
      const existing = byKey.get(session.key);
      byKey.set(
        session.key,
        existing ? { ...session, label: existing.label ?? session.label } : session,
      );
    }
  }

  return [...byKey.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export default function ChatPanel({
  messages,
  tasks,
  isConnected,
  sessions,
  activeSessionKey,
  sessionMetrics,
  seats,
}: {
  messages: ChatMessage[];
  tasks: TaskItem[];
  isConnected: boolean;
  sessions: SessionRecord[];
  activeSessionKey?: string;
  sessionMetrics: SessionMetrics;
  seats: SeatState[];
}) {
  const {
    assignTask,
    createSession,
    newSession,
    switchSession,
    listSessionsForAgent,
    loadSessionChat,
    listModels,
    patchSessionModel,
  } = useStudio();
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
  const [slashIndex, setSlashIndex] = useState(0);
  const [localSystemMessages, setLocalSystemMessages] = useState<ChatMessage[]>([]);
  const agentSelectorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const availableAvatars = useMemo(
    () =>
      seats.filter(
        (seat) =>
          seat.assigned &&
          seat.seatType === "agent" &&
          Boolean(seat.agentConfig?.agentId) &&
          Boolean(seat.spritePath || seat.spriteKey),
      ),
    [seats],
  );

  const selectedSeat = useMemo(
    () =>
      availableAvatars.find((seat) => seat.seatId === selectedSeatId) ??
      availableAvatars[0] ??
      null,
    [availableAvatars, selectedSeatId],
  );
  const selectedAgentId = selectedSeat?.agentConfig?.agentId;

  useEffect(() => {
    if (selectedSeatId) return;
    if (availableAvatars.length === 0) return;
    setSelectedSeatId(availableAvatars[0]?.seatId ?? null);
  }, [availableAvatars, selectedSeatId]);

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

  const hasAvatarAgents = availableAvatars.length > 0;

  useEffect(() => {
    let cancelled = false;

    async function refreshSessions() {
      const agentId = selectedSeat?.agentConfig?.agentId;
      const nextSessions = await listSessionsForAgent(agentId);
      if (cancelled) return;

      const localScopedSessions = sessions.filter((session) =>
        agentId
          ? session.key.startsWith(`agent:${agentId}:`)
          : session.key.startsWith("agent:main:"),
      );

      const scopedSessions = mergeSessionRecords(localScopedSessions, nextSessions);

      setAgentSessions(scopedSessions);

      const preferredKey =
        scopedActiveSessionKey &&
        scopedSessions.some((session) => session.key === scopedActiveSessionKey)
          ? scopedActiveSessionKey
          : activeSessionKey && scopedSessions.some((session) => session.key === activeSessionKey)
            ? activeSessionKey
            : (scopedSessions[0]?.key ?? (agentId ? `agent:${agentId}:main` : MAIN_SESSION_KEY));

      setScopedActiveSessionKey(preferredKey);
      if (preferredKey && preferredKey !== activeSessionKey) {
        await switchSession(preferredKey);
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
    const seatDefaultModel = selectedSeat?.agentConfig?.model?.trim();
    if (!seatDefaultModel) return;
    setSelectedModel((current) => current || seatDefaultModel);
  }, [selectedSeat]);

  useEffect(() => {
    const serverModel = sessionMetrics.model?.trim();
    const serverProvider = sessionMetrics.provider?.trim();
    if (!serverModel) return;
    const nextValue = serverProvider ? `${serverProvider}/${serverModel}` : serverModel;
    setSelectedModel((current) => (current === nextValue ? current : nextValue));
  }, [sessionMetrics.model, sessionMetrics.provider]);

  const agentLabel = selectedSeat?.label || selectedSeat?.agentConfig?.identity?.name || "Main";

  useEffect(() => {
    let cancelled = false;

    async function loadModels() {
      try {
        if (cancelled) return;
        const models = await listModels();
        if (cancelled) return;
        setChatModels(Array.isArray(models) ? models : []);
      } catch {
        // best effort only
      }
    }

    void loadModels();
    return () => {
      cancelled = true;
    };
  }, [listModels]);

  const visibleMessages = useMemo(
    () =>
      [...messages, ...localSystemMessages].sort((left, right) =>
        left.timestamp.localeCompare(right.timestamp),
      ),
    [localSystemMessages, messages],
  );

  const filteredMessages = useMemo(() => {
    return visibleMessages.filter((message) => {
      if (message.sessionKey !== (scopedActiveSessionKey ?? MAIN_SESSION_KEY)) return false;
      if (!showThinking && message.role === "thinking") return false;
      if (!showTools && message.role === "tool") return false;
      return true;
    });
  }, [visibleMessages, scopedActiveSessionKey, showThinking, showTools]);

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

  const slashQuery = useMemo(() => {
    const trimmed = input.trimStart();
    if (!trimmed.startsWith("/")) return null;
    if (trimmed.includes("\n")) return null;
    const firstToken = trimmed.split(/\s+/, 1)[0] ?? trimmed;
    return firstToken;
  }, [input]);

  const slashSuggestions = useMemo(() => {
    if (!slashQuery) return [];
    return suggestSlashCommands(slashQuery, 8);
  }, [slashQuery]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);

  const appendSystemMessage = useCallback(
    (content: string, sessionKey?: string) => {
      const resolvedSessionKey =
        sessionKey ??
        scopedActiveSessionKey ??
        (selectedAgentId ? `agent:${selectedAgentId}:main` : MAIN_SESSION_KEY);

      setLocalSystemMessages((current) => [
        ...current,
        {
          id: `local_system_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          runId: `local_system_${Date.now()}`,
          role: "system",
          content,
          timestamp: new Date().toISOString(),
          sessionKey: resolvedSessionKey,
        },
      ]);
    },
    [scopedActiveSessionKey, selectedAgentId],
  );

  const insertSlashSuggestion = useCallback((name: string) => {
    setInput(`/${name} `);
    setSlashIndex(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      const length = name.length + 2;
      inputRef.current?.setSelectionRange(length, length);
    });
  }, []);

  const handleSessionSwitch = useCallback(
    async (sessionKey: string) => {
      setScopedActiveSessionKey(sessionKey);
      await switchSession(sessionKey);
      await loadSessionChat(sessionKey);
    },
    [loadSessionChat, switchSession],
  );

  const handleSelectModel = useCallback(
    async (modelValue: string) => {
      const targetSessionKey = scopedActiveSessionKey ?? MAIN_SESSION_KEY;
      const previousModel = selectedModel;

      setSelectedModel(modelValue);

      try {
        await patchSessionModel(targetSessionKey, modelValue || null);
        await switchSession(targetSessionKey);
        await loadSessionChat(targetSessionKey);
      } catch {
        setSelectedModel(previousModel);
      }
    },
    [loadSessionChat, patchSessionModel, scopedActiveSessionKey, selectedModel, switchSession],
  );

  const handleNewSession = useCallback(async () => {
    const agentId = selectedAgentId;

    if (!agentId) {
      newSession();
      return;
    }

    const sessionRecord: SessionRecord = {
      key: createAgentSessionKey(agentId),
      label: `Session ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      createdAt: new Date().toISOString(),
    };
    const createdSession = createSession(sessionRecord);

    setAgentSessions((current) => [
      createdSession,
      ...current.filter((session) => session.key !== createdSession.key),
    ]);
    setScopedActiveSessionKey(createdSession.key);
  }, [createSession, newSession, selectedAgentId]);

  const handleSlashCommand = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      const [rawCommand, ...rest] = trimmed.split(/\s+/);
      const commandName = rawCommand.replace(/^\//, "").toLowerCase();
      const args = rest.join(" ").trim();

      if (!isKnownSlashCommand(commandName)) {
        appendSystemMessage(
          `Unknown slash command ${rawCommand}. Try /help to see available commands.`,
        );
        setInput("");
        return;
      }

      const currentSessionKey =
        scopedActiveSessionKey ??
        (selectedAgentId ? `agent:${selectedAgentId}:main` : MAIN_SESSION_KEY);

      switch (commandName) {
        case "help":
          appendSystemMessage(renderSlashCommandHelp());
          break;
        case "clear":
          await handleNewSession();
          appendSystemMessage("Started a fresh chat session.", scopedActiveSessionKey);
          break;
        case "status": {
          const taskCount = filteredTasks.length;
          const messageCount = filteredMessages.length;
          const modelLine = selectedModel || sessionMetrics.model || "Default model";
          appendSystemMessage(
            [
              `Connection: ${isConnected ? "connected" : "disconnected"}`,
              `Agent: ${agentLabel}`,
              `Session: ${currentSessionKey}`,
              `Messages: ${messageCount}`,
              `Tasks: ${taskCount}`,
              `Model: ${modelLine}`,
            ].join("\n"),
          );
          break;
        }
        case "agents": {
          const lines = availableAvatars.map((avatar) => {
            const displayName = avatar.label || avatar.agentConfig?.identity?.name || avatar.seatId;
            const agentId = avatar.agentConfig?.agentId ?? "unbound";
            return `${displayName} — ${agentId}`;
          });
          appendSystemMessage(
            lines.length > 0 ? lines.join("\n") : "No avatar-linked agents found.",
          );
          break;
        }
        case "session": {
          if (!args || args === "list") {
            const lines = agentSessions.map((session) => {
              const marker = session.key === currentSessionKey ? "•" : "-";
              return `${marker} ${session.label ?? session.key}`;
            });
            appendSystemMessage(lines.length > 0 ? lines.join("\n") : "No sessions available.");
            break;
          }

          if (args === "new") {
            await handleNewSession();
            appendSystemMessage("Created a new chat session.", scopedActiveSessionKey);
            break;
          }

          const targetSession = agentSessions.find(
            (session) =>
              session.key === args || session.label?.toLowerCase() === args.toLowerCase(),
          );

          if (!targetSession) {
            appendSystemMessage(`Session not found: ${args}`);
            break;
          }

          await handleSessionSwitch(targetSession.key);
          appendSystemMessage(`Switched to ${targetSession.label ?? targetSession.key}.`);
          break;
        }
        case "model": {
          if (!args) {
            appendSystemMessage(
              `Active model: ${selectedModel || sessionMetrics.model || "Default model"}`,
            );
            break;
          }

          const requested = args.toLowerCase();
          const targetModel = chatModels.find((model) => {
            const value = model.provider ? `${model.provider}/${model.id}` : model.id;
            return value.toLowerCase() === requested;
          });

          if (!targetModel) {
            appendSystemMessage(`Model not found: ${args}`);
            break;
          }

          const value = targetModel.provider
            ? `${targetModel.provider}/${targetModel.id}`
            : targetModel.id;
          await handleSelectModel(value);
          appendSystemMessage(`Switched model to ${value}.`);
          break;
        }
        case "tasks": {
          const lines = filteredTasks.slice(0, 12).map((task) => {
            const actor = task.actorName ? ` · ${task.actorName}` : "";
            return `${task.status} · ${task.message}${actor}`;
          });
          appendSystemMessage(lines.length > 0 ? lines.join("\n") : "No tasks in this session.");
          break;
        }
        case "context": {
          const lines = [
            `Session: ${currentSessionKey}`,
            `Input tokens: ${sessionMetrics.inputTokens ?? 0}`,
            `Output tokens: ${sessionMetrics.outputTokens ?? 0}`,
            `Used tokens: ${sessionMetrics.usedTokens ?? 0}`,
            `Max context: ${sessionMetrics.maxContextTokens ?? 0}`,
          ];
          appendSystemMessage(lines.join("\n"));
          break;
        }
        case "history": {
          const lines = filteredMessages.slice(-12).map((message) => {
            const content = message.content.replace(/\s+/g, " ").trim().slice(0, 140);
            return `${message.role}: ${content}`;
          });
          appendSystemMessage(
            lines.length > 0 ? lines.join("\n") : "No history for this session yet.",
          );
          break;
        }
        default:
          appendSystemMessage(
            `${rawCommand} is recognized, but Agent Town does not execute it yet. ${getSlashCommandSummary(commandName)}`,
          );
      }

      setInput("");
      setSlashIndex(0);
    },
    [
      agentLabel,
      agentSessions,
      appendSystemMessage,
      availableAvatars,
      chatModels,
      filteredMessages,
      filteredTasks,
      handleNewSession,
      handleSelectModel,
      handleSessionSwitch,
      isConnected,
      scopedActiveSessionKey,
      selectedModel,
      selectedAgentId,
      sessionMetrics,
    ],
  );

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || !isConnected) return;
    if (trimmed.startsWith("/")) {
      void handleSlashCommand(trimmed);
      return;
    }
    const sessionKey =
      scopedActiveSessionKey ??
      (selectedAgentId ? `agent:${selectedAgentId}:main` : MAIN_SESSION_KEY);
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
    if (slashSuggestions.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex((current) => (current + 1) % slashSuggestions.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex((current) => (current === 0 ? slashSuggestions.length - 1 : current - 1));
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        const suggestion = slashSuggestions[slashIndex] ?? slashSuggestions[0];
        if (suggestion) insertSlashSuggestion(suggestion.name);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  return (
    <HudFlyout
      title="Chat"
      subtitle={isConnected ? "Send messages and view execution" : "Connect to start"}
      headerAction={
        <div className="hud-chat-header-controls">
          <div ref={agentSelectorRef} className="chat-controls__dropdown-wrap">
            <button
              type="button"
              className={`pixel-button ${selectedSeatId !== null ? "pixel-button--primary" : ""}`}
              title="Choose agent"
              style={{
                fontSize: 7,
                padding: "3px 8px",
                whiteSpace: "nowrap",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                width: 132,
                minWidth: 132,
                maxWidth: 132,
                flexShrink: 0,
              }}
              onClick={() => setAgentSelectorOpen((prev) => !prev)}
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
                {agentLabel}
              </span>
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
                {!hasAvatarAgents ? (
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
                ) : null}
                {availableAvatars.map((avatar) => {
                  const isActive = avatar.seatId === selectedSeatId;
                  const displayName = avatar.label || avatar.agentConfig?.identity?.name || "Agent";
                  const subtitle =
                    avatar.agentConfig?.identity?.name &&
                    avatar.agentConfig.identity.name !== displayName
                      ? avatar.agentConfig.identity.name
                      : avatar.roleTitle || "Connected avatar";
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
                      <div className="session-dropdown__time">{subtitle}</div>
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
            onSelectModel={(value) => {
              void handleSelectModel(value);
            }}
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
          {slashSuggestions.length > 0 ? (
            <div className="hud-chat-slash-menu">
              <div className="hud-chat-slash-menu__title">Commands</div>
              {slashSuggestions.map((suggestion, index) => {
                const active = index === slashIndex;
                return (
                  <button
                    key={suggestion.name}
                    type="button"
                    className={`hud-chat-slash-menu__item ${active ? "hud-chat-slash-menu__item--active" : ""}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insertSlashSuggestion(suggestion.name);
                    }}
                  >
                    <span className="hud-chat-slash-menu__name">/{suggestion.name}</span>
                    <span className="hud-chat-slash-menu__summary">{suggestion.summary}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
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
