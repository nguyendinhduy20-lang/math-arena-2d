import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ChoiceKey } from '../src/engine/types';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { createGameServer } from './index';

interface TestClient {
  ws: WebSocket;
  inbox: ServerMessage[];
  send: (msg: ClientMessage) => void;
  waitFor: <T extends ServerMessage['type']>(
    type: T,
    predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs?: number
  ) => Promise<Extract<ServerMessage, { type: T }>>;
  close: () => Promise<void>;
}

function createTestClient(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox: ServerMessage[] = [];
    const waiters: Array<(msg: ServerMessage) => void> = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString('utf8')) as ServerMessage;
      inbox.push(msg);
      for (const fn of [...waiters]) fn(msg);
    });

    ws.once('open', () => {
      const client: TestClient = {
        ws,
        inbox,
        send: (msg) => ws.send(JSON.stringify(msg)),
        waitFor: <T extends ServerMessage['type']>(
          type: T,
          predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
          timeoutMs = 8000
        ) => {
          return new Promise<Extract<ServerMessage, { type: T }>>((res, rej) => {
            const check = (m: ServerMessage): m is Extract<ServerMessage, { type: T }> =>
              m.type === type && (!predicate || predicate(m as Extract<ServerMessage, { type: T }>));

            const existingIdx = inbox.findIndex(check);
            if (existingIdx >= 0) {
              const found = inbox.splice(existingIdx, 1)[0] as Extract<ServerMessage, { type: T }>;
              res(found);
              return;
            }

            const timer = setTimeout(() => {
              const i = waiters.indexOf(onMsg);
              if (i >= 0) waiters.splice(i, 1);
              rej(new Error(`Timed out waiting for ${type} after ${timeoutMs}ms`));
            }, timeoutMs);

            const onMsg = (m: ServerMessage) => {
              if (!check(m)) return;
              clearTimeout(timer);
              const i = waiters.indexOf(onMsg);
              if (i >= 0) waiters.splice(i, 1);
              const idx = inbox.indexOf(m);
              if (idx >= 0) inbox.splice(idx, 1);
              res(m);
            };
            waiters.push(onMsg);
          });
        },
        close: () =>
          new Promise<void>((res) => {
            if (ws.readyState === WebSocket.CLOSED) {
              res();
              return;
            }
            ws.once('close', () => res());
            ws.close();
          }),
      };
      resolve(client);
    });

    ws.once('error', reject);
  });
}

