import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { GameRoom } from './GameRoom';
import type { ClientTransport } from './transport';

interface ClientBinding {
  room: GameRoom;
  slot: 0 | 1;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private bindings = new Map<ClientTransport, ClientBinding>();

  public get stats() {
    let players = 0;
    for (const r of this.rooms.values()) players += r.playerCount;
    return { rooms: this.rooms.size, players };
  }

  public handleMessage(client: ClientTransport, raw: string): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(client, { type: 'ERROR', code: 'BAD_JSON', message: 'Dữ liệu gói tin không hợp lệ.' });
      return;
    }

    if (msg.type === 'PING') {
      const now = Date.now();
      const binding = this.bindings.get(client);
      const rttEstimate = binding ? binding.room.seats[binding.slot]?.rttMs ?? 0 : 0;
      this.send(client, { type: 'PONG', clientTime: msg.clientTime, serverTime: now, rttMs: rttEstimate });
      return;
    }

    switch (msg.type) {
      case 'CREATE_ROOM': {
        this.detachClient(client);
        const code = this.generateRoomCode();
        const room = new GameRoom(code, msg.arenaId, msg.roundsToWin, false);
        const slot = room.addPlayer(client, msg.playerName, msg.charId);
        if (slot !== null) {
          this.rooms.set(code, room);
          this.bindings.set(client, { room, slot });
        }
        break;
      }

      case 'JOIN_ROOM': {
        this.detachClient(client);
        const code = (msg.roomCode || '').trim().toUpperCase();
        const room = this.rooms.get(code);
        if (!room) {
          this.send(client, { type: 'ERROR', code: 'ROOM_NOT_FOUND', message: `Không tìm thấy phòng "${code}".` });
          return;
        }
        if (room.isFull() || room.status !== 'WAITING') {
          this.send(client, { type: 'ERROR', code: 'ROOM_FULL', message: `Phòng "${code}" đã đầy hoặc đang thi đấu.` });
          return;
        }
        const slot = room.addPlayer(client, msg.playerName, msg.charId);
        if (slot !== null) {
          this.bindings.set(client, { room, slot });
        }
        break;
      }

      case 'QUICK_MATCH': {
        this.detachClient(client);
        // Find an open waiting quick-match room first
        let targetRoom: GameRoom | null = null;
        for (const r of this.rooms.values()) {
          if (r.isQuickMatch && r.status === 'WAITING' && !r.isFull() && r.playerCount === 1) {
            targetRoom = r;
            break;
          }
        }
        if (!targetRoom) {
          const code = this.generateRoomCode();
          targetRoom = new GameRoom(code, msg.arenaId, msg.roundsToWin, true);
          this.rooms.set(code, targetRoom);
        }
        const slot = targetRoom.addPlayer(client, msg.playerName, msg.charId);
        if (slot !== null) {
          this.bindings.set(client, { room: targetRoom, slot });
        }
        break;
      }

      case 'UPDATE_LOADOUT': {
        const b = this.bindings.get(client);
        if (!b) return;
        const actualSlot = this.findCurrentSlot(b.room, client);
        if (actualSlot === null) return;
        b.slot = actualSlot;
        b.room.updateLoadout(actualSlot, msg);
        break;
      }

      case 'MATH_ANSWER': {
        const b = this.bindings.get(client);
        if (!b) return;
        const actualSlot = this.findCurrentSlot(b.room, client);
        if (actualSlot === null) return;
        b.room.handleMathAnswer(actualSlot, msg.questionId, msg.choiceKey);
        break;
      }

      case 'MATH_CANCEL': {
        const b = this.bindings.get(client);
        if (!b) return;
        const actualSlot = this.findCurrentSlot(b.room, client);
        if (actualSlot === null) return;
        b.room.handleMathCancel(actualSlot, msg.questionId);
        break;
      }

      case 'REQUEST_REMATCH': {
        const b = this.bindings.get(client);
        if (!b) return;
        const actualSlot = this.findCurrentSlot(b.room, client);
        if (actualSlot === null) return;
        b.room.handleRematchRequest(actualSlot);
        break;
      }

      case 'LEAVE_ROOM': {
        this.detachClient(client);
        break;
      }
    }
  }

  public recordClientRtt(client: ClientTransport, rttMs: number): void {
    const b = this.bindings.get(client);
    if (!b) return;
    const slot = this.findCurrentSlot(b.room, client);
    if (slot !== null) b.room.updateRtt(slot, rttMs);
  }

  public handleDisconnect(client: ClientTransport): void {
    this.detachClient(client);
  }

  private detachClient(client: ClientTransport): void {
    const b = this.bindings.get(client);
    if (!b) return;
    this.bindings.delete(client);

    const slot = this.findCurrentSlot(b.room, client);
    if (slot !== null) {
      b.room.removePlayer(slot);
    }

    if (b.room.playerCount === 0) {
      b.room.stopLoop();
      this.rooms.delete(b.room.roomCode);
    }
  }

  private findCurrentSlot(room: GameRoom, client: ClientTransport): 0 | 1 | null {
    if (room.seats[0]?.transport === client) return 0;
    if (room.seats[1]?.transport === client) return 1;
    return null;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = 'TC';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `TC${Date.now().toString().slice(-4)}`;
  }

  private send(client: ClientTransport, msg: ServerMessage): void {
    if (client.isOpen) {
      client.send(JSON.stringify(msg));
    }
  }
}
