import { fileURLToPath } from 'node:url';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { CONFIG } from './config.js';
import { closeDb, seedDatabase } from './db.js';
import { handleMcpRequest } from './mcp.js';
import { apiRouter } from './routes/api.js';
import { clearAllOrderTimers, resumeActiveOrderSimulators } from './simulator.js';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: CONFIG.corsOrigin === '*' ? true : CONFIG.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Accept'],
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );

  app.use(express.json({ limit: '1mb' }));

  // Mount Twiggy Remote MCP Server (Streamable HTTP, per-user Bearer token)
  app.all('/mcp', handleMcpRequest);

  // Mount Twiggy Commerce API + Genie Chat API + Required /api/eval/token
  app.use('/api', apiRouter);

  // Serve built React frontend in production
  if (fs.existsSync(CONFIG.webDistDir)) {
    app.use(express.static(CONFIG.webDistDir));
    app.get('/{*splat}', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      res.sendFile(path.join(CONFIG.webDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Twiggy Genie API & MCP Server',
        health: '/api/health',
        mcp: '/mcp',
        eval_token: 'POST /api/eval/token',
      });
    });
  }

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const stats = seedDatabase(false);
  console.log(
    `[Twiggy] Seed ready: ${stats.restaurantsSeeded} restaurants, ${stats.dishesSeeded} dishes, ${stats.injectionsFlagged} prompt-injections sanitized`
  );
  resumeActiveOrderSimulators();

  const app = createApp();
  const server = app.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(`[Twiggy] Server listening on http://localhost:${CONFIG.port}`);
    console.log(`[Twiggy] MCP endpoint (Streamable HTTP): http://localhost:${CONFIG.port}/mcp`);
    console.log(`[Twiggy] Eval token endpoint: POST http://localhost:${CONFIG.port}/api/eval/token`);
  });

  const shutdown = () => {
    clearAllOrderTimers();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

