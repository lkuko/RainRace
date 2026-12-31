import type { Server } from 'node:http';

export function createRainRaceServer(options?: {
  port?: number;
  host?: string;
  staticDir?: string | null;
}): {
  server: Server;
  rooms: Map<string, unknown>;
  listen(): Promise<{ address: string; port: number }>;
  close(): Promise<void>;
};
