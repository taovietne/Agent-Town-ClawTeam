"use client";

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject } from "react";
import type { ChatMessage, SessionRecord } from "@/types/game";
import type { GatewayClient } from "../gateway";
import { loadSessionHistory } from "../gateway-handler";
import { gameEvents } from "../events";
import { saveActiveSessionKey } from "../persistence";
import type { Action } from "../reducer";
import { generateSessionKey, MAIN_SESSION_KEY } from "../reducer";
import { createLogger } from "../logger";

const log = createLogger("Session");

export interface SessionRefs {
  dispatch: MutableRefObject<Dispatch<Action>>;
  clientRef: MutableRefObject<GatewayClient | null>;
  sessions: MutableRefObject<SessionRecord[]>;
  activeSessionKey: MutableRefObject<string | undefined>;
  setActiveSessionKey: (key: string | undefined) => void;
  seenStarts: MutableRefObject<Set<string>>;
  bubbleAccum: MutableRefObject<Map<string, string>>;
  stoppedRunIds: MutableRefObject<Set<string>>;
}

export function useSession(refs: SessionRefs) {
  const seatIdToSessionKeyRef = useRef(new Map<string, string>());

  /** Clear transient per-session state (bubble accumulator, seen starts, stopped runs). */
  const clearTransientState = useCallback(() => {
    refs.bubbleAccum.current.clear();
    refs.seenStarts.current.clear();
    refs.stoppedRunIds.current.clear();
  }, [refs]);

  const createSession = useCallback(
    (record?: SessionRecord) => {
      const nextRecord: SessionRecord = record ?? {
        key: generateSessionKey(),
        label: `Session ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
        createdAt: new Date().toISOString(),
      };

      clearTransientState();
      refs.dispatch.current({ type: "NEW_SESSION", session: nextRecord });
      refs.setActiveSessionKey(nextRecord.key);
      saveActiveSessionKey(nextRecord.key);
      return nextRecord;
    },
    [refs, clearTransientState],
  );

  const newSession = useCallback(() => {
    createSession();
  }, [createSession]);

  const switchSession = useCallback(
    async (sessionKey: string) => {
      if (sessionKey === refs.activeSessionKey.current) return;

      clearTransientState();
      saveActiveSessionKey(sessionKey);

      refs.dispatch.current({ type: "SWITCH_SESSION", sessionKey });
      refs.setActiveSessionKey(sessionKey);

      const client = refs.clientRef.current;
      let messages: ChatMessage[] = [];
      try {
        messages = client ? await loadSessionHistory(client, sessionKey) : [];
      } catch (err) {
        log.error("loadSessionHistory failed:", err);
      }

      if (refs.activeSessionKey.current !== sessionKey) return;
      refs.dispatch.current({
        type: "HYDRATE_SESSION_CHAT",
        sessionKey,
        chatMessages: messages,
      });
    },
    [refs, clearTransientState],
  );

  const prepareSessionForSeat = useCallback(
    async (seatId: string) => {
      const bound = seatIdToSessionKeyRef.current.get(seatId);
      if (bound) {
        await switchSession(bound);
      } else {
        const record = createSession();
        seatIdToSessionKeyRef.current.set(
          seatId,
          record.key ?? refs.activeSessionKey.current ?? MAIN_SESSION_KEY,
        );
      }
    },
    [createSession, switchSession, refs],
  );

  const newSessionForSeat = useCallback(
    (seatId: string) => {
      const record = createSession();
      seatIdToSessionKeyRef.current.set(
        seatId,
        record.key ?? refs.activeSessionKey.current ?? MAIN_SESSION_KEY,
      );
    },
    [createSession, refs],
  );

  const getBoundSessionForSeat = useCallback((seatId: string) => {
    return seatIdToSessionKeyRef.current.get(seatId);
  }, []);

  const loadSessionChat = useCallback(
    async (sessionKey: string): Promise<ChatMessage[]> => {
      const client = refs.clientRef.current;
      if (!client || client.status !== "connected") return [];
      try {
        return await loadSessionHistory(client, sessionKey);
      } catch (err) {
        log.error("loadSessionChat failed:", err);
        return [];
      }
    },
    [refs],
  );

  const listSessionsForAgent = useCallback(
    async (agentId?: string): Promise<SessionRecord[]> => {
      const client = refs.clientRef.current;
      if (!client || client.status !== "connected" || !client.hasScope("operator.read")) {
        return refs.sessions.current.filter((session) => {
          if (!agentId) return session.key.startsWith("agent:main:");
          return session.key.startsWith(`agent:${agentId}:`);
        });
      }

      try {
        const response = await client.request("sessions.list", agentId ? { agentId } : {});
        const payload = (response.payload ?? {}) as {
          sessions?: Array<{ key?: string; createdAt?: number }>;
        };
        const rows = Array.isArray(payload.sessions) ? payload.sessions : [];
        return rows.reduce<SessionRecord[]>((acc, row, index) => {
          const key = typeof row.key === "string" ? row.key : undefined;
          if (!key) return acc;
          acc.push({
            key,
            label: `Session ${rows.length - index}`,
            createdAt:
              typeof row.createdAt === "number"
                ? new Date(row.createdAt).toISOString()
                : new Date().toISOString(),
          });
          return acc;
        }, []);
      } catch (err) {
        log.error("listSessionsForAgent failed:", err);
        return refs.sessions.current.filter((session) => {
          if (!agentId) return session.key.startsWith("agent:main:");
          return session.key.startsWith(`agent:${agentId}:`);
        });
      }
    },
    [refs],
  );

  useEffect(() => {
    return gameEvents.on("new-session-for-seat", (seatId) => {
      newSessionForSeat(seatId);
      gameEvents.emit("open-terminal", seatId);
    });
  }, [newSessionForSeat]);

  return {
    seatIdToSessionKeyRef,
    createSession,
    newSession,
    switchSession,
    prepareSessionForSeat,
    newSessionForSeat,
    getBoundSessionForSeat,
    loadSessionChat,
    listSessionsForAgent,
  };
}
