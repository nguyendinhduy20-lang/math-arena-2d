import { ARENA_MAP } from '../data/arenas';
import { ROSTER_MAP } from '../data/roster';
import type {
  ActiveProjectile,
  ArenaConfig,
  ArenaId,
  ChoiceKey,
  CombatState,
  CutInBanner,
  FighterRuntime,
  FloatingText,
} from '../engine/types';
import type {
  ClientMessage,
  NetBattleEvent,
  NetFighterState,
  NetMathPromptPayload,
  NetMathResolvedPayload,
  RoomStatePayload,
  ServerMessage,
  StateSnapshotPayload,
} from './protocol';

export interface OnlineClientCallbacks {
  onConnectionChange?: (status: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED') => void;
  onPingUpdate?: (rttMs: number) => void;
  onRoomState?: (room: RoomStatePayload) => void;
  onMatchStart?: (info: {
    arenaId: ArenaId;
    roundsToWin: number;
    p1CharId: string;
    p2CharId: string;
    p1Name: string;
    p2Name: string;
  }) => void;
  onSnapshot?: (snap: StateSnapshotPayload) => void;
  onMathPrompt?: (prompt: NetMathPromptPayload | null) => void;
  onMathResolved?: (res: NetMathResolvedPayload) => void;
  onMatchEnd?: (winnerIndex: 0 | 1, fighters: [NetFighterState, NetFighterState]) => void;
  onOpponentDisconnected?: (message: string) => void;
  onError?: (message: string) => void;
}

export type TransportMode = 'NONE' | 'WS' | 'SSE' | 'POLL';

const ONLINE_SERVER_STORAGE_KEY = 'math_arena_online_server_url_v1';

/**
 * Normalizes a user-entered or env-configured multiplayer server URL into a canonical
 * HTTP(S) base directory URL ending in `/`.
 * Supports:
 * - Full HTTPS/HTTP URLs (`https://arena.example.com`, `http://192.168.1.5:5173`)
 * - WS/WSS URLs (`wss://arena.example.com/ws`)
 * - Bare host/IP (`192.168.1.5:5173` -> `http://192.168.1.5:5173/`, `arena.run.app` -> `https://arena.run.app/`)
 */
export function normalizeServerUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^wss:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed.slice(6)}`;
  } else if (/^ws:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed.slice(5)}`;
  } else if (!/^https?:\/\//i.test(trimmed)) {
    const isLocalOrIp = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\d{1,3}(\.\d{1,3}){3}(:|\/|$))/i.test(
      trimmed
    );
    trimmed = `${isLocalOrIp ? 'http://' : 'https://'}${trimmed}`;
  }

  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    let p = u.pathname.replace(/\/(ws|api\/.*)$/i, '/');
    if (!p.endsWith('/')) p += '/';
    return `${u.origin}${p}`;
  } catch {
    return null;
  }
}

export function isNativeOfflineApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    MathArenaNative?: { isNativeAndroid?: () => boolean };
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  try {
    if (w.MathArenaNative?.isNativeAndroid?.()) return true;
    if (w.Capacitor?.isNativePlatform?.()) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * Safely derives the server's HTTP(S) base directory URL from a list of candidate URLs
 * (import.meta.url, document.baseURI, window.location.href, script tags, etc.).
 * Never throws even inside `about:srcdoc`, `blob:`, or subpath preview iframes.
 */
export function extractBaseHttpUrl(candidates: Array<string | null | undefined>): string | null {
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) continue;
    try {
      const u = new URL(trimmed);
      const assetsIdx = u.pathname.indexOf('/assets/');
      const srcIdx = u.pathname.indexOf('/src/');
      let dirPath: string;
      if (assetsIdx >= 0) {
        dirPath = u.pathname.slice(0, assetsIdx + 1);
      } else if (srcIdx >= 0) {
        dirPath = u.pathname.slice(0, srcIdx + 1);
      } else if (u.pathname.endsWith('/')) {
        dirPath = u.pathname;
      } else if (/\.[a-z0-9]+$/i.test(u.pathname)) {
        dirPath = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
      } else {
        dirPath = `${u.pathname}/`;
      }
      return `${u.origin}${dirPath}`;
    } catch {
      continue;
    }
  }

  // Secondary fallback: unwrap blob:https://origin/... if no direct http(s) candidate existed
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (trimmed.startsWith('blob:http://') || trimmed.startsWith('blob:https://')) {
      try {
        const inner = new URL(trimmed.slice('blob:'.length));
        return `${inner.origin}/`;
      } catch {
        continue;
      }
    }
  }

  return null;
}

