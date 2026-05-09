import { getIO } from './socket';

export function emit(room: string, event: string, payload: unknown): void {
  const io = getIO();
  if (!io) return;
  io.to(room).emit(event, payload);
}
