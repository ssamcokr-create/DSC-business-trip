import crypto from 'crypto';
import net from 'net';
import { getBackupSnapshot, isValidAuthBackup } from './sqlite';
import type { AppDatabase } from '../src/types/trip';

export type ExternalBackupProvider = 'gist' | 'gcs' | 'http';

interface BackupConfig {
  provider: ExternalBackupProvider;
  gistId?: string;
  githubToken?: string;
  gistFilename?: string;
  gcsBucket?: string;
  gcsObject?: string;
  gcsAccessToken?: string;
  gcsServiceAccountJson?: string;
  httpUrl?: string;
  httpToken?: string;
  httpMethod?: 'PUT' | 'POST';
}

interface CachedAccessToken {
  token: string;
  expiresAt: number;
}

let cachedGcsToken: CachedAccessToken | null = null;
let syncInFlight: Promise<void> | null = null;
let syncPending = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrDisallowedHost(lower.slice(7));
    }
  }

  return false;
}

function parseSafeExternalUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (isPrivateOrDisallowedHost(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getBackupConfig(): BackupConfig | null {
  const explicitProvider = process.env.EXTERNAL_BACKUP_PROVIDER?.trim().toLowerCase();
  const gcsBucket = process.env.GCS_BACKUP_BUCKET?.trim() || '';
  const gistId = process.env.GITHUB_GIST_ID?.trim() || '';
  const githubToken = process.env.GITHUB_TOKEN?.trim() || '';
  const httpUrl = process.env.EXTERNAL_BACKUP_URL?.trim() || '';

  const useGcs =
    explicitProvider === 'gcs' ||
    (!explicitProvider && Boolean(gcsBucket));
  if (useGcs && gcsBucket && /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/i.test(gcsBucket)) {
    const rawObject = process.env.GCS_BACKUP_OBJECT?.trim() || 'dsc-trips-backup.json';
    const gcsObject = rawObject.replace(/^\/+/, '') || 'dsc-trips-backup.json';
    return {
      provider: 'gcs',
      gcsBucket,
      gcsObject,
      gcsAccessToken: process.env.GCS_ACCESS_TOKEN?.trim() || '',
      gcsServiceAccountJson: process.env.GCS_SERVICE_ACCOUNT_JSON?.trim() || '',
    };
  }

  const useGist =
    explicitProvider === 'gist' ||
    (!explicitProvider && Boolean(gistId && githubToken));
  if (useGist && gistId && githubToken && /^[a-zA-Z0-9_-]+$/.test(gistId)) {
    const gistFilename =
      process.env.GITHUB_GIST_FILENAME?.trim() || 'dsc-trips-backup.json';
    return {
      provider: 'gist',
      gistId,
      githubToken,
      gistFilename,
    };
  }

  const useHttp =
    explicitProvider === 'http' ||
    (!explicitProvider && Boolean(httpUrl));
  if (useHttp && httpUrl) {
    const validUrl = parseSafeExternalUrl(httpUrl);
    if (!validUrl) {
      console.warn('External HTTP backup URL rejected due to invalid or restricted host.');
      return null;
    }
    const methodEnv = process.env.EXTERNAL_BACKUP_METHOD?.trim().toUpperCase();
    return {
      provider: 'http',
      httpUrl: validUrl.toString(),
      httpToken: process.env.EXTERNAL_BACKUP_TOKEN?.trim() || '',
      httpMethod: methodEnv === 'POST' ? 'POST' : 'PUT',
    };
  }

  return null;
}

export function isValidAppDatabaseSnapshot(raw: unknown): raw is AppDatabase {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<AppDatabase>;
  if (
    !Array.isArray(candidate.teamMembers) ||
    !Array.isArray(candidate.vendors) ||
    !Array.isArray(candidate.projects) ||
    !Array.isArray(candidate.assignments)
  ) {
    return false;
  }
  if (candidate.authBackup !== undefined && !isValidAuthBackup(candidate.authBackup)) {
    return false;
  }
  return true;
}

async function getGcsAccessToken(config: BackupConfig): Promise<string | null> {
  if (config.gcsAccessToken) {
    return config.gcsAccessToken;
  }

  const now = Date.now();
  if (cachedGcsToken && cachedGcsToken.expiresAt - 60_000 > now) {
    return cachedGcsToken.token;
  }

  if (config.gcsServiceAccountJson) {
    let rawJson = config.gcsServiceAccountJson;
    if (!rawJson.startsWith('{')) {
      try {
        rawJson = Buffer.from(rawJson, 'base64').toString('utf8');
      } catch {
        return null;
      }
    }
    try {
      const sa = JSON.parse(rawJson) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!sa.client_email || !sa.private_key) return null;

      const tokenEndpoint = sa.token_uri || 'https://oauth2.googleapis.com/token';
      const parsedTokenEndpoint = parseSafeExternalUrl(tokenEndpoint);
      if (!parsedTokenEndpoint) return null;

      const iat = Math.floor(now / 1000);
      const exp = iat + 3600;
      const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString(
        'base64url'
      );
      const claimB64 = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope: 'https://www.googleapis.com/auth/devstorage.read_write',
          aud: parsedTokenEndpoint.toString(),
          iat,
          exp,
        })
      ).toString('base64url');
      const unsigned = `${headerB64}.${claimB64}`;
      const signature = crypto
        .createSign('RSA-SHA256')
        .update(unsigned)
        .sign(sa.private_key, 'base64url');
      const assertion = `${unsigned}.${signature}`;

      const res = await fetch(parsedTokenEndpoint.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!body.access_token) return null;
      cachedGcsToken = {
        token: body.access_token,
        expiresAt: now + (Number(body.expires_in) || 3600) * 1000,
      };
      return body.access_token;
    } catch {
      return null;
    }
  }

  // Fallback to Cloud Run / GCE Metadata Server default service account
  try {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(2000),
      }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) return null;
    cachedGcsToken = {
      token: body.access_token,
      expiresAt: now + (Number(body.expires_in) || 3600) * 1000,
    };
    return body.access_token;
  } catch {
    return null;
  }
}