export function buildApiUrl(relPath: string, baseHttpUrl: string | null): string {
  const cleanRel = relPath.replace(/^\.?\/+/, '');
  if (baseHttpUrl) {
    try {
      return new URL(cleanRel, baseHttpUrl).href;
    } catch {
      // fall through to relative path
    }
  }
  return `./${cleanRel}`;
}

export function buildWsUrl(baseHttpUrl: string | null): string | null {
  if (!baseHttpUrl) return null;
  try {
    const u = new URL('ws', baseHttpUrl);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return u.href;
  } catch {
    return null;
  }
}

export class OnlineClient {
  private ws: WebSocket | null = null;
  private sse: EventSource | null = null;
  private httpCid: string | null = null;
  private pollTimer: number | null = null;
  private pollInFlight = false;
  private pingTimer: number | null = null;
  private connectPromise: Promise<void> | null = null;
  private callbacks: OnlineClientCallbacks;
  private customServerUrl: string | null = null;

  // Transparent session-resume & auto-reconnect state (survives Cloud Run rollovers & mobile Wi-Fi/4G blips)
  private activeRoomCode: string | null = null;
  private activeResumeToken: string | null = null;
  private intentionalDisconnect = false;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private reconnecting = false;
  private pendingOutbox: string[] = [];

  public status: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' = 'DISCONNECTED';
  public transportMode: TransportMode = 'NONE';
  public rttMs = 0;

