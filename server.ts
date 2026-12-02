import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  loadDatabaseFromSqlite,
  resetDatabaseToSeed,
  saveDatabaseToSqlite,
} from './db/sqlite';
import type { AppDatabase } from './src/types/trip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Initialize SQLite database and seed/migrate on startup
  loadDatabaseFromSqlite();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'sqlite' });
  });

  app.get('/api/data', (_req, res) => {
    try {
      const data = loadDatabaseFromSqlite();
      res.json(data);
    } catch (error) {
      console.error('SQLite load error:', error);
      res.status(500).json({ error: '데이터베이스를 불러오지 못했습니다.' });
    }
  });

  app.put('/api/data', (req, res) => {
    const payload = req.body as AppDatabase;
    if (
      !payload ||
      !Array.isArray(payload.teamMembers) ||
      !Array.isArray(payload.vendors) ||
      !Array.isArray(payload.projects) ||
      !Array.isArray(payload.assignments)
    ) {
      res.status(400).json({ error: '잘못된 데이터 형식입니다.' });
      return;
    }
    try {
      const saved = saveDatabaseToSqlite(payload);
      res.json(saved);
    } catch (error) {
      console.error('SQLite save error:', error);
      res.status(500).json({ error: '데이터베이스 저장에 실패했습니다.' });
    }
  });

  app.post('/api/reset', (_req, res) => {
    try {
      const saved = resetDatabaseToSeed();
      res.json(saved);
    } catch (error) {
      console.error('SQLite reset error:', error);
      res.status(500).json({ error: '데이터베이스 초기화에 실패했습니다.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