describe('Online PvP WebSocket Server & Authoritative GameRoom', () => {
  let closeServer: (() => Promise<void>) | null = null;
  const openClients: TestClient[] = [];

  async function bootServer(reconnectGraceMs = 350): Promise<string> {
    const { server, wss } = createGameServer({ reconnectGraceMs });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    closeServer = async () => {
      for (const c of openClients.splice(0)) {
        await c.close();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    return `ws://127.0.0.1:${addr.port}/ws`;
  }

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('supports CREATE_ROOM, JOIN_ROOM, invalid room error, PING/PONG, and QUICK_MATCH pairing', async () => {
    const wsUrl = await bootServer();
    const p1 = await createTestClient(wsUrl);
    const p2 = await createTestClient(wsUrl);
    openClients.push(p1, p2);

    // 1. Ping/Pong RTT measurement
    const t0 = Date.now();
    p1.send({ type: 'PING', clientTime: t0 });
    const pong = await p1.waitFor('PONG');
    expect(pong.clientTime).toBe(t0);
    expect(pong.serverTime).toBeGreaterThanOrEqual(t0 - 5);

    // 2. Joining unknown room returns ROOM_NOT_FOUND
    p2.send({ type: 'JOIN_ROOM', roomCode: 'NOPE99', playerName: 'Khách', charId: 'TQ_LUBO' });
    const errMsg = await p2.waitFor('ERROR');
    expect(errMsg.code).toBe('ROOM_NOT_FOUND');

    // 3. Create room & Join room by code
    p1.send({
      type: 'CREATE_ROOM',
      playerName: 'Duy Host',
      charId: 'OP_ZORO',
      arenaId: 'thousand_sunny_deck',
      roundsToWin: 2,
    });
    const created = await p1.waitFor('ROOM_STATE');
    expect(created.payload.roomCode).toMatch(/^TC[A-Z0-9]{4}$/);
    expect(created.payload.yourSlot).toBe(0);
    expect(created.payload.players[0]?.name).toBe('Duy Host');
    expect(created.payload.players[1]).toBeNull();

    p2.send({
      type: 'JOIN_ROOM',
      roomCode: created.payload.roomCode,
      playerName: 'Đối Thủ',
      charId: 'NR_SASUKE',
    });
    const p2State = await p2.waitFor('ROOM_STATE');
    expect(p2State.payload.yourSlot).toBe(1);
    expect(p2State.payload.players[1]?.charId).toBe('NR_SASUKE');

    // 4. Quick Match pairing between two fresh clients
    const q1 = await createTestClient(wsUrl);
    const q2 = await createTestClient(wsUrl);
    openClients.push(q1, q2);

    q1.send({
      type: 'QUICK_MATCH',
      playerName: 'Nhanh 1',
      charId: 'OP_LUFFY',
      arenaId: 'chunin_exams_arena',
      roundsToWin: 1,
    });
    const q1Room = await q1.waitFor('ROOM_STATE');

    q2.send({
      type: 'QUICK_MATCH',
      playerName: 'Nhanh 2',
      charId: 'NR_NARUTO',
      arenaId: 'chunin_exams_arena',
      roundsToWin: 1,
    });
    const q2Room = await q2.waitFor('ROOM_STATE');
    expect(q2Room.payload.roomCode).toBe(q1Room.payload.roomCode);
    expect(q2Room.payload.yourSlot).toBe(1);
  });

  it('runs cheat-proof authoritative match: hides correct_key in MATH_PROMPT, rejects wrong slot, resolves valid answer, and notifies on disconnect', async () => {
    const wsUrl = await bootServer();
    const p1 = await createTestClient(wsUrl);
    const p2 = await createTestClient(wsUrl);
    openClients.push(p1, p2);

    p1.send({
      type: 'CREATE_ROOM',
      playerName: 'Alpha',
      charId: 'OP_ZORO',
      arenaId: 'three_kingdoms_courtyard',
      roundsToWin: 1,
    });
    const room1 = await p1.waitFor('ROOM_STATE');

    p2.send({
      type: 'JOIN_ROOM',
      roomCode: room1.payload.roomCode,
      playerName: 'Beta',
      charId: 'TQ_LUBO',
    });
    await p2.waitFor('ROOM_STATE');

    // Both ready -> MATCH_START
    p1.send({ type: 'UPDATE_LOADOUT', ready: true });
    p2.send({ type: 'UPDATE_LOADOUT', ready: true });

    const [start1, start2] = await Promise.all([
      p1.waitFor('MATCH_START'),
      p2.waitFor('MATCH_START'),
    ]);
    expect(start1.p1Name).toBe('Alpha');
    expect(start2.p2Name).toBe('Beta');

    // Verify 20 Hz STATE_SNAPSHOT stream arrives
    const snap = await p1.waitFor('STATE_SNAPSHOT');
    expect(snap.payload.fighters.length).toBe(2);
    expect(snap.payload.fighters[0].hp).toBe(1000);

    // Wait for autonomous AI to trigger the first MATH_PROMPT
    const promptMsg = await p1.waitFor(
      'MATH_PROMPT',
      (m) => m.payload !== null,
      10000
    );
    const prompt = promptMsg.payload!;
    expect(prompt.choices.length).toBe(4);

    // SECURITY CHECK: correct_key MUST NEVER be present on the wire while prompt is open!
    expect('correct_key' in (prompt as unknown as Record<string, unknown>)).toBe(false);

    const responderClient = prompt.responderIndex === 0 ? p1 : p2;
    const wrongClient = prompt.responderIndex === 0 ? p2 : p1;

    // SECURITY CHECK: Opposite player trying to hijack the answer MUST be ignored
    wrongClient.send({
      type: 'MATH_ANSWER',
      questionId: prompt.question_id,
      choiceKey: 'A',
    });
    await new Promise((r) => setTimeout(r, 80));
    const prematureResolve = p1.inbox.find(
      (m) => m.type === 'MATH_RESOLVED' && m.payload.question_id === prompt.question_id
    );
    expect(prematureResolve).toBeUndefined();

    // Legitimate responder submits a choice -> server resolves & reveals correct_key
    const chosenKey: ChoiceKey = prompt.choices[0].key;
    responderClient.send({
      type: 'MATH_ANSWER',
      questionId: prompt.question_id,
      choiceKey: chosenKey,
    });

    const [res1, res2] = await Promise.all([
      p1.waitFor('MATH_RESOLVED', (m) => m.payload.question_id === prompt.question_id),
      p2.waitFor('MATH_RESOLVED', (m) => m.payload.question_id === prompt.question_id),
    ]);
    expect(res1.payload.selectedKey).toBe(chosenKey);
    expect(['A', 'B', 'C', 'D']).toContain(res1.payload.correct_key);
    expect(res2.payload.outcome).toBe(res1.payload.outcome);

    // Disconnect P2 mid-match -> P1 receives OPPONENT_DISCONNECTED cleanly
    await p2.close();
    const dc = await p1.waitFor('OPPONENT_DISCONNECTED');
    expect(dc.message).toContain('Beta');
  }, 15000);

  it('allows a WebSocket player and an HTTP Fallback (/api/session + /api/send + /api/poll) player to battle in the same room', async () => {
    const wsUrl = await bootServer();
    const httpBase = wsUrl.replace(/^ws:/, 'http:').replace(/\/ws$/, '');

    // P1 connects via native WebSocket
    const p1 = await createTestClient(wsUrl);
    openClients.push(p1);
    p1.send({
      type: 'CREATE_ROOM',
      playerName: 'WS_Host',
      charId: 'OP_ZORO',
      arenaId: 'chunin_exams_arena',
      roundsToWin: 1,
    });
    const room1 = await p1.waitFor('ROOM_STATE');

    // P2 connects via HTTP Fallback session (proxy-safe transport)
    const sessRes = await fetch(`${httpBase}/api/session`, { method: 'POST' });
    const { cid } = (await sessRes.json()) as { ok: boolean; cid: string };
    expect(cid).toBeTruthy();

    const sendHttp = async (msg: ClientMessage): Promise<ServerMessage[]> => {
      const r = await fetch(`${httpBase}/api/send?cid=${encodeURIComponent(cid)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      });
      const j = (await r.json()) as { ok: boolean; messages: string[] };
      return j.messages.map((m) => JSON.parse(m) as ServerMessage);
    };

    const joinReplies = await sendHttp({
      type: 'JOIN_ROOM',
      roomCode: room1.payload.roomCode,
      playerName: 'HTTP_Guest',
      charId: 'NR_NARUTO',
    });
    const joinedState = joinReplies.find((m) => m.type === 'ROOM_STATE');
    expect(joinedState?.type).toBe('ROOM_STATE');
    if (joinedState?.type === 'ROOM_STATE') {
      expect(joinedState.payload.yourSlot).toBe(1);
    }

    // Both ready -> MATCH_START delivered over BOTH transports!
    p1.send({ type: 'UPDATE_LOADOUT', ready: true });
    const readyReplies = await sendHttp({ type: 'UPDATE_LOADOUT', ready: true });
    const p1Start = await p1.waitFor('MATCH_START');
    expect(p1Start.p2Name).toBe('HTTP_Guest');

    const p2Start = readyReplies.find((m) => m.type === 'MATCH_START');
    expect(p2Start?.type).toBe('MATCH_START');

    // Verify /api/poll receives live STATE_SNAPSHOT stream
    await new Promise((r) => setTimeout(r, 120));
    const pollRes = await fetch(`${httpBase}/api/poll?cid=${encodeURIComponent(cid)}`);
    const pollJson = (await pollRes.json()) as { ok: boolean; messages: string[] };
    const polledMsgs = pollJson.messages.map((m) => JSON.parse(m) as ServerMessage);
    expect(polledMsgs.some((m) => m.type === 'STATE_SNAPSHOT')).toBe(true);

    // Clean HTTP disconnect triggers OPPONENT_DISCONNECTED for WS host
    await fetch(`${httpBase}/api/disconnect?cid=${encodeURIComponent(cid)}`, { method: 'POST' });
    const dc = await p1.waitFor('OPPONENT_DISCONNECTED');
    expect(dc.message).toContain('HTTP_Guest');
  }, 10000);

  it('survives unexpected WebSocket drop mid-BO3 match via REJOIN_ROOM grace window without kicking opponent', async () => {
    const wsUrl = await bootServer(5000);
    const p1 = await createTestClient(wsUrl);
    const p2 = await createTestClient(wsUrl);
    openClients.push(p1, p2);

    p1.send({
      type: 'CREATE_ROOM',
      playerName: 'Bo3Host',
      charId: 'PET_GINGER_CAT',
      arenaId: 'saigon_yacht_deck',
      roundsToWin: 2,
    });
    const r1 = await p1.waitFor('ROOM_STATE');
    expect(r1.payload.resumeToken).toBeTruthy();

    p2.send({
      type: 'JOIN_ROOM',
      roomCode: r1.payload.roomCode,
      playerName: 'Bo3Guest',
      charId: 'PET_SHIBA_INU',
    });
    const r2 = await p2.waitFor('ROOM_STATE');
    expect(r2.payload.resumeToken).toBeTruthy();

    p1.send({ type: 'UPDATE_LOADOUT', ready: true });
    p2.send({ type: 'UPDATE_LOADOUT', ready: true });
    await Promise.all([p1.waitFor('MATCH_START'), p2.waitFor('MATCH_START')]);

    // Simulate sudden Cloud Run 300s / mobile Wi-Fi drop on P1 mid-BO3 match!
    await p1.close();
    await new Promise((r) => setTimeout(r, 150));

    // Opponent P2 must NOT be kicked out during the grace window
    const prematureDc = p2.inbox.find((m) => m.type === 'OPPONENT_DISCONNECTED');
    expect(prematureDc).toBeUndefined();

    // P1 opens a fresh WebSocket and sends REJOIN_ROOM using its resumeToken
    const p1Rejoined = await createTestClient(wsUrl);
    openClients.push(p1Rejoined);
    p1Rejoined.send({
      type: 'REJOIN_ROOM',
      roomCode: r1.payload.roomCode,
      resumeToken: r1.payload.resumeToken!,
    });

    const resumedRoom = await p1Rejoined.waitFor('ROOM_STATE');
    expect(resumedRoom.payload.roomCode).toBe(r1.payload.roomCode);
    expect(resumedRoom.payload.yourSlot).toBe(0);
    expect(resumedRoom.payload.status).toBe('PLAYING');
    expect(resumedRoom.payload.players[0]?.connected).toBe(true);

    // P1 immediately receives fresh live STATE_SNAPSHOT stream again!
    const resumedSnap = await p1Rejoined.waitFor('STATE_SNAPSHOT');
    expect(resumedSnap.payload.fighters).toHaveLength(2);
    expect(p2.inbox.find((m) => m.type === 'OPPONENT_DISCONNECTED')).toBeUndefined();
  }, 10000);
});
