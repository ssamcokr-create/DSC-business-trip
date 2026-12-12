import type { AppDatabase } from '../types/trip';

const MIRROR_STORAGE_KEY = 'dsc_trips_encrypted_mirror_v1';
const PBKDF2_ITERATIONS = 150_000;

interface EncryptedMirrorEnvelope {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
  updatedAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.localStorage !== 'undefined' &&
    Boolean(window.crypto?.subtle)
  );
}

export function hasEncryptedMirror(): boolean {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return false;
  }
  try {
    const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<EncryptedMirrorEnvelope>;
    return (
      parsed.v === 1 &&
      typeof parsed.salt === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.ct === 'string'
    );
  } catch {
    return false;
  }
}

export function clearEncryptedMirror(): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.removeItem(MIRROR_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function deriveMirrorKey(
  password: string,
  existingSaltB64?: string
): Promise<{ key: CryptoKey; saltB64: string } | null> {
  if (!isWebCryptoAvailable() || !password) return null;

  const saltBytes = existingSaltB64
    ? base64ToBytes(existingSaltB64)
    : window.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const passwordBytes = new TextEncoder().encode(password);
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    passwordBytes,
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const aesKey = await window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  return {
    key: aesKey,
    saltB64: existingSaltB64 || bytesToBase64(saltBytes),
  };
}

export async function saveEncryptedMirror(
  snapshot: AppDatabase,
  key: CryptoKey,
  saltB64: string
): Promise<void> {
  if (!isWebCryptoAvailable()) return;
  try {
    const iv = window.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const plaintext = new TextEncoder().encode(JSON.stringify(snapshot));
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plaintext
    );

    const envelope: EncryptedMirrorEnvelope = {
      v: 1,
      salt: saltB64,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ciphertext)),
      updatedAt: snapshot.updatedAt || new Date().toISOString(),
    };
    window.localStorage.setItem(MIRROR_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Ignore quota or serialization errors
  }
}

export async function decryptEncryptedMirror(password: string): Promise<{
  snapshot: AppDatabase;
  key: CryptoKey;
  saltB64: string;
} | null> {
  if (!isWebCryptoAvailable() || !password) return null;
  try {
    const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY);
    if (!raw) return null;
    const envelope = JSON.parse(raw) as Partial<EncryptedMirrorEnvelope>;
    if (
      envelope.v !== 1 ||
      typeof envelope.salt !== 'string' ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.ct !== 'string'
    ) {
      return null;
    }

    const derived = await deriveMirrorKey(password, envelope.salt);
    if (!derived) return null;

    const decryptedBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) },
      derived.key,
      base64ToBytes(envelope.ct)
    );

    const parsed = JSON.parse(new TextDecoder().decode(decryptedBuf)) as AppDatabase;
    if (
      !parsed ||
      !Array.isArray(parsed.teamMembers) ||
      !Array.isArray(parsed.vendors) ||
      !Array.isArray(parsed.projects) ||
      !Array.isArray(parsed.assignments)
    ) {
      return null;
    }

    return {
      snapshot: parsed,
      key: derived.key,
      saltB64: derived.saltB64,
    };
  } catch {
    return null;
  }
}