  constructor(callbacks: OnlineClientCallbacks = {}) {
    this.callbacks = callbacks;
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(ONLINE_SERVER_STORAGE_KEY);
        this.customServerUrl = normalizeServerUrl(saved);
      } catch {
        this.customServerUrl = null;
      }
      window.addEventListener('pagehide', () => {
        if (this.httpCid) {
          try {
            navigator.sendBeacon?.(
              this.resolveApiUrl(`./api/disconnect?cid=${encodeURIComponent(this.httpCid)}`)
            );
          } catch {
            // ignore on unload
          }
        }
      });
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (
            document.visibilityState === 'visible' &&
            !this.intentionalDisconnect &&
            this.activeRoomCode &&
            this.activeResumeToken &&
            this.status !== 'CONNECTED' &&
            !this.reconnecting
          ) {
            this.scheduleAutoReconnect(true);
          }
        });
      }
    }
  }

  private getEnvDefaultServerUrl(): string | null {
    try {
      const envVal = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_ONLINE_SERVER_URL;
      return normalizeServerUrl(envVal);
    } catch {
      return null;
    }
  }

  public getConfiguredServerUrl(): string {
    return this.customServerUrl || this.getEnvDefaultServerUrl() || '';
  }

  public setCustomServerUrl(raw: string): string | null {
    const cleaned = raw.trim();
    if (!cleaned) {
      this.customServerUrl = null;
      try {
        localStorage.removeItem(ONLINE_SERVER_STORAGE_KEY);
      } catch {
        // ignore
      }
      return null;
    }
    const normalized = normalizeServerUrl(cleaned);
    if (!normalized) {
      throw new Error('Địa chỉ máy chủ không hợp lệ (VD: https://ten-server.run.app hoặc 192.168.1.5:5173).');
    }
    this.customServerUrl = normalized;
    try {
      localStorage.setItem(ONLINE_SERVER_STORAGE_KEY, normalized);
    } catch {
      // ignore
    }
    return normalized;
  }

  private getBaseHttpUrl(): string | null {
    // 1. Explicit user-configured server URL (for Android APK / LAN / custom cloud server)
    if (this.customServerUrl) return this.customServerUrl;
    // 2. Build-time public server URL (VITE_ONLINE_SERVER_URL)
    const envUrl = this.getEnvDefaultServerUrl();
    if (envUrl) return envUrl;
    // 3. Inside Capacitor Android/iOS APK, localhost is the offline WebView bundle (no Node server on phone)
    if (isNativeOfflineApp()) return null;

    // 4. Web browser / Preview pane auto-detection
    const candidates: Array<string | null | undefined> = [];
    try {
      candidates.push(import.meta.url);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      candidates.push(document.baseURI);
      try {
        document.querySelectorAll<HTMLScriptElement>('script[src]').forEach((el) => {
          if (el.src) candidates.push(el.src);
        });
        document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]').forEach((el) => {
          if (el.href) candidates.push(el.href);
        });
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && window.location) {
      candidates.push(window.location.href);
    }
    if (typeof document !== 'undefined' && document.referrer) {
      candidates.push(document.referrer);
    }
    return extractBaseHttpUrl(candidates);
  }

  private getFetchCredentialsMode(): RequestCredentials {
    const base = this.getBaseHttpUrl();
    if (!base || typeof window === 'undefined' || !window.location) return 'same-origin';
    try {
      return new URL(base).origin === window.location.origin ? 'same-origin' : 'omit';
    } catch {
      return 'omit';
    }
  }

  private resolveApiUrl(relPath: string): string {
    return buildApiUrl(relPath, this.getBaseHttpUrl());
  }

  public getDefaultWsUrl(): string | null {
    return buildWsUrl(this.getBaseHttpUrl());
  }

  public connect(customUrl?: string): Promise<void> {
    if (this.status === 'CONNECTED') {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const promise = this.establishConnection(customUrl, false).finally(() => {
      this.connectPromise = null;
    });
    this.connectPromise = promise;
    return promise;
  }

  private async establishConnection(customUrl?: string, preserveRoom = false): Promise<void> {
    this.stopReconnectLoop();
    this.closeTransportsOnly(!preserveRoom);
    this.intentionalDisconnect = false;
    if (!preserveRoom) {
      this.activeRoomCode = null;
      this.activeResumeToken = null;
      this.pendingOutbox = [];
    }
    this.setStatus('CONNECTING');

    const baseHttpUrl = this.getBaseHttpUrl();
    if (!customUrl && !baseHttpUrl && isNativeOfflineApp()) {
      this.transportMode = 'NONE';
      this.setStatus('DISCONNECTED');
      throw new Error(
        'App APK đang chạy Offline trên điện thoại. Hãy nhập URL máy chủ Online (VD: https://... hoặc IP Wi-Fi LAN 192.168.1.x:5173) ở ô Máy chủ bên dưới rồi bấm "Kết nối".'
      );
    }

    try {
      const wsUrl = customUrl?.trim() || this.getDefaultWsUrl();

      // Tier 1: Try native WebSocket first (lowest latency for direct / LAN / cloud)
      if (wsUrl) {
        const wsOk = await this.tryWebSocket(wsUrl);
        if (wsOk) {
          this.transportMode = 'WS';
          this.reconnectAttempt = 0;
          this.reconnecting = false;
          this.setStatus('CONNECTED');
          this.startPingLoop();
          return;
        }
      }

      // Tier 2 & 3: Automatic HTTP SSE / JSON Poll fallback (for proxies/firewalls blocking WS Upgrade)
      if (!customUrl) {
        const httpOk = await this.tryHttpTransport();
        if (httpOk) {
          this.reconnectAttempt = 0;
          this.reconnecting = false;
          this.setStatus('CONNECTED');
          this.startPingLoop();
          return;
        }
      }
    } catch {
      // Never leak raw URL / network internals; fall through to clean DISCONNECTED state
    }

    this.transportMode = 'NONE';
    if (!preserveRoom) {
      this.setStatus('DISCONNECTED');
    }
    throw new Error(
      baseHttpUrl
        ? `Không thể kết nối máy chủ Online (${baseHttpUrl}). Hãy kiểm tra máy chủ đang chạy hoặc thử địa chỉ khác.`
        : 'Không thể kết nối máy chủ Online (vui lòng nhập địa chỉ máy chủ hoặc bấm "Kết nối lại").'
    );
  }

  private scheduleAutoReconnect(immediate = false): void {
    if (this.intentionalDisconnect || !this.activeRoomCode || !this.activeResumeToken) {
      this.reconnecting = false;
      this.setStatus('DISCONNECTED');
      return;
    }

    const MAX_ATTEMPTS = 10;
    if (this.reconnectAttempt >= MAX_ATTEMPTS) {
      this.reconnecting = false;
      this.setStatus('DISCONNECTED');
      this.callbacks.onError?.('Mất kết nối máy chủ quá lâu. Bấm "Kết nối lại" để vào lại trận.');
      return;
    }

    this.reconnecting = true;
    this.setStatus('CONNECTING');
    this.stopReconnectLoop();

    const delays = [350, 700, 1200, 1800, 2200];
    const delayMs = immediate
      ? 50
      : delays[Math.min(this.reconnectAttempt, delays.length - 1)];
    this.reconnectAttempt += 1;

    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.intentionalDisconnect || !this.activeRoomCode || !this.activeResumeToken) {
        this.reconnecting = false;
        return;
      }
      try {
        await this.establishConnection(undefined, true);
        // Reconnected cleanly — immediately claim our seat back & flush queued actions!
        if (this.activeRoomCode && this.activeResumeToken) {
          this.sendRaw(
            JSON.stringify({
              type: 'REJOIN_ROOM',
              roomCode: this.activeRoomCode,
              resumeToken: this.activeResumeToken,
            })
          );
          const queued = this.pendingOutbox.splice(0, this.pendingOutbox.length);
          for (const raw of queued) {
            this.sendRaw(raw);
          }
        }
      } catch {
        this.scheduleAutoReconnect(false);
      }
    }, delayMs);
  }

  private stopReconnectLoop(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private tryWebSocket(url: string): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      try {
        const ws = new WebSocket(url);
        const timer = window.setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            done(false);
          }
        }, 5500);

        ws.onopen = () => {
          clearTimeout(timer);
          this.ws = ws;
          done(true);
        };

        ws.onmessage = (ev) => {
          this.handleRawMessage(String(ev.data));
        };

        ws.onerror = () => {
          clearTimeout(timer);
          if (!settled) {
            try {
              ws.close();
            } catch {
              // ignore
            }
            done(false);
          }
        };

        ws.onclose = () => {
          clearTimeout(timer);
          if (!settled) {
            done(false);
            return;
          }
          if (this.ws === ws) {
            this.ws = null;
            this.stopPingLoop();
            this.transportMode = 'NONE';
            if (!this.intentionalDisconnect && this.activeRoomCode && this.activeResumeToken) {
              this.scheduleAutoReconnect(false);
            } else {
              this.setStatus('DISCONNECTED');
            }
          }
        };
      } catch {
        done(false);
      }
    });
  }

  private async tryHttpTransport(): Promise<boolean> {
    try {
      const res = await fetch(this.resolveApiUrl('./api/session'), {
        method: 'POST',
        cache: 'no-store',
        credentials: this.getFetchCredentialsMode(),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { ok?: boolean; cid?: string };
      if (!data.ok || !data.cid) return false;

      const cid = data.cid;
      this.httpCid = cid;

      // Tier 2: Try Server-Sent Events (/api/stream) first
      const sseReady = await this.tryAttachSse(cid);
      if (sseReady) {
        this.transportMode = 'SSE';
        return true;
      }

      // Tier 3: Buffering proxy fallback -> 20 Hz HTTP JSON Sync (/api/poll + piggybacked /api/send)
      this.transportMode = 'POLL';
      this.startHttpPollLoop();
      return true;
    } catch {
      this.httpCid = null;
      return false;
    }
  }

  private tryAttachSse(cid: string): Promise<boolean> {
    if (typeof EventSource === 'undefined') return Promise.resolve(false);

    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      try {
        const es = new EventSource(
          this.resolveApiUrl(`./api/stream?cid=${encodeURIComponent(cid)}`),
          { withCredentials: this.getFetchCredentialsMode() === 'same-origin' }
        );
        const timer = window.setTimeout(() => {
          if (!settled) {
            es.close();
            done(false);
          }
        }, 2500);

        es.addEventListener('ready', () => {
          clearTimeout(timer);
          this.sse = es;
          done(true);
        });

        es.onmessage = (ev) => {
          this.handleRawMessage(String(ev.data));
        };

        es.onerror = () => {
          clearTimeout(timer);
          if (!settled) {
            es.close();
            done(false);
            return;
          }
          // If SSE drops mid-session behind a proxy, seamlessly promote to HTTP Poll without dropping match!
          if (this.sse === es && this.httpCid === cid && this.status === 'CONNECTED') {
            es.close();
            this.sse = null;
            this.transportMode = 'POLL';
            this.startHttpPollLoop();
          }
        };
      } catch {
        done(false);
      }
    });
  }

  private startHttpPollLoop(): void {
    this.stopHttpPollLoop();
    const tickPoll = async () => {
      if (!this.httpCid || this.transportMode !== 'POLL' || this.pollInFlight) return;
      this.pollInFlight = true;
      try {
        const res = await fetch(
          this.resolveApiUrl(`./api/poll?cid=${encodeURIComponent(this.httpCid)}`),
          {
            cache: 'no-store',
            credentials: this.getFetchCredentialsMode(),
          }
        );
        if (!res.ok) {
          if (res.status === 404) {
            this.stopHttpPollLoop();
            this.stopPingLoop();
            this.httpCid = null;
            this.transportMode = 'NONE';
            if (!this.intentionalDisconnect && this.activeRoomCode && this.activeResumeToken) {
              this.scheduleAutoReconnect(false);
            } else {
              this.setStatus('DISCONNECTED');
            }
          }
          return;
        }
        const data = (await res.json()) as { ok?: boolean; messages?: string[] };
        if (data.messages && data.messages.length > 0) {
          for (const raw of data.messages) {
            this.handleRawMessage(raw);
          }
        }
      } catch {
        // transient network hiccup; next poll retries automatically
      } finally {
        this.pollInFlight = false;
      }
    };
    void tickPoll();
    this.pollTimer = window.setInterval(() => {
      void tickPoll();
    }, 50);
  }

  private stopHttpPollLoop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollInFlight = false;
  }

  private closeTransportsOnly(sendLeaveRoom: boolean): void {
    this.stopPingLoop();
    this.stopHttpPollLoop();

    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        if (sendLeaveRoom && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'LEAVE_ROOM' }));
        }
        ws.close();
      } catch {
        // ignore
      }
    }

    if (this.sse) {
      try {
        this.sse.close();
      } catch {
        // ignore
      }
      this.sse = null;
    }

    if (this.httpCid) {
      const cid = this.httpCid;
      this.httpCid = null;
      if (sendLeaveRoom) {
        fetch(this.resolveApiUrl(`./api/disconnect?cid=${encodeURIComponent(cid)}`), {
          method: 'POST',
          keepalive: true,
          credentials: this.getFetchCredentialsMode(),
        }).catch(() => {});
      }
    }

    this.transportMode = 'NONE';
  }

  public disconnect(notify = true): void {
    this.intentionalDisconnect = true;
    this.reconnecting = false;
    this.reconnectAttempt = 0;
    this.stopReconnectLoop();
    this.activeRoomCode = null;
    this.activeResumeToken = null;
    this.pendingOutbox = [];

    this.closeTransportsOnly(true);

    if (notify) this.setStatus('DISCONNECTED');
    else this.status = 'DISCONNECTED';
  }

  public send(msg: ClientMessage): void {
    const raw = JSON.stringify(msg);
    if (this.status !== 'CONNECTED') {
      if (this.reconnecting && msg.type !== 'PING') {
        if (this.pendingOutbox.length < 6) {
          this.pendingOutbox.push(raw);
        }
      }
      return;
    }
    this.sendRaw(raw);
  }

  private sendRaw(payload: string): void {
    if (this.transportMode === 'WS' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
      return;
    }
    if ((this.transportMode === 'SSE' || this.transportMode === 'POLL') && this.httpCid) {
      const cid = this.httpCid;
      fetch(this.resolveApiUrl(`./api/send?cid=${encodeURIComponent(cid)}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        cache: 'no-store',
        credentials: this.getFetchCredentialsMode(),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { ok?: boolean; messages?: string[] };
          if (data.messages && data.messages.length > 0) {
            for (const raw of data.messages) {
              this.handleRawMessage(raw);
            }
          }
        })
        .catch(() => {});
    }
  }

  public createRoom(playerName: string, charId: string, arenaId: ArenaId, roundsToWin: number): void {
    this.send({ type: 'CREATE_ROOM', playerName, charId, arenaId, roundsToWin });
  }

  public joinRoom(roomCode: string, playerName: string, charId: string): void {
    this.send({ type: 'JOIN_ROOM', roomCode, playerName, charId });
  }

  public quickMatch(playerName: string, charId: string, arenaId: ArenaId, roundsToWin: number): void {
    this.send({ type: 'QUICK_MATCH', playerName, charId, arenaId, roundsToWin });
  }

  public updateLoadout(updates: {
    charId?: string;
    arenaId?: ArenaId;
    roundsToWin?: number;
    ready?: boolean;
  }): void {
    this.send({ type: 'UPDATE_LOADOUT', ...updates });
  }

  public submitMathAnswer(questionId: string, choiceKey: ChoiceKey): void {
    this.send({ type: 'MATH_ANSWER', questionId, choiceKey });
  }

  public cancelMath(questionId: string): void {
    this.send({ type: 'MATH_CANCEL', questionId });
  }

  public requestRematch(): void {
    this.send({ type: 'REQUEST_REMATCH' });
  }

  public leaveRoom(): void {
    this.activeRoomCode = null;
    this.activeResumeToken = null;
    this.reconnecting = false;
    this.stopReconnectLoop();
    this.pendingOutbox = [];
    this.send({ type: 'LEAVE_ROOM' });
  }

  private setStatus(s: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED'): void {
    this.status = s;
    this.callbacks.onConnectionChange?.(s);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const firePing = () => {
      if (this.status === 'CONNECTED') {
        this.sendRaw(JSON.stringify({ type: 'PING', clientTime: Date.now(), lastRttMs: this.rttMs }));
      }
    };
    firePing();
    this.pingTimer = window.setInterval(firePing, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleRawMessage(raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'PONG': {
        const measured = Math.max(1, Date.now() - msg.clientTime);
        this.rttMs = this.rttMs === 0 ? measured : Math.round(this.rttMs * 0.6 + measured * 0.4);
        this.callbacks.onPingUpdate?.(this.rttMs);
        break;
      }
      case 'ROOM_STATE':
        this.activeRoomCode = msg.payload.roomCode;
        if (msg.payload.resumeToken) {
          this.activeResumeToken = msg.payload.resumeToken;
        }
        this.callbacks.onRoomState?.(msg.payload);
        break;
      case 'MATCH_START':
        this.callbacks.onMatchStart?.(msg);
        break;
      case 'STATE_SNAPSHOT':
        this.callbacks.onSnapshot?.(msg.payload);
        break;
      case 'MATH_PROMPT':
        this.callbacks.onMathPrompt?.(msg.payload);
        break;
      case 'MATH_RESOLVED':
        this.callbacks.onMathResolved?.(msg.payload);
        break;
      case 'MATCH_END':
        this.callbacks.onMatchEnd?.(msg.winnerIndex, msg.fighters);
        break;
      case 'OPPONENT_DISCONNECTED':
        this.callbacks.onOpponentDisconnected?.(msg.message);
        break;
      case 'ERROR':
        if (msg.code === 'ROOM_EXPIRED' || msg.code === 'REJOIN_DENIED') {
          this.activeRoomCode = null;
          this.activeResumeToken = null;
          this.reconnecting = false;
          this.stopReconnectLoop();
        }
        this.callbacks.onError?.(msg.message);
        break;
    }
  }
}

/**
 * 60 FPS Client-Side Visual Mirror & Smooth Interpolator for Authoritative Online Matches.
 * Turns 20 Hz server snapshots into silky 60 FPS fighter motion, camera glide, particles, and Cut-Ins!
 */
export class OnlineBattleMirror {
  public readonly arena: ArenaConfig;
  public readonly roundsToWin: number;
  public fighters: [FighterRuntime, FighterRuntime];
  private targetPos: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: -210, y: 0 },
    { x: 210, y: 0 },
  ];

  public roundNumber = 1;
  public roundTimerSec = 75;
  public roundPhase: 'INTRO' | 'FIGHTING' | 'ROUND_OVER' | 'MATCH_OVER' = 'INTRO';
  public roundBannerText = 'HIỆP 1';
  public combatState: CombatState = 'NEUTRAL';
  public punishTargetIndex: 0 | 1 | null = null;
  public cameraX = 0;
  public targetCameraX = 0;
  public cameraZoom = 1.0;
  public targetCameraZoom = 1.0;
  public cameraShake = 0;
  public globalTime = 0;

  public projectiles: ActiveProjectile[] = [];
  public cutIn: CutInBanner | null = null;
  public floatingTexts: FloatingText[] = [];
  private nextTextId = 1;

  constructor(arenaId: ArenaId, p1CharId: string, p2CharId: string, roundsToWin: number) {
    this.arena = ARENA_MAP[arenaId];
    this.roundsToWin = roundsToWin;
    this.fighters = [
      this.makeMirrorFighter(0, p1CharId, -210, 1),
      this.makeMirrorFighter(1, p2CharId, 210, -1),
    ];
  }

  private makeMirrorFighter(idx: 0 | 1, charId: string, x: number, facing: 1 | -1): FighterRuntime {
    return {
      playerIndex: idx,
      config: ROSTER_MAP[charId],
      x,
      y: 0,
      vx: 0,
      vy: 0,
      facing,
      hp: 1000,
      maxHp: 1000,
      sp: 0,
      maxSp: 100,
      animState: 'IDLE',
      animTime: 0,
      stateTimer: 0,
      comboStep: 0,
      comboWindowTimer: 0,
      attackHasHit: false,
      pendingLightMult: 1,
      pendingLightIsCrit: false,
      attackCooldown: 0,
      dashCooldown: 0,
      dashTimer: 0,
      guarding: false,
      guardStartTime: -10,
      staggerTimer: 0,
      hitFlashTimer: 0,
      invulnTimer: 0,
      mathBreakCooldown: 0,
      lightMathCooldown: 0,
      aiIntentLabel: 'Đang kết nối...',
      aiNextPlanLabel: 'Đánh Thường',
      consecutiveWrongCount: 0,
      correctMathCount: 0,
      fastCritCount: 0,
      wrongMathCount: 0,
      totalMathResponseSec: 0,
      answeredMathCount: 0,
      totalDamageDealt: 0,
      roundsWon: 0,
      afterimages: [],
    };
  }

  public applySnapshot(
    snap: StateSnapshotPayload,
    onEvent: (ev: NetBattleEvent) => void
  ): void {
    this.roundNumber = snap.roundNumber;
    this.roundTimerSec = snap.roundTimerSec;
    this.roundPhase = snap.roundPhase;
    this.roundBannerText = snap.roundBannerText;
    this.combatState = snap.combatState;
    this.punishTargetIndex = snap.punishTargetIndex;
    this.targetCameraX = snap.cameraX;
    this.targetCameraZoom = snap.cameraZoom;
    if (snap.cameraShake > this.cameraShake) this.cameraShake = snap.cameraShake;

    for (let i = 0; i < 2; i++) {
      const src = snap.fighters[i];
      const dst = this.fighters[i];
      this.targetPos[i] = { x: src.x, y: src.y };
      // Snap immediately on round reset teleports (>240px jump)
      if (Math.abs(dst.x - src.x) > 240) {
        dst.x = src.x;
        dst.y = src.y;
      }
      dst.vx = src.vx;
      dst.vy = src.vy;
      dst.facing = src.facing;
      dst.hp = src.hp;
      dst.maxHp = src.maxHp;
      dst.sp = src.sp;
      dst.maxSp = src.maxSp;
      if (dst.animState !== src.animState) {
        dst.animState = src.animState;
        dst.animTime = src.animTime;
      }
      dst.comboStep = src.comboStep;
      dst.guarding = src.guarding;
      dst.staggerTimer = src.staggerTimer;
      dst.hitFlashTimer = src.hitFlashTimer;
      dst.mathBreakCooldown = src.mathBreakCooldown;
      dst.roundsWon = src.roundsWon;
      dst.aiIntentLabel = src.aiIntentLabel;
      dst.aiNextPlanLabel = src.aiNextPlanLabel;
      dst.totalDamageDealt = src.totalDamageDealt;
      dst.correctMathCount = src.correctMathCount;
      dst.fastCritCount = src.fastCritCount;
      dst.wrongMathCount = src.wrongMathCount;
      dst.totalMathResponseSec = src.totalMathResponseSec ?? 0;
      dst.answeredMathCount = src.answeredMathCount ?? 0;
    }

    this.projectiles = snap.projectiles.map((p) => ({ ...p }));
    this.cutIn = snap.cutIn
      ? {
          active: true,
          playerIndex: snap.cutIn.playerIndex,
          character: ROSTER_MAP[snap.cutIn.charId],
          skillName: snap.cutIn.skillName,
          skillSubtitle: snap.cutIn.skillSubtitle,
          tier: snap.cutIn.tier,
          isCrit: snap.cutIn.isCrit,
          timer: snap.cutIn.timer,
          duration: snap.cutIn.duration,
        }
      : null;

    for (const ev of snap.events) {
      if (ev.type === 'floatingText') {
        this.floatingTexts.push({
          id: this.nextTextId++,
          x: ev.x,
          y: ev.y,
          vy: 56,
          text: ev.text,
          subtext: ev.subtext,
          color: ev.color,
          scale: ev.scale,
          life: 1.65,
          maxLife: 1.65,
        });
      } else {
        onEvent(ev);
      }
    }
  }

  public stepVisuals(dt: number): void {
    this.globalTime += dt;
    const animScale = this.combatState === 'MATH_BREAK' ? 0.18 : 1.0;

    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 24);
    }

    this.cameraX += (this.targetCameraX - this.cameraX) * Math.min(1, dt * 14);
    this.cameraZoom += (this.targetCameraZoom - this.cameraZoom) * Math.min(1, dt * 12);

    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      const tgt = this.targetPos[i];
      const blend = Math.min(1, dt * 20);
      f.x += (tgt.x - f.x) * blend;
      f.y += (tgt.y - f.y) * blend;
      f.animTime += dt * animScale;

      if (
        (f.animState === 'DASH' || f.animState === 'SKILL_T1' || f.animState === 'ULTI_T2') &&
        Math.random() < 0.45
      ) {
        f.afterimages.push({
          x: f.x,
          y: f.y,
          facing: f.facing,
          alpha: 0.68,
          tint: f.config.auraColor,
        });
      }
      for (let j = f.afterimages.length - 1; j >= 0; j--) {
        f.afterimages[j].alpha -= dt * 2.0;
        if (f.afterimages[j].alpha <= 0) f.afterimages.splice(j, 1);
      }
    }

    // Smooth projectile extrapolation between 20Hz ticks
    for (const pr of this.projectiles) {
      pr.x += pr.vx * dt * animScale;
      pr.y += pr.vy * dt * animScale;
    }

    if (this.cutIn) {
      this.cutIn.timer = Math.max(0, this.cutIn.timer - dt);
      if (this.cutIn.timer <= 0) this.cutIn = null;
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      ft.y += ft.vy * dt;
      ft.vy *= Math.pow(0.2, dt);
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }
}
