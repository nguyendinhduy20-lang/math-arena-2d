/**
 * Transport-agnostic player connection interface.
 * Allows Native WebSocket (/ws), HTTP SSE (/api/stream), and HTTP Poll (/api/poll)
 * clients to play seamlessly in the exact same authoritative GameRoom!
 */
export interface ClientTransport {
  readonly id: string;
  readonly isOpen: boolean;
  send(data: string): void;
}
