import crypto from 'crypto';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { INITIAL_SEED_DATA } from '../src/data/seedData';
import type {
  AppDatabase,
  AuthBackupSnapshot,
  PersonType,
  Project,
  TeamMember,
  TripAssignment,
  TripExtension,
  TripStatus,
  VendorPerson,
} from '../src/types/trip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DB_FILE = path.resolve(DATA_DIR, 'dsc-trips.sqlite');
const AUTO_BACKUP_JSON_FILE = path.resolve(DATA_DIR, 'dsc-trips-backup.json');
const LEGACY_JSON_FILE = path.resolve(DATA_DIR, 'dsc-trips.json');

function assertInsideDataDir(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path outside data directory');
  }
  return resolved;
}

export function isValidAuthBackup(raw: unknown): raw is AuthBackupSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<AuthBackupSnapshot>;
  return (
    typeof candidate.passwordHash === 'string' &&
    /^[0-9a-f]{128}$/i.test(candidate.passwordHash) &&
    typeof candidate.passwordSalt === 'string' &&
    /^[0-9a-f]{16,64}$/i.test(candidate.passwordSalt) &&
    typeof candidate.tokenVersion === 'number' &&
    Number.isInteger(candidate.tokenVersion) &&
    candidate.tokenVersion >= 1
  );
}

let dbInstance: Database.Database | null = null;

