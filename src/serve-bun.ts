import type { Hono } from 'hono';
import { wsHandler, setWsServer } from './ws';

export function serveBun(app: Hono) {
  const port = parseInt(process.env.PORT || '3738');

  const server = Bun.serve({
    port,
    fetch(req: Request, server: any) {
      if (server.upgrade(req)) {
        return;
      }
      return app.fetch(req);
    },
    websocket: {
      open: (ws: any) => wsHandler.open(ws),
      message: (ws: any, raw: any) => wsHandler.message(ws, raw),
      close: (ws: any) => wsHandler.close(ws),
    },
  });

  setWsServer(server);

  console.log(`Hub server running at http://0.0.0.0:${port}`);
  console.log(`WebSocket available at ws://0.0.0.0:${port}`);

  return server;
}
