import { useEffect, useRef, useState } from 'react';
import type { StreamEvent } from '../types';

export function useAnalysisSocket(isAuthenticated: boolean, sessionToken: string | null) {
  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);

  useEffect(() => {
    if (!isAuthenticated) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnected(false);
      setEvents([]);
      return;
    }

    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/analysis`;

      const socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.onopen = () => {
        if (cancelled) {
          socket.close();
          return;
        }
        // HttpOnly session cookie authenticates on upgrade; if an in-memory token exists, also send auth frame.
        if (sessionToken) {
          socket.send(JSON.stringify({ type: 'auth', token: sessionToken }));
        }
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data) as StreamEvent;
          if (data.type === 'auth:ok') {
            attemptRef.current = 0;
            setConnected(true);
            return;
          }
          if (data.type === 'pong' || data.type === 'auth:error') {
            return;
          }
          setEvents((prev) => [data, ...prev].slice(0, 60));
        } catch {
          // ignore malformed messages
        }
      };

      socket.onclose = () => {
        setConnected(false);
        if (cancelled) return;
        attemptRef.current += 1;
        const delay = Math.min(1000 * 2 ** Math.min(attemptRef.current, 4), 12000);
        reconnectTimerRef.current = setTimeout(connect, delay);
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();

    const pingInterval = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);

    return () => {
      cancelled = true;
      clearInterval(pingInterval);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isAuthenticated, sessionToken]);

  const clearEvents = () => setEvents([]);

  return { connected, events, clearEvents };
}