function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const db = new Database(DB_FILE);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_members (
      id TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL,
      name TEXT NOT NULL,
      position TEXT NOT NULL,
      default_task TEXT NOT NULL,
      phone TEXT NOT NULL,
      active INTEGER NOT NULL,
      note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL,
      company TEXT NOT NULL,
      name TEXT NOT NULL,
      default_task TEXT NOT NULL,
      specialty TEXT NOT NULL,
      phone TEXT NOT NULL,
      note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      year INTEGER NOT NULL,
      vehicle_model TEXT NOT NULL,
      stage TEXT NOT NULL,
      destination TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL,
      project_id TEXT NOT NULL,
      person_type TEXT NOT NULL,
      team_member_id TEXT,
      vendor_person_id TEXT,
      company TEXT NOT NULL,
      name TEXT NOT NULL,
      task TEXT NOT NULL,
      planned_headcount INTEGER NOT NULL,
      actual_headcount INTEGER NOT NULL,
      planned_start_date TEXT NOT NULL,
      planned_end_date TEXT NOT NULL,
      extended_start_date TEXT NOT NULL DEFAULT '',
      extended_end_date TEXT NOT NULL DEFAULT '',
      extensions_json TEXT NOT NULL DEFAULT '[]',
      actual_start_date TEXT NOT NULL,
      actual_end_date TEXT NOT NULL,
      status TEXT NOT NULL,
      cost_meal INTEGER NOT NULL,
      cost_lodging INTEGER NOT NULL,
      cost_rental INTEGER NOT NULL,
      jig TEXT NOT NULL,
      eq_co2 TEXT NOT NULL,
      eq_spot TEXT NOT NULL,
      eq_laser TEXT NOT NULL,
      eq_assembly_inspection TEXT NOT NULL,
      note TEXT NOT NULL
    );
  `);

  const assignmentCols = db
    .prepare('PRAGMA table_info(assignments)')
    .all() as Array<{ name: string }>;
  const colNames = new Set(assignmentCols.map((c) => c.name));
  if (!colNames.has('extended_start_date')) {
    db.exec("ALTER TABLE assignments ADD COLUMN extended_start_date TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('extended_end_date')) {
    db.exec("ALTER TABLE assignments ADD COLUMN extended_end_date TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('extensions_json')) {
    db.exec("ALTER TABLE assignments ADD COLUMN extensions_json TEXT NOT NULL DEFAULT '[]'");
  }

  const projectCols = db
    .prepare('PRAGMA table_info(projects)')
    .all() as Array<{ name: string }>;
  const projectColNames = new Set(projectCols.map((c) => c.name));
  if (!projectColNames.has('purpose')) {
    db.exec("ALTER TABLE projects ADD COLUMN purpose TEXT NOT NULL DEFAULT ''");
  }

  dbInstance = db;
  ensureSeeded(db);
  return db;
}

function readBackupJsonFile(filePath: string): AppDatabase | null {
  const safePath = assertInsideDataDir(filePath);
  if (!fs.existsSync(safePath)) return null;
  try {
    const raw = fs.readFileSync(safePath, 'utf-8');
    const parsed = JSON.parse(raw) as AppDatabase;
    if (
      parsed &&
      Array.isArray(parsed.teamMembers) &&
      Array.isArray(parsed.vendors) &&
      Array.isArray(parsed.projects) &&
      Array.isArray(parsed.assignments)
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function writeBackupSnapshotFile(db: Database.Database) {
  try {
    const data = readDatabaseSnapshotFromDb(db);
    const authConfig = getAuthConfigFromDb(db);
    const payload: AppDatabase =
      authConfig.hasStoredPassword && authConfig.passwordHash && authConfig.passwordSalt
        ? {
            ...data,
            authBackup: {
              passwordHash: authConfig.passwordHash,
              passwordSalt: authConfig.passwordSalt,
              tokenVersion: authConfig.tokenVersion,
            },
          }
        : data;

    const safeTarget = assertInsideDataDir(AUTO_BACKUP_JSON_FILE);
    const safeTmp = assertInsideDataDir(`${AUTO_BACKUP_JSON_FILE}.tmp`);
    fs.writeFileSync(safeTmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(safeTmp, safeTarget);
  } catch (error) {
    console.error('Auto backup snapshot write warning:', error);
  }
}

function ensureAuthRecoveredOrSeeded(db: Database.Database) {
  const existing = db
    .prepare("SELECT value FROM app_meta WHERE key = 'access_password_hash'")
    .get() as { value: string } | undefined;

  if (existing?.value) return;

  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const autoBackup = readBackupJsonFile(AUTO_BACKUP_JSON_FILE);
  const legacyBackup = autoBackup ? null : readBackupJsonFile(LEGACY_JSON_FILE);
  const candidateAuth = autoBackup?.authBackup ?? legacyBackup?.authBackup;

  if (isValidAuthBackup(candidateAuth)) {
    const applyRecovered = db.transaction(() => {
      upsertMeta.run('access_password_hash', candidateAuth.passwordHash);
      upsertMeta.run('access_password_salt', candidateAuth.passwordSalt);
      upsertMeta.run('auth_token_version', String(candidateAuth.tokenVersion));
    });
    applyRecovered();
    return;
  }

  const defaultPasscode = process.env.DEFAULT_ACCESS_PASSCODE?.trim() || '';
  if (defaultPasscode.length >= 4 && defaultPasscode.length <= 100) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(defaultPasscode, salt, 64).toString('hex');
    const applyDefault = db.transaction(() => {
      const checkAgain = db
        .prepare("SELECT value FROM app_meta WHERE key = 'access_password_hash'")
        .get() as { value: string } | undefined;
      if (checkAgain?.value) return;
      upsertMeta.run('access_password_hash', hash);
      upsertMeta.run('access_password_salt', salt);
      upsertMeta.run('auth_token_version', '1');
    });
    applyDefault();
  }
}

function ensureSeeded(db: Database.Database) {
  const seededRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'seeded'")
    .get() as { value: string } | undefined;

  if (seededRow?.value !== '1') {
    const restoredBackup =
      readBackupJsonFile(AUTO_BACKUP_JSON_FILE) ?? readBackupJsonFile(LEGACY_JSON_FILE);
    const initialData: AppDatabase = restoredBackup ?? INITIAL_SEED_DATA;

    writeAllToSqlite(db, initialData, false);

    if (restoredBackup && isValidAuthBackup(restoredBackup.authBackup)) {
      const auth = restoredBackup.authBackup;
      const upsertMeta = db.prepare(`
        INSERT INTO app_meta (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `);
      db.transaction(() => {
        upsertMeta.run('access_password_hash', auth.passwordHash);
        upsertMeta.run('access_password_salt', auth.passwordSalt);
        upsertMeta.run('auth_token_version', String(auth.tokenVersion));
        upsertMeta.run('user_modified', '1');
      })();
    } else if (restoredBackup) {
      db.prepare(`
        INSERT INTO app_meta (key, value) VALUES ('user_modified', '1')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run();
    } else {
      db.prepare(`
        INSERT INTO app_meta (key, value) VALUES ('user_modified', '0')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run();
    }
  }

  ensureAuthRecoveredOrSeeded(db);

  const userModRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'user_modified'")
    .get() as { value: string } | undefined;
  if (!userModRow) {
    const authExists = db
      .prepare("SELECT value FROM app_meta WHERE key = 'access_password_hash'")
      .get() as { value: string } | undefined;
    db.prepare(`
      INSERT INTO app_meta (key, value) VALUES ('user_modified', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(authExists?.value ? '1' : '0');
  }

  if (!fs.existsSync(assertInsideDataDir(AUTO_BACKUP_JSON_FILE))) {
    writeBackupSnapshotFile(db);
  }
}

function writeAllToSqlite(
  db: Database.Database,
  data: AppDatabase,
  syncBackupSnapshot = true,
  markUserModified = false
): AppDatabase {
  const updatedAt = new Date().toISOString();

  const clearStmt = [
    db.prepare('DELETE FROM assignments'),
    db.prepare('DELETE FROM projects'),
    db.prepare('DELETE FROM vendors'),
    db.prepare('DELETE FROM team_members'),
  ];

  const insertTeamMember = db.prepare(`
    INSERT INTO team_members (id, sort_order, name, position, default_task, phone, active, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertVendor = db.prepare(`
    INSERT INTO vendors (id, sort_order, company, name, default_task, specialty, phone, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertProject = db.prepare(`
    INSERT INTO projects (id, year, vehicle_model, stage, destination, purpose, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAssignment = db.prepare(`
    INSERT INTO assignments (
      id, sort_order, project_id, person_type, team_member_id, vendor_person_id,
      company, name, task, planned_headcount, actual_headcount,
      planned_start_date, planned_end_date, extended_start_date, extended_end_date,
      extensions_json, actual_start_date, actual_end_date,
      status, cost_meal, cost_lodging, cost_rental, jig,
      eq_co2, eq_spot, eq_laser, eq_assembly_inspection, note
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const runTransaction = db.transaction((payload: AppDatabase) => {
    for (const stmt of clearStmt) {
      stmt.run();
    }

    payload.teamMembers.forEach((m, index) => {
      insertTeamMember.run(
        String(m.id),
        index,
        String(m.name ?? ''),
        String(m.position ?? ''),
        String(m.defaultTask ?? ''),
        String(m.phone ?? ''),
        m.active ? 1 : 0,
        String(m.note ?? '')
      );
    });

    payload.vendors.forEach((v, index) => {
      insertVendor.run(
        String(v.id),
        index,
        String(v.company ?? ''),
        String(v.name ?? ''),
        String(v.defaultTask ?? ''),
        String(v.specialty ?? ''),
        String(v.phone ?? ''),
        String(v.note ?? '')
      );
    });

    payload.projects.forEach((p, index) => {
      insertProject.run(
        String(p.id),
        Number(p.year) || new Date().getFullYear(),
        String(p.vehicleModel ?? ''),
        String(p.stage ?? ''),
        String(p.destination ?? ''),
        String(p.purpose ?? ''),
        Number.isFinite(p.order) ? Number(p.order) : index + 1
      );
    });

    payload.assignments.forEach((a, index) => {
      const normalizedExtensions: TripExtension[] = Array.isArray(a.extensions)
        ? a.extensions.map((ext) => ({
            startDate: String(ext?.startDate ?? ''),
            endDate: String(ext?.endDate ?? ''),
          }))
        : a.extendedStartDate || a.extendedEndDate
          ? [
              {
                startDate: String(a.extendedStartDate ?? ''),
                endDate: String(a.extendedEndDate ?? ''),
              },
            ]
          : [];
      const firstExt = normalizedExtensions[0];

      insertAssignment.run(
        String(a.id),
        index,
        String(a.projectId ?? ''),
        a.personType === 'internal' ? 'internal' : 'vendor',
        a.teamMemberId ? String(a.teamMemberId) : null,
        a.vendorPersonId ? String(a.vendorPersonId) : null,
        String(a.company ?? ''),
        String(a.name ?? ''),
        String(a.task ?? ''),
        Number(a.plannedHeadcount) || 0,
        Number(a.actualHeadcount) || 0,
        String(a.plannedStartDate ?? ''),
        String(a.plannedEndDate ?? ''),
        String(firstExt?.startDate ?? a.extendedStartDate ?? ''),
        String(firstExt?.endDate ?? a.extendedEndDate ?? ''),
        JSON.stringify(normalizedExtensions),
        String(a.actualStartDate ?? ''),
        String(a.actualEndDate ?? ''),
        String(a.status ?? '준비중'),
        Number(a.costs?.meal) || 0,
        Number(a.costs?.lodging) || 0,
        Number(a.costs?.rental) || 0,
        String(a.jig ?? ''),
        String(a.equipment?.co2 ?? ''),
        String(a.equipment?.spot ?? ''),
        String(a.equipment?.laser ?? ''),
        String(a.equipment?.assemblyInspection ?? ''),
        String(a.note ?? '')
      );
    });

    if (Array.isArray(payload.taskOptions)) {
      const normalizedTasks = Array.from(
        new Set(
          payload.taskOptions
            .map((t) => (typeof t === 'string' ? t.trim() : ''))
            .filter(Boolean)
        )
      );
      upsertMeta.run('task_options', JSON.stringify(normalizedTasks));
    }

    if (Array.isArray(payload.destinationOptions)) {
      const normalizedDestinations = Array.from(
        new Set(
          payload.destinationOptions
            .map((d) => (typeof d === 'string' ? d.trim() : ''))
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b, 'ko'));
      upsertMeta.run('destination_options', JSON.stringify(normalizedDestinations));
    }

    if (Array.isArray(payload.stageOptions)) {
      const normalizedStages = Array.from(
        new Set(
          payload.stageOptions
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b, 'ko'));
      upsertMeta.run('stage_options', JSON.stringify(normalizedStages));
    }

    upsertMeta.run('seeded', '1');
    upsertMeta.run('updated_at', updatedAt);
    if (markUserModified) {
      upsertMeta.run('user_modified', '1');
    }
  });

  runTransaction(data);

  if (syncBackupSnapshot) {
    writeBackupSnapshotFile(db);
  }

  const readMetaStringArray = (key: string): string[] | undefined => {
    const row = db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row?.value) return undefined;
    try {
      const parsed = JSON.parse(row.value);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  const storedTaskOptions = readMetaStringArray('task_options');
  const storedDestinationOptions = readMetaStringArray('destination_options');
  const storedStageOptions = readMetaStringArray('stage_options');

  return {
    teamMembers: data.teamMembers,
    vendors: data.vendors,
    projects: data.projects,
    assignments: data.assignments,
    ...(storedTaskOptions !== undefined ? { taskOptions: storedTaskOptions } : {}),
    ...(storedDestinationOptions !== undefined
      ? { destinationOptions: storedDestinationOptions }
      : {}),
    ...(storedStageOptions !== undefined ? { stageOptions: storedStageOptions } : {}),
    updatedAt,
  };
}

function readDatabaseSnapshotFromDb(db: Database.Database): AppDatabase {

  const teamRows = db
    .prepare('SELECT * FROM team_members ORDER BY sort_order ASC')
    .all() as Array<{
    id: string;
    name: string;
    position: string;
    default_task: string;
    phone: string;
    active: number;
    note: string;
  }>;

  const vendorRows = db
    .prepare('SELECT * FROM vendors ORDER BY sort_order ASC')
    .all() as Array<{
    id: string;
    company: string;
    name: string;
    default_task: string;
    specialty: string;
    phone: string;
    note: string;
  }>;

  const projectRows = db
    .prepare('SELECT * FROM projects ORDER BY sort_order ASC')
    .all() as Array<{
    id: string;
    year: number;
    vehicle_model: string;
    stage: string;
    destination: string;
    purpose?: string;
    sort_order: number;
  }>;

  const assignmentRows = db
    .prepare('SELECT * FROM assignments ORDER BY sort_order ASC')
    .all() as Array<{
    id: string;
    project_id: string;
    person_type: string;
    team_member_id: string | null;
    vendor_person_id: string | null;
    company: string;
    name: string;
    task: string;
    planned_headcount: number;
    actual_headcount: number;
    planned_start_date: string;
    planned_end_date: string;
    extended_start_date?: string;
    extended_end_date?: string;
    extensions_json?: string;
    actual_start_date: string;
    actual_end_date: string;
    status: string;
    cost_meal: number;
    cost_lodging: number;
    cost_rental: number;
    jig: string;
    eq_co2: string;
    eq_spot: string;
    eq_laser: string;
    eq_assembly_inspection: string;
    note: string;
  }>;

  const updatedRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'updated_at'")
    .get() as { value: string } | undefined;

  const teamMembers: TeamMember[] = teamRows.map((r) => ({
    id: r.id,
    name: r.name,
    position: r.position,
    defaultTask: r.default_task,
    phone: r.phone,
    active: Boolean(r.active),
    note: r.note,
  }));

  const vendors: VendorPerson[] = vendorRows.map((r) => ({
    id: r.id,
    company: r.company,
    name: r.name,
    defaultTask: r.default_task,
    specialty: r.specialty,
    phone: r.phone,
    note: r.note,
  }));

  const projects: Project[] = projectRows.map((r) => ({
    id: r.id,
    year: r.year,
    vehicleModel: r.vehicle_model,
    stage: r.stage,
    destination: r.destination,
    ...(r.purpose ? { purpose: r.purpose } : {}),
    order: r.sort_order,
  }));

  const assignments: TripAssignment[] = assignmentRows.map((r) => {
    let parsedExtensions: TripExtension[] = [];
    if (r.extensions_json) {
      try {
        const raw = JSON.parse(r.extensions_json);
        if (Array.isArray(raw)) {
          parsedExtensions = raw
            .filter((item): item is Partial<TripExtension> => Boolean(item && typeof item === 'object'))
            .map((item) => ({
              startDate: String(item.startDate ?? ''),
              endDate: String(item.endDate ?? ''),
            }));
        }
      } catch {
        parsedExtensions = [];
      }
    }
    if (parsedExtensions.length === 0 && (r.extended_start_date || r.extended_end_date)) {
      parsedExtensions = [
        {
          startDate: r.extended_start_date || '',
          endDate: r.extended_end_date || '',
        },
      ];
    }

    return {
      id: r.id,
      projectId: r.project_id,
      personType: r.person_type === 'internal' ? ('internal' as PersonType) : ('vendor' as PersonType),
      ...(r.team_member_id ? { teamMemberId: r.team_member_id } : {}),
      ...(r.vendor_person_id ? { vendorPersonId: r.vendor_person_id } : {}),
      company: r.company,
      name: r.name,
      task: r.task,
      plannedHeadcount: r.planned_headcount,
      actualHeadcount: r.actual_headcount,
      plannedStartDate: r.planned_start_date,
      plannedEndDate: r.planned_end_date,
      ...(r.extended_start_date ? { extendedStartDate: r.extended_start_date } : {}),
      ...(r.extended_end_date ? { extendedEndDate: r.extended_end_date } : {}),
      ...(parsedExtensions.length > 0 ? { extensions: parsedExtensions } : {}),
      actualStartDate: r.actual_start_date,
      actualEndDate: r.actual_end_date,
    status: (r.status === '출장중' || r.status === '완료' ? r.status : '준비중') as TripStatus,
    costs: {
      meal: r.cost_meal,
      lodging: r.cost_lodging,
      rental: r.cost_rental,
    },
    jig: r.jig,
    equipment: {
      co2: r.eq_co2,
      spot: r.eq_spot,
      laser: r.eq_laser,
      assemblyInspection: r.eq_assembly_inspection,
    },
      note: r.note,
    };
  });

  const readMetaStringArray = (key: string): string[] | undefined => {
    const row = db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row?.value) return undefined;
    try {
      const parsed = JSON.parse(row.value);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  const taskOptions = readMetaStringArray('task_options');
  const destinationOptions = readMetaStringArray('destination_options');
  const stageOptions = readMetaStringArray('stage_options');

  return {
    teamMembers,
    vendors,
    projects,
    assignments,
    ...(taskOptions !== undefined ? { taskOptions } : {}),
    ...(destinationOptions !== undefined ? { destinationOptions } : {}),
    ...(stageOptions !== undefined ? { stageOptions } : {}),
    updatedAt: updatedRow?.value ?? new Date().toISOString(),
  };
}

export function loadDatabaseFromSqlite(): AppDatabase {
  const db = getDb();
  return readDatabaseSnapshotFromDb(db);
}

export function getBackupSnapshot(): AppDatabase {
  const db = getDb();
  const data = readDatabaseSnapshotFromDb(db);
  const auth = getAuthConfigFromDb(db);
  if (auth.hasStoredPassword && auth.passwordHash && auth.passwordSalt) {
    return {
      ...data,
      authBackup: {
        passwordHash: auth.passwordHash,
        passwordSalt: auth.passwordSalt,
        tokenVersion: auth.tokenVersion,
      },
    };
  }
  return data;
}

export function saveDatabaseToSqlite(data: AppDatabase): AppDatabase {
  const db = getDb();
  return writeAllToSqlite(db, data, true, true);
}

export function resetDatabaseToSeed(): AppDatabase {
  const db = getDb();
  return writeAllToSqlite(db, INITIAL_SEED_DATA, true, true);
}

export function isDatabaseUserModified(): boolean {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM app_meta WHERE key = 'user_modified'")
    .get() as { value: string } | undefined;
  return row?.value === '1';
}

export function recoverDatabaseSnapshot(
  data: AppDatabase,
  authBackup?: AuthBackupSnapshot | null,
  options?: { allowWhenPasswordConfigured?: boolean; onlyIfSeedState?: boolean }
): { saved: AppDatabase; tokenVersion: number } | null {
  const db = getDb();
  if (options?.onlyIfSeedState && isDatabaseUserModified()) {
    return null;
  }

  const existing = getAuthConfigFromDb(db);
  if (!options?.allowWhenPasswordConfigured && existing.hasStoredPassword) {
    return null;
  }

  const saved = writeAllToSqlite(db, data, false, true);
  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  let tokenVersion = existing.tokenVersion;

  if (authBackup && isValidAuthBackup(authBackup)) {
    tokenVersion = Math.max(1, Number(authBackup.tokenVersion) || 1);
    db.transaction(() => {
      upsertMeta.run('access_password_hash', authBackup.passwordHash);
      upsertMeta.run('access_password_salt', authBackup.passwordSalt);
      upsertMeta.run('auth_token_version', String(tokenVersion));
      upsertMeta.run('user_modified', '1');
    })();
  } else {
    upsertMeta.run('user_modified', '1');
  }

  writeBackupSnapshotFile(db);
  return { saved, tokenVersion };
}

export interface AuthConfigRecord {
  hasStoredPassword: boolean;
  passwordHash: string | null;
  passwordSalt: string | null;
  tokenVersion: number;
}

function getAuthConfigFromDb(db: Database.Database): AuthConfigRecord {
  const rows = db
    .prepare(
      "SELECT key, value FROM app_meta WHERE key IN ('access_password_hash', 'access_password_salt', 'auth_token_version')"
    )
    .all() as Array<{ key: string; value: string }>;

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const passwordHash = map.get('access_password_hash') ?? null;
  const passwordSalt = map.get('access_password_salt') ?? null;
  const parsedVersion = Number.parseInt(map.get('auth_token_version') ?? '1', 10);

  return {
    hasStoredPassword: Boolean(passwordHash && passwordSalt),
    passwordHash,
    passwordSalt,
    tokenVersion: Number.isFinite(parsedVersion) && parsedVersion > 0 ? parsedVersion : 1,
  };
}

export function getAuthConfig(): AuthConfigRecord {
  const db = getDb();
  return getAuthConfigFromDb(db);
}

export function claimInitialPassword(hash: string, salt: string): boolean {
  const db = getDb();
  const selectExisting = db.prepare(
    "SELECT value FROM app_meta WHERE key = 'access_password_hash'"
  );
  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const runClaim = db.transaction(() => {
    const existing = selectExisting.get() as { value: string } | undefined;
    if (existing?.value) {
      return false;
    }
    upsertMeta.run('access_password_hash', hash);
    upsertMeta.run('access_password_salt', salt);
    upsertMeta.run('auth_token_version', '1');
    upsertMeta.run('user_modified', '1');
    return true;
  });

  const claimed = runClaim();
  if (claimed) {
    writeBackupSnapshotFile(db);
  }
  return claimed;
}

export function updateAccessPassword(hash: string, salt: string): number {
  const db = getDb();
  const selectVersion = db.prepare(
    "SELECT value FROM app_meta WHERE key = 'auth_token_version'"
  );
  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const runUpdate = db.transaction(() => {
    const row = selectVersion.get() as { value: string } | undefined;
    const current = Number.parseInt(row?.value ?? '1', 10);
    const nextVersion = Number.isFinite(current) && current > 0 ? current + 1 : 2;
    upsertMeta.run('access_password_hash', hash);
    upsertMeta.run('access_password_salt', salt);
    upsertMeta.run('auth_token_version', String(nextVersion));
    upsertMeta.run('user_modified', '1');
    return nextVersion;
  });

  const nextVersion = runUpdate();
  writeBackupSnapshotFile(db);
  return nextVersion;
}

export function restoreAuthBackup(
  passwordHash: string,
  passwordSalt: string,
  importedVersion: number
): number {
  const db = getDb();
  const selectVersion = db.prepare(
    "SELECT value FROM app_meta WHERE key = 'auth_token_version'"
  );
  const upsertMeta = db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const runRestore = db.transaction(() => {
    const row = selectVersion.get() as { value: string } | undefined;
    const current = Number.parseInt(row?.value ?? '1', 10);
    const safeCurrent = Number.isFinite(current) && current > 0 ? current : 1;
    const nextVersion = Math.max(safeCurrent + 1, importedVersion);
    upsertMeta.run('access_password_hash', passwordHash);
    upsertMeta.run('access_password_salt', passwordSalt);
    upsertMeta.run('auth_token_version', String(nextVersion));
    upsertMeta.run('user_modified', '1');
    return nextVersion;
  });

  const nextVersion = runRestore();
  writeBackupSnapshotFile(db);
  return nextVersion;
}