async function fetchFromGist(config: BackupConfig): Promise<AppDatabase | null> {
  const gistId = config.gistId!;
  const token = config.githubToken!;
  const filename = config.gistFilename!;

  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dsc-overseas-trip-scheduler',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(4000),
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitHub Gist fetch failed (${res.status})`);
  }

  const gist = (await res.json()) as {
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files?.[filename];
  if (!file) return null;

  let rawText = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawUrl = parseSafeExternalUrl(file.raw_url);
    if (rawUrl && rawUrl.hostname === 'gist.githubusercontent.com') {
      const rawRes = await fetch(rawUrl.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': 'dsc-overseas-trip-scheduler',
        },
        signal: AbortSignal.timeout(4000),
      });
      if (rawRes.ok) {
        rawText = await rawRes.text();
      }
    }
  }

  if (!rawText.trim()) return null;
  const parsed = JSON.parse(rawText) as unknown;
  return isValidAppDatabaseSnapshot(parsed) ? parsed : null;
}

async function pushToGist(config: BackupConfig, snapshot: AppDatabase): Promise<void> {
  const gistId = config.gistId!;
  const token = config.githubToken!;
  const filename = config.gistFilename!;

  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'dsc-overseas-trip-scheduler',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({
      files: {
        [filename]: {
          content: JSON.stringify(snapshot, null, 2),
        },
      },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`GitHub Gist backup save failed (${res.status})`);
  }
}

async function fetchFromGcs(config: BackupConfig): Promise<AppDatabase | null> {
  const token = await getGcsAccessToken(config);
  if (!token) return null;

  const bucket = encodeURIComponent(config.gcsBucket!);
  const objectName = encodeURIComponent(config.gcsObject!);
  const res = await fetch(
    `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${objectName}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
    }
  );

  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GCS fetch failed (${res.status})`);
  }

  const parsed = (await res.json()) as unknown;
  return isValidAppDatabaseSnapshot(parsed) ? parsed : null;
}

async function pushToGcs(config: BackupConfig, snapshot: AppDatabase): Promise<void> {
  const token = await getGcsAccessToken(config);
  if (!token) {
    throw new Error('GCS access token unavailable');
  }

  const bucket = encodeURIComponent(config.gcsBucket!);
  const objectName = encodeURIComponent(config.gcsObject!);
  const res = await fetch(
    `https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${objectName}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(snapshot, null, 2),
      signal: AbortSignal.timeout(8000),
    }
  );

  if (!res.ok) {
    throw new Error(`GCS backup save failed (${res.status})`);
  }
}

async function fetchFromHttp(config: BackupConfig): Promise<AppDatabase | null> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (config.httpToken) {
    headers.Authorization = `Bearer ${config.httpToken}`;
  }

  const res = await fetch(config.httpUrl!, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(4000),
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`External HTTP fetch failed (${res.status})`);
  }

  const parsed = (await res.json()) as unknown;
  return isValidAppDatabaseSnapshot(parsed) ? parsed : null;
}

async function pushToHttp(config: BackupConfig, snapshot: AppDatabase): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (config.httpToken) {
    headers.Authorization = `Bearer ${config.httpToken}`;
  }

  const res = await fetch(config.httpUrl!, {
    method: config.httpMethod || 'PUT',
    headers,
    body: JSON.stringify(snapshot, null, 2),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`External HTTP backup save failed (${res.status})`);
  }
}

export function isExternalBackupConfigured(): boolean {
  return getBackupConfig() !== null;
}

export async function fetchExternalBackupSnapshot(): Promise<AppDatabase | null> {
  const config = getBackupConfig();
  if (!config) return null;

  try {
    if (config.provider === 'gist') return await fetchFromGist(config);
    if (config.provider === 'gcs') return await fetchFromGcs(config);
    return await fetchFromHttp(config);
  } catch (error) {
    console.warn('External backup fetch skipped:', error);
    return null;
  }
}

async function runExternalBackupUpload(): Promise<void> {
  const config = getBackupConfig();
  if (!config) return;

  const snapshot = getBackupSnapshot();
  if (config.provider === 'gist') {
    await pushToGist(config, snapshot);
  } else if (config.provider === 'gcs') {
    await pushToGcs(config, snapshot);
  } else {
    await pushToHttp(config, snapshot);
  }
}

function drainSyncQueue() {
  if (syncInFlight) {
    syncPending = true;
    return;
  }

  syncInFlight = runExternalBackupUpload()
    .catch((error) => {
      console.warn('External backup async upload warning:', error);
    })
    .finally(() => {
      syncInFlight = null;
      if (syncPending) {
        syncPending = false;
        drainSyncQueue();
      }
    });
}

export function scheduleExternalBackupSync(delayMs = 400): void {
  if (!getBackupConfig()) return;

  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    drainSyncQueue();
  }, delayMs);
}
