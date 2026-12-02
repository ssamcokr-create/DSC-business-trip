import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { INITIAL_SEED_DATA } from '../src/data/seedData';
import type {
  AppDatabase,
  PersonType,
  Project,
  TeamMember,
  TripAssignment,
  TripStatus,
  VendorPerson,
} from '../src/types/trip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DB_FILE = path.resolve(DATA_DIR, 'dsc-trips.sqlite');
const LEGACY_JSON_FILE = path.resolve(DATA_DIR, 'dsc-trips.json');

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

  dbInstance = db;
  ensureSeeded(db);
  return db;
}

function ensureSeeded(db: Database.Database) {
  const seededRow = db
    .prepare("SELECT value FROM app_meta WHERE key = 'seeded'")
    .get() as { value: string } | undefined;

  if (seededRow?.value === '1') return;

  let initialData: AppDatabase = INITIAL_SEED_DATA;

  if (fs.existsSync(LEGACY_JSON_FILE)) {
    try {
      const raw = fs.readFileSync(LEGACY_JSON_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as AppDatabase;
      if (
        parsed &&
        Array.isArray(parsed.teamMembers) &&
        Array.isArray(parsed.vendors) &&
        Array.isArray(parsed.projects) &&
        Array.isArray(parsed.assignments)
      ) {
        initialData = parsed;
      }
    } catch {
      initialData = INITIAL_SEED_DATA;
    }
  }

  writeAllToSqlite(db, initialData);
}

function writeAllToSqlite(db: Database.Database, data: AppDatabase): AppDatabase {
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
    INSERT INTO projects (id, year, vehicle_model, stage, destination, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertAssignment = db.prepare(`
    INSERT INTO assignments (
      id, sort_order, project_id, person_type, team_member_id, vendor_person_id,
      company, name, task, planned_headcount, actual_headcount,
      planned_start_date, planned_end_date, actual_start_date, actual_end_date,
      status, cost_meal, cost_lodging, cost_rental, jig,
      eq_co2, eq_spot, eq_laser, eq_assembly_inspection, note
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        Number.isFinite(p.order) ? Number(p.order) : index + 1
      );
    });

    payload.assignments.forEach((a, index) => {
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

    upsertMeta.run('seeded', '1');
    upsertMeta.run('updated_at', updatedAt);
  });

  runTransaction(data);

  return {
    ...data,
    updatedAt,
  };
}

export function loadDatabaseFromSqlite(): AppDatabase {
  const db = getDb();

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
    order: r.sort_order,
  }));

  const assignments: TripAssignment[] = assignmentRows.map((r) => ({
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
  }));

  return {
    teamMembers,
    vendors,
    projects,
    assignments,
    updatedAt: updatedRow?.value ?? new Date().toISOString(),
  };
}

export function saveDatabaseToSqlite(data: AppDatabase): AppDatabase {
  const db = getDb();
  return writeAllToSqlite(db, data);
}

export function resetDatabaseToSeed(): AppDatabase {
  const db = getDb();
  return writeAllToSqlite(db, INITIAL_SEED_DATA);
}

export interface AuthConfigRecord {
  hasStoredPassword: boolean;
  passwordHash: string | null;
  passwordSalt: string | null;
  tokenVersion: number;
}

export function getAuthConfig(): AuthConfigRecord {
  const db = getDb();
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
    return true;
  });

  return runClaim();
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
    return nextVersion;
  });

  return runUpdate();
}

