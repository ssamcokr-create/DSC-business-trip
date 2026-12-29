import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  claimInitialPassword,
  getAuthConfig,
  getBackupSnapshot,
  isDatabaseUserModified,
  isValidAuthBackup,
  loadDatabaseFromSqlite,
  recoverDatabaseSnapshot,
  resetDatabaseToSeed,
  restoreAuthBackup,
  saveDatabaseToSqlite,
  updateAccessPassword,
} from './db/sqlite';
import {
  fetchExternalBackupSnapshot,
  isExternalBackupConfigured,
  scheduleExternalBackupSync,
} from './db/externalBackup';
import type { AppDatabase } from './src/types/trip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 10;

const TOKEN_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface RateLimitEntry {
  failures: number;
  resetAt: number;
}

const loginAttemptsByIp = new Map<string, RateLimitEntry>();

function getEnvPasscode(): string {
  return process.env.APP_ACCESS_PASSCODE?.trim() || '';
}

function hashPassword(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

function verifyStoredPassword(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyEnvPasscode(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function createSessionToken(tokenVersion: number): string {
  const payload = {
    ver: tokenVersion,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

function verifySessionToken(token: string | null): boolean {
  if (!token) return false;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;

  const encodedPayload = token.slice(0, dotIdx);
  const signature = token.slice(dotIdx + 1);
  if (!encodedPayload || !signature) return false;

  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      ver?: number;
      exp?: number;
    };
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return false;
    }
    const { tokenVersion } = getAuthConfig();
    if (parsed.ver !== tokenVersion) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    loginAttemptsByIp.delete(ip);
    return false;
  }
  return entry.failures >= RATE_LIMIT_MAX_FAILURES;
}

function recordLoginFailure(ip: string) {
  const now = Date.now();
  const existing = loginAttemptsByIp.get(ip);
  if (!existing || existing.resetAt <= now) {
    loginAttemptsByIp.set(ip, { failures: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    existing.failures += 1;
  }
}

function clearLoginFailures(ip: string) {
  loginAttemptsByIp.delete(ip);
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!verifySessionToken(token)) {
    res.status(401).json({ error: '접속 인증이 필요하거나 만료되었습니다.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Initialize SQLite database and seed/migrate on startup
  loadDatabaseFromSqlite();

  if (!isDatabaseUserModified() && isExternalBackupConfigured()) {
    const externalSnapshot = await fetchExternalBackupSnapshot();
    if (externalSnapshot) {
      const recovered = recoverDatabaseSnapshot(
        externalSnapshot,
        externalSnapshot.authBackup ?? null,
        { allowWhenPasswordConfigured: true, onlyIfSeedState: true }
      );
      if (recovered) {
        console.log('Restored SQLite database from external backup snapshot.');
      }
    }
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'sqlite' });
  });

  app.get('/api/auth/status', (req, res) => {
    const envOverride = Boolean(getEnvPasscode());
    const authConfig = getAuthConfig();
    const configured = envOverride || authConfig.hasStoredPassword;
    const authenticated = configured && verifySessionToken(extractBearerToken(req));
    res.json({
      configured,
      envOverride,
      authenticated,
      isSeedState: !isDatabaseUserModified(),
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const envOverride = Boolean(getEnvPasscode());
    const authConfig = getAuthConfig();
    if (envOverride || authConfig.hasStoredPassword) {
      res.status(409).json({ error: '이미 접속 비밀번호가 설정되어 있습니다.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 4 || password.length > 100) {
      res.status(400).json({ error: '비밀번호는 4자 이상 100자 이하로 입력해 주세요.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const claimed = claimInitialPassword(hash, salt);
    if (!claimed) {
      res.status(409).json({ error: '이미 접속 비밀번호가 설정되어 있습니다.' });
      return;
    }

    scheduleExternalBackupSync();
    const token = createSessionToken(1);
    res.status(201).json({
      token,
      configured: true,
      envOverride: false,
      authBackup: { passwordHash: hash, passwordSalt: salt, tokenVersion: 1 },
    });
  });

  app.post('/api/auth/recover', (req, res) => {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      res.status(429).json({
        error: '복원 시도가 너무 많습니다. 5분 후 다시 시도해 주세요.',
      });
      return;
    }

    const envOverride = Boolean(getEnvPasscode());
    const authConfig = getAuthConfig();
    if (envOverride || authConfig.hasStoredPassword) {
      res.status(409).json({ error: '이미 접속 비밀번호가 설정되어 있습니다.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 4 || password.length > 100) {
      res.status(400).json({ error: '유효한 비밀번호를 입력해 주세요.' });
      return;
    }

    const snapshot = req.body?.snapshot as AppDatabase | undefined;
    if (
      !snapshot ||
      !Array.isArray(snapshot.teamMembers) ||
      !Array.isArray(snapshot.vendors) ||
      !Array.isArray(snapshot.projects) ||
      !Array.isArray(snapshot.assignments) ||
      !isValidAuthBackup(snapshot.authBackup)
    ) {
      res.status(400).json({ error: '복원할 백업 데이터 형식이 올바르지 않습니다.' });
      return;
    }

    const passwordMatches = verifyStoredPassword(
      password,
      snapshot.authBackup.passwordSalt,
      snapshot.authBackup.passwordHash
    );
    if (!passwordMatches) {
      recordLoginFailure(ip);
      res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
      return;
    }

    const recovered = recoverDatabaseSnapshot(snapshot, snapshot.authBackup);
    if (!recovered) {
      res.status(409).json({ error: '이미 접속 비밀번호가 설정되어 있습니다.' });
      return;
    }

    clearLoginFailures(ip);
    scheduleExternalBackupSync();
    const token = createSessionToken(recovered.tokenVersion);
    res.status(201).json({
      token,
      configured: true,
      envOverride: false,
      authBackup: {
        passwordHash: snapshot.authBackup.passwordHash,
        passwordSalt: snapshot.authBackup.passwordSalt,
        tokenVersion: recovered.tokenVersion,
      },
      recoveredData: recovered.saved,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      res.status(429).json({
        error: '비밀번호 입력 시도가 너무 많습니다. 5분 후 다시 시도해 주세요.',
      });
      return;
    }

    const envPasscode = getEnvPasscode();
    const authConfig = getAuthConfig();
    const configured = Boolean(envPasscode) || authConfig.hasStoredPassword;
    if (!configured) {
      res.status(400).json({ error: '먼저 접속 비밀번호를 설정해 주세요.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: '비밀번호를 입력해 주세요.' });
      return;
    }

    const isValid = envPasscode
      ? verifyEnvPasscode(password, envPasscode)
      : Boolean(
          authConfig.passwordHash &&
            authConfig.passwordSalt &&
            verifyStoredPassword(password, authConfig.passwordSalt, authConfig.passwordHash)
        );

    if (!isValid) {
      recordLoginFailure(ip);
      res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
      return;
    }

    clearLoginFailures(ip);
    const token = createSessionToken(authConfig.tokenVersion);
    res.json({
      token,
      envOverride: Boolean(envPasscode),
      ...(!envPasscode && authConfig.passwordHash && authConfig.passwordSalt
        ? {
            authBackup: {
              passwordHash: authConfig.passwordHash,
              passwordSalt: authConfig.passwordSalt,
              tokenVersion: authConfig.tokenVersion,
            },
          }
        : {}),
    });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    if (getEnvPasscode()) {
      res.status(400).json({
        error: '서버 비밀키(APP_ACCESS_PASSCODE)가 설정되어 있어 앱에서 변경할 수 없습니다.',
      });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword) {
      res.status(400).json({ error: '현재 비밀번호를 입력해 주세요.' });
      return;
    }
    if (newPassword.length < 4 || newPassword.length > 100) {
      res.status(400).json({ error: '새 비밀번호는 4자 이상 100자 이하로 입력해 주세요.' });
      return;
    }

    const authConfig = getAuthConfig();
    if (
      !authConfig.hasStoredPassword ||
      !authConfig.passwordHash ||
      !authConfig.passwordSalt ||
      !verifyStoredPassword(currentPassword, authConfig.passwordSalt, authConfig.passwordHash)
    ) {
      res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.' });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    const nextVersion = updateAccessPassword(hash, salt);
    scheduleExternalBackupSync();
    const token = createSessionToken(nextVersion);
    res.json({
      token,
      authBackup: { passwordHash: hash, passwordSalt: salt, tokenVersion: nextVersion },
    });
  });

  app.get('/api/data', requireAuth, (_req, res) => {
    try {
      const data = loadDatabaseFromSqlite();
      res.json({
        ...data,
        isSeedState: !isDatabaseUserModified(),
      });
    } catch (error) {
      console.error('SQLite load error:', error);
      res.status(500).json({ error: '데이터베이스를 불러오지 못했습니다.' });
    }
  });

  app.put('/api/data', requireAuth, (req, res) => {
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
      scheduleExternalBackupSync();
      res.json(saved);
    } catch (error) {
      console.error('SQLite save error:', error);
      res.status(500).json({ error: '데이터베이스 저장에 실패했습니다.' });
    }
  });

  app.post('/api/reset', requireAuth, (_req, res) => {
    try {
      const saved = resetDatabaseToSeed();
      scheduleExternalBackupSync();
      res.json(saved);
    } catch (error) {
      console.error('SQLite reset error:', error);
      res.status(500).json({ error: '데이터베이스 초기화에 실패했습니다.' });
    }
  });

  app.get('/api/backup/download', requireAuth, (_req, res) => {
    try {
      const data = getBackupSnapshot();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="dsc-trips-backup-${new Date().toISOString().slice(0, 10)}.json"`
      );
      res.json(data);
    } catch (error) {
      console.error('Backup download error:', error);
      res.status(500).json({ error: '백업 파일을 생성하지 못했습니다.' });
    }
  });

  app.post('/api/backup/upload', requireAuth, (req, res) => {
    const payload = req.body as AppDatabase;
    if (
      !payload ||
      !Array.isArray(payload.teamMembers) ||
      !Array.isArray(payload.vendors) ||
      !Array.isArray(payload.projects) ||
      !Array.isArray(payload.assignments)
    ) {
      res.status(400).json({ error: '올바른 백업 JSON 파일 형식이 아닙니다.' });
      return;
    }

    if (payload.authBackup !== undefined && !isValidAuthBackup(payload.authBackup)) {
      res.status(400).json({ error: '백업 파일의 암호화된 비밀번호 형식이 올바르지 않습니다.' });
      return;
    }

    try {
      const saved = saveDatabaseToSqlite(payload);
      let refreshedToken: string | undefined;
      let authRestored = false;

      if (payload.authBackup && !getEnvPasscode()) {
        const nextVersion = restoreAuthBackup(
          payload.authBackup.passwordHash,
          payload.authBackup.passwordSalt,
          payload.authBackup.tokenVersion
        );
        refreshedToken = createSessionToken(nextVersion);
        authRestored = true;
      }

      scheduleExternalBackupSync();
      res.json({
        ...saved,
        ...(refreshedToken ? { refreshedToken } : {}),
        authRestored,
      });
    } catch (error) {
      console.error('Backup upload save error:', error);
      res.status(500).json({ error: '백업 데이터를 데이터베이스에 반영하지 못했습니다.' });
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
