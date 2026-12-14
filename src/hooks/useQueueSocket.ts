import { useEffect, useRef } from 'react';
import type { AnalysisJob, QueueWsEvent } from '../types/lab';

export function useQueueSocket(
  active: boolean,
  authToken: string | null,
  onSnapshot: (jobs: AnalysisJob[]) => void,
  onJobEvent: (job: AnalysisJob) => void
) {
  const snapshotRef = useRef(onSnapshot);
  const jobEventRef = useRef(onJobEvent);
  snapshotRef.current = onSnapshot;
  jobEventRef.current = onJobEvent;

  useEffect(() => {
    if (!active || !authToken) return;

    let closedByEffect = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/queue/`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token: authToken }));
      };

      ws.onmessage = (msg) => {
        try {
          const event = JSON.parse(msg.data) as QueueWsEvent;
          if (event.type === 'queue:snapshot' && Array.isArray(event.jobs)) {
            snapshotRef.current(event.jobs);
          } else if (event.job) {
            jobEventRef.current(event.job);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (ev) => {
        if (!closedByEffect && ev.code !== 4001 && ev.code !== 4003) {
          reconnectTimer = window.setTimeout(connect, 1800);
        }
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.close();
      }
    };
  }, [active, authToken]);
}
