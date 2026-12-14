import { useEffect, useRef } from 'react';
import type { AnalysisJob, JobWsEvent } from '../types/lab';

export function useJobSocket(
  jobId: string | null,
  active: boolean,
  authToken: string | null,
  onJobUpdate: (job: AnalysisJob, event?: JobWsEvent) => void
) {
  const callbackRef = useRef(onJobUpdate);
  callbackRef.current = onJobUpdate;

  useEffect(() => {
    if (!jobId || !active || !authToken) return;

    let closedByEffect = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/job/${encodeURIComponent(jobId)}/`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token: authToken }));
      };

      ws.onmessage = (msg) => {
        try {
          const event = JSON.parse(msg.data) as JobWsEvent;
          if (event.job) {
            callbackRef.current(event.job, event);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (ev) => {
        if (!closedByEffect && ev.code !== 4001 && ev.code !== 4003) {
          reconnectTimer = window.setTimeout(connect, 1500);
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
  }, [jobId, active, authToken]);
}
