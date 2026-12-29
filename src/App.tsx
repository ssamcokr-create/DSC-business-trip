import { useEffect, useMemo, useRef, useState } from 'react';
import { Menu, AlertTriangle, Search, Plus } from 'lucide-react';
import {
  AppDatabase,
  AuthBackupSnapshot,
  Project,
  TeamMember,
  TripAssignment,
  TripStatus,
  VendorPerson,
  WorkspaceTab,
} from './types/trip';
import {
  applyAutoStatuses,
  calculatePlannedDaysWithExtension,
  calculateTripDays,
  computeAutoTripStatus,
  generateId,
  getAssignmentExtensions,
  getEffectivePlannedEnd,
  getEffectivePlannedStart,
  isBeforePlannedPeriod,
  isPlannedPeriodExceeded,
} from './utils/dateUtils';
import { exportSchedulesToCsv } from './utils/exportCsv';
import { exportSchedulesToPptx } from './utils/exportPptx';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { ProjectScheduleView } from './components/ProjectScheduleView';
import { TeamMembersView } from './components/TeamMembersView';
import { VendorsView } from './components/VendorsView';
import { TripAssignmentModal } from './components/TripAssignmentModal';
import { AddMemberToProjectModal } from './components/AddMemberToProjectModal';
import { ProjectModal } from './components/ProjectModal';
import { ExportProjectsModal, ExportFormat } from './components/ExportProjectsModal';
import { AuthGate, AuthSuccessPayload } from './components/AuthGate';
import { PasswordSettingsModal } from './components/PasswordSettingsModal';
import { deriveMirrorKey, saveEncryptedMirror } from './utils/localMirror';

interface ConfirmState {
  title: string;
  message: string;
  onConfirm: () => void;
}

const EMPTY_DB: AppDatabase = {
  teamMembers: [],
  vendors: [],
  projects: [],
  assignments: [],
  updatedAt: '',
};

export default function App() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    loading: boolean;
    configured: boolean;
    envOverride: boolean;
  }>({
    loading: true,
    configured: true,
    envOverride: false,
  });
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [inactivityModalOpen, setInactivityModalOpen] = useState(false);
  const sessionStartTimeRef = useRef<number>(Date.now());
  const mirrorKeyRef = useRef<{ key: CryptoKey; saltB64: string } | null>(null);
  const authBackupRef = useRef<AuthBackupSnapshot | null>(null);
  const pendingSeedRecoveryRef = useRef<AppDatabase | null>(null);
  const dbRef = useRef<AppDatabase | null>(null);

  const [db, setDb] = useState<AppDatabase | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [selectedYear, setSelectedYear] = useState<number | 'all'>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modals & Drawers
  const [editingAssignment, setEditingAssignment] = useState<TripAssignment | null>(null);
  const [addMemberProject, setAddMemberProject] = useState<Project | null>(null);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [focusedProjectId, setFocusedProjectId] = useState<string | null>(null);
  const [exportModalFormat, setExportModalFormat] = useState<ExportFormat | null>(null);
  const [passwordSettingsOpen, setPasswordSettingsOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Project Schedule Header Filter States
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState<'all' | TripStatus>('all');
  const [projectOnlyInternal, setProjectOnlyInternal] = useState(false);
  const [projectHideCompletedRosters, setProjectHideCompletedRosters] = useState(true);
  const [projectManualRosterVisibility, setProjectManualRosterVisibility] = useState<
    Record<string, boolean>
  >({});

  // Team Members Header States
  const [teamSearchQuery, setTeamSearchQuery] = useState('');
  const [teamAddSignal, setTeamAddSignal] = useState(0);

  // Vendors Header States
  const [vendorSearchQuery, setVendorSearchQuery] = useState('');
  const [vendorCompanyFilter, setVendorCompanyFilter] = useState('all');
  const [vendorAddSignal, setVendorAddSignal] = useState(0);

  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  const syncEncryptedMirror = (snapshot: AppDatabase) => {
    const mk = mirrorKeyRef.current;
    if (!mk) return;
    const payload: AppDatabase = authBackupRef.current
      ? { ...snapshot, authBackup: authBackupRef.current }
      : snapshot;
    void saveEncryptedMirror(payload, mk.key, mk.saltB64);
  };

  const refreshAuthStatus = () => {
    return fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: { configured?: boolean; envOverride?: boolean }) => {
        setAuthStatus({
          loading: false,
          configured: Boolean(data?.configured),
          envOverride: Boolean(data?.envOverride),
        });
      })
      .catch(() => {
        setAuthStatus((prev) => ({
          ...prev,
          loading: false,
        }));
      });
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const lockSession = (message?: string) => {
    authTokenRef.current = null;
    mirrorKeyRef.current = null;
    authBackupRef.current = null;
    pendingSeedRecoveryRef.current = null;
    setAuthToken(null);
    setDb(null);
    setLoading(false);
    setPasswordSettingsOpen(false);
    setConfirmState(null);
    setInactivityModalOpen(false);
    setAuthNotice(message ?? '접속 인증이 만료되었습니다. 비밀번호를 다시 입력해 주세요.');
    void refreshAuthStatus();
  };

  // Save queue & auto-save tracking refs
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveVersionRef = useRef(0);
  const lastSavedVersionRef = useRef(0);
  const draftGetterRef = useRef<(() => TripAssignment | null) | null>(null);
  const isFlushingLogoutRef = useRef(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const autoSaveTickRef = useRef<() => void>(() => {});
  const flushDraftBeforeLockRef = useRef<() => boolean>(() => false);

  const flushAndLockSession = async (message?: string) => {
    if (isFlushingLogoutRef.current) return;
    isFlushingLogoutRef.current = true;
    setIsLoggingOut(true);
    try {
      const didEnqueueDraft = flushDraftBeforeLockRef.current();
      if (
        !didEnqueueDraft &&
        authTokenRef.current &&
        dbRef.current &&
        saveVersionRef.current > lastSavedVersionRef.current
      ) {
        enqueueSave(dbRef.current);
      }
      await saveQueueRef.current.catch(() => {});
    } finally {
      isFlushingLogoutRef.current = false;
      setIsLoggingOut(false);
      lockSession(message);
    }
  };

  // 15-Minute Inactivity Session Timer
  useEffect(() => {
    if (!authToken) return;
    sessionStartTimeRef.current = Date.now();

    const interval = setInterval(() => {
      const elapsed = Date.now() - sessionStartTimeRef.current;
      if (elapsed >= 15 * 60 * 1000 && !inactivityModalOpen) {
        setInactivityModalOpen(true);
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [authToken, inactivityModalOpen]);

  // 5-Minute Automatic Save Interval
  useEffect(() => {
    if (!authToken) return;
    const AUTO_SAVE_INTERVAL_MS = 5 * 60 * 1000;
    const interval = setInterval(() => {
      autoSaveTickRef.current();
    }, AUTO_SAVE_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [authToken]);

  // Multi-user Real-Time Polling Synchronization
  useEffect(() => {
    if (!authToken) return;
    const interval = setInterval(() => {
      if (editingAssignment || projectModalOpen || addMemberProject || passwordSettingsOpen) {
        return;
      }
      fetch('/api/data', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((res) => {
          if (res.status === 401) {
            lockSession();
            throw new Error('UNAUTHORIZED');
          }
          if (!res.ok) return null;
          return res.json();
        })
        .then((serverData: AppDatabase) => {
          if (serverData && Array.isArray(serverData.projects)) {
            const synced = applyAutoStatuses(serverData.assignments);
            const normalizedServer = synced.changed
              ? { ...serverData, assignments: synced.assignments }
              : serverData;
            setDb((localDb) => {
              if (!localDb) {
                syncEncryptedMirror(normalizedServer);
                return normalizedServer;
              }
              if (
                normalizedServer.updatedAt &&
                localDb.updatedAt &&
                normalizedServer.updatedAt !== localDb.updatedAt
              ) {
                syncEncryptedMirror(normalizedServer);
                return normalizedServer;
              }
              return localDb;
            });
          }
        })
        .catch(() => {});
    }, 8000);

    return () => clearInterval(interval);
  }, [authToken, editingAssignment, projectModalOpen, addMemberProject, passwordSettingsOpen]);

  // Periodically check for date rollover to keep planned-date statuses current
  useEffect(() => {
    if (!authToken) return;
    const interval = setInterval(() => {
      setDb((prev) => {
        if (!prev) return prev;
        const synced = applyAutoStatuses(prev.assignments);
        if (!synced.changed) return prev;
        const next = { ...prev, assignments: synced.assignments };
        enqueueSave(next);
        return next;
      });
    }, 60000);

    return () => clearInterval(interval);
  }, [authToken]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: { configured?: boolean; envOverride?: boolean }) => {
        if (mounted) {
          setAuthStatus({
            loading: false,
            configured: Boolean(data?.configured),
            envOverride: Boolean(data?.envOverride),
          });
        }
      })
      .catch(() => {
        if (mounted) {
          setAuthStatus({
            loading: false,
            configured: true,
            envOverride: false,
          });
          setAuthNotice('인증 상태를 확인하지 못했습니다.');
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!authToken) return;
    let mounted = true;
    setLoading(true);

    fetch('/api/data', {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    })
      .then((res) => {
        if (res.status === 401) {
          throw new Error('UNAUTHORIZED');
        }
        if (!res.ok) throw new Error('Failed to load');
        return res.json();
      })
      .then((data: AppDatabase & { isSeedState?: boolean }) => {
        if (mounted && data && Array.isArray(data.projects)) {
          const pendingRecovery = pendingSeedRecoveryRef.current;
          pendingSeedRecoveryRef.current = null;

          if (data.isSeedState && pendingRecovery) {
            const synced = applyAutoStatuses(pendingRecovery.assignments);
            const restoredDb: AppDatabase = {
              teamMembers: pendingRecovery.teamMembers,
              vendors: pendingRecovery.vendors,
              projects: pendingRecovery.projects,
              assignments: synced.assignments,
              ...(Array.isArray(pendingRecovery.taskOptions)
                ? { taskOptions: pendingRecovery.taskOptions }
                : {}),
              ...(Array.isArray(pendingRecovery.destinationOptions)
                ? { destinationOptions: pendingRecovery.destinationOptions }
                : {}),
              ...(Array.isArray(pendingRecovery.stageOptions)
                ? { stageOptions: pendingRecovery.stageOptions }
                : {}),
              updatedAt: pendingRecovery.updatedAt || new Date().toISOString(),
            };
            dbRef.current = restoredDb;
            setDb(restoredDb);
            enqueueSave(restoredDb);
            syncEncryptedMirror(restoredDb);
            showToast('서버 재시작으로 초기화된 SQLite에 최신 데이터가 자동 복원되었습니다.');
            return;
          }

          const synced = applyAutoStatuses(data.assignments);
          const cleanData: AppDatabase = {
            teamMembers: data.teamMembers,
            vendors: data.vendors,
            projects: data.projects,
            assignments: synced.assignments,
            ...(Array.isArray(data.taskOptions) ? { taskOptions: data.taskOptions } : {}),
            ...(Array.isArray(data.destinationOptions)
              ? { destinationOptions: data.destinationOptions }
              : {}),
            ...(Array.isArray(data.stageOptions) ? { stageOptions: data.stageOptions } : {}),
            updatedAt: data.updatedAt,
          };
          dbRef.current = cleanData;
          setDb(cleanData);
          syncEncryptedMirror(cleanData);
          if (synced.changed) {
            enqueueSave(cleanData);
          }
        }
      })
      .catch((err: Error) => {
        if (!mounted) return;
        if (err.message === 'UNAUTHORIZED') {
          lockSession();
        } else {
          showToast('데이터를 불러오는 중 오류가 발생했습니다.');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [authToken]);

  const enqueueSave = (
    snapshot: AppDatabase,
    notifyOnSuccess = false,
    successMessage = 'SQLite 데이터베이스에 저장되었습니다.'
  ) => {
    const version = saveVersionRef.current;
    saveQueueRef.current = saveQueueRef.current
      .then(async () => {
        const token = authTokenRef.current;
        if (!token) return;
        const res = await fetch('/api/data', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(snapshot),
        });
        if (res.status === 401) {
          lockSession();
          return;
        }
        if (!res.ok) {
          throw new Error('Save failed');
        }
        const savedData = (await res.json()) as AppDatabase;
        if (version > lastSavedVersionRef.current) {
          lastSavedVersionRef.current = version;
        }
        if (savedData && Array.isArray(savedData.projects)) {
          syncEncryptedMirror(savedData);
        } else {
          syncEncryptedMirror(snapshot);
        }
        if (notifyOnSuccess) {
          showToast(successMessage);
        }
      })
      .catch(() => {
        showToast('데이터 저장 중 오류가 발생했습니다.');
      });
  };

  const persistDb = (updater: (prev: AppDatabase) => AppDatabase) => {
    setDb((prev) => {
      if (!prev) return prev;
      const updated = updater(prev);
      const synced = applyAutoStatuses(updated.assignments);
      const next = synced.changed
        ? { ...updated, assignments: synced.assignments }
        : updated;
      saveVersionRef.current += 1;
      dbRef.current = next;
      enqueueSave(next);
      return next;
    });
  };

  const handleManualSave = () => {
    if (!db) return;
    enqueueSave(db, true);
  };

  const handleDownloadBackup = async () => {
    const token = authTokenRef.current;
    if (!token) {
      lockSession();
      return;
    }
    try {
      const res = await fetch('/api/backup/download', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        lockSession();
        return;
      }
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dsc-trips-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast('모든 데이터와 암호화된 비밀번호가 JSON 백업 파일로 다운로드되었습니다.');
    } catch {
      showToast('백업 파일 다운로드 중 오류가 발생했습니다.');
    }
  };

  const handleUploadBackup = async (file: File) => {
    const token = authTokenRef.current;
    if (!token) {
      lockSession();
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as AppDatabase;
      if (
        !parsed ||
        !Array.isArray(parsed.teamMembers) ||
        !Array.isArray(parsed.vendors) ||
        !Array.isArray(parsed.projects) ||
        !Array.isArray(parsed.assignments)
      ) {
        showToast('올바른 백업 JSON 형식이 아닙니다.');
        return;
      }

      const res = await fetch('/api/backup/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(parsed),
      });

      if (res.status === 401) {
        lockSession();
        return;
      }
      if (!res.ok) throw new Error('Upload failed');
      const result = (await res.json()) as AppDatabase & {
        refreshedToken?: string;
        authRestored?: boolean;
      };
      if (result.refreshedToken) {
        authTokenRef.current = result.refreshedToken;
        setAuthToken(result.refreshedToken);
      }
      const synced = applyAutoStatuses(result.assignments);
      const normalizedBackup: AppDatabase = {
        teamMembers: result.teamMembers,
        vendors: result.vendors,
        projects: result.projects,
        assignments: synced.assignments,
        ...(Array.isArray(result.taskOptions) ? { taskOptions: result.taskOptions } : {}),
        ...(Array.isArray(result.destinationOptions)
          ? { destinationOptions: result.destinationOptions }
          : {}),
        ...(Array.isArray(result.stageOptions) ? { stageOptions: result.stageOptions } : {}),
        updatedAt: result.updatedAt,
      };
      setDb(normalizedBackup);
      if (result.authRestored) {
        // After backup upload restores auth on server, keep local authBackup in sync if available
        const backupRes = await fetch('/api/backup/download', {
          headers: { Authorization: `Bearer ${authTokenRef.current || token}` },
        });
        if (backupRes.ok) {
          const fullSnap = (await backupRes.json()) as AppDatabase;
          if (fullSnap.authBackup) {
            authBackupRef.current = fullSnap.authBackup;
          }
        }
      }
      syncEncryptedMirror(normalizedBackup);
      if (synced.changed) {
        enqueueSave(normalizedBackup);
      }
      showToast(
        result.authRestored
          ? '백업 파일(데이터 및 암호화된 비밀번호)이 복원되어 SQLite에 저장되었습니다.'
          : '백업 파일이 성공적으로 복원되어 SQLite에 저장되었습니다.'
      );
    } catch {
      showToast('백업 파일 업로드 및 복원 중 오류가 발생했습니다.');
    }
  };

  const currentDb = db ?? EMPTY_DB;

  const years = useMemo(() => {
    const set = new Set(currentDb.projects.map((p) => p.year));
    return Array.from(set).sort((a, b) => a - b);
  }, [currentDb.projects]);

  const counts = useMemo(
    () => ({
      projects: currentDb.projects.length,
      teamMembers: currentDb.teamMembers.length,
      vendors: currentDb.vendors.length,
      activeTrips: currentDb.assignments.filter((a) => a.status === '출장중').length,
    }),
    [currentDb]
  );

  const vendorCompanies = useMemo(() => {
    const set = new Set(currentDb.vendors.map((v) => v.company));
    return Array.from(set).sort();
  }, [currentDb.vendors]);

  const dashboardKpi = useMemo(() => {
    const visibleProjectIds = new Set(
      currentDb.projects
        .filter((p) => selectedYear === 'all' || p.year === selectedYear)
        .map((p) => p.id)
    );
    const filtered = currentDb.assignments.filter((a) => visibleProjectIds.has(a.projectId));

    let plannedHeadcount = 0;
    let actualHeadcount = 0;
    let internalPlannedHeadcount = 0;
    let internalActualHeadcount = 0;
    let vendorPlannedHeadcount = 0;
    let vendorActualHeadcount = 0;

    let plannedDays = 0;
    let actualDays = 0;
    let internalPlannedDays = 0;
    let internalActualDays = 0;
    let vendorPlannedDays = 0;
    let vendorActualDays = 0;

    let preparingCount = 0;
    let activeCount = 0;
    let completedCount = 0;
    let internalPreparingCount = 0;
    let internalActiveCount = 0;
    let internalCompletedCount = 0;
    let vendorPreparingCount = 0;
    let vendorActiveCount = 0;
    let vendorCompletedCount = 0;

    for (const a of filtered) {
      const isInternal = a.personType === 'internal';
      plannedHeadcount += a.plannedHeadcount;
      actualHeadcount += a.actualHeadcount;

      const pDays = calculatePlannedDaysWithExtension(
        a.plannedStartDate,
        a.plannedEndDate,
        a.extendedStartDate,
        a.extendedEndDate,
        getAssignmentExtensions(a)
      );
      const aDays = calculateTripDays(a.actualStartDate, a.actualEndDate);
      plannedDays += pDays;
      actualDays += aDays;

      if (isInternal) {
        internalPlannedHeadcount += a.plannedHeadcount;
        internalActualHeadcount += a.actualHeadcount;
        internalPlannedDays += pDays;
        internalActualDays += aDays;
      } else {
        vendorPlannedHeadcount += a.plannedHeadcount;
        vendorActualHeadcount += a.actualHeadcount;
        vendorPlannedDays += pDays;
        vendorActualDays += aDays;
      }

      if (a.status === '준비중') {
        preparingCount += 1;
        if (isInternal) internalPreparingCount += 1;
        else vendorPreparingCount += 1;
      } else if (a.status === '출장중') {
        activeCount += 1;
        if (isInternal) internalActiveCount += 1;
        else vendorActiveCount += 1;
      } else if (a.status === '완료') {
        completedCount += 1;
        if (isInternal) internalCompletedCount += 1;
        else vendorCompletedCount += 1;
      }
    }

    return {
      totalRows: filtered.length,
      plannedHeadcount,
      actualHeadcount,
      internalPlannedHeadcount,
      internalActualHeadcount,
      vendorPlannedHeadcount,
      vendorActualHeadcount,
      plannedDays,
      actualDays,
      internalPlannedDays,
      internalActualDays,
      vendorPlannedDays,
      vendorActualDays,
      preparingCount,
      activeCount,
      completedCount,
      internalPreparingCount,
      internalActiveCount,
      internalCompletedCount,
      vendorPreparingCount,
      vendorActiveCount,
      vendorCompletedCount,
    };
  }, [currentDb.projects, currentDb.assignments, selectedYear]);

  const normalizeAssignment = (updated: TripAssignment): TripAssignment => {
    const extList = getAssignmentExtensions(updated);
    const effectiveStart = getEffectivePlannedStart(
      updated.plannedStartDate,
      updated.extendedStartDate,
      extList
    );
    const effectiveEnd = getEffectivePlannedEnd(
      updated.plannedEndDate,
      updated.extendedStartDate,
      updated.extendedEndDate,
      extList
    );
    const isBefore = isBeforePlannedPeriod(effectiveStart);
    const shouldAutoFillActual =
      !isBefore &&
      !updated.actualStartDate &&
      !updated.actualEndDate &&
      Boolean(effectiveStart || effectiveEnd) &&
      isPlannedPeriodExceeded(effectiveEnd);
    const actualStartDate = isBefore
      ? ''
      : shouldAutoFillActual
        ? effectiveStart
        : updated.actualStartDate;
    const actualEndDate = isBefore
      ? ''
      : shouldAutoFillActual
        ? effectiveEnd
        : updated.actualEndDate;

    return {
      ...updated,
      extensions: extList,
      extendedStartDate: extList[0]?.startDate || '',
      extendedEndDate: extList[0]?.endDate || '',
      actualStartDate,
      actualEndDate,
      actualHeadcount: actualStartDate || actualEndDate ? 1 : 0,
      status: computeAutoTripStatus(
        updated.plannedStartDate,
        updated.plannedEndDate,
        updated.status,
        new Date(),
        updated.extendedStartDate,
        updated.extendedEndDate,
        extList
      ),
    };
  };

  const commitAssignmentDraftIfChanged = (notifyOnSuccess = false): boolean => {
    const currentDbSnapshot = dbRef.current;
    const draft = draftGetterRef.current?.();
    if (!currentDbSnapshot || !draft) return false;
    if (!draft.company.trim() || !draft.name.trim()) return false;

    const syncedDraft = normalizeAssignment(draft);
    const existing = currentDbSnapshot.assignments.find((a) => a.id === syncedDraft.id);
    if (!existing) return false;
    if (JSON.stringify(existing) === JSON.stringify(syncedDraft)) return false;

    const updated: AppDatabase = {
      ...currentDbSnapshot,
      assignments: currentDbSnapshot.assignments.map((a) =>
        a.id === syncedDraft.id ? syncedDraft : a
      ),
    };
    const synced = applyAutoStatuses(updated.assignments);
    const next = synced.changed ? { ...updated, assignments: synced.assignments } : updated;
    saveVersionRef.current += 1;
    dbRef.current = next;
    setDb(next);
    enqueueSave(next, notifyOnSuccess, '변경 내용이 자동 저장되었습니다.');
    return true;
  };

  flushDraftBeforeLockRef.current = () => {
    return commitAssignmentDraftIfChanged(false);
  };

  autoSaveTickRef.current = () => {
    if (!authTokenRef.current || !dbRef.current) return;
    const savedDraft = commitAssignmentDraftIfChanged(true);
    if (savedDraft) return;
    if (saveVersionRef.current > lastSavedVersionRef.current) {
      enqueueSave(dbRef.current, true, '변경 내용이 자동 저장되었습니다.');
    }
  };

  // Assignment handlers
  const handleSaveAssignment = (updated: TripAssignment) => {
    const syncedUpdated = normalizeAssignment(updated);
    persistDb((prev) => ({
      ...prev,
      assignments: prev.assignments.map((a) => (a.id === syncedUpdated.id ? syncedUpdated : a)),
    }));
    setEditingAssignment(null);
    showToast(`${syncedUpdated.name}님의 출장 일정이 저장되었습니다.`);
  };

  const handleUpdateTaskOptions = (nextTaskOptions: string[]) => {
    const normalized = Array.from(
      new Set(nextTaskOptions.map((item) => item.trim()).filter(Boolean))
    );
    persistDb((prev) => ({
      ...prev,
      taskOptions: normalized,
    }));
  };

  const handleUpdateDestinationOptions = (nextDestinationOptions: string[]) => {
    const normalized = Array.from(
      new Set(nextDestinationOptions.map((item) => item.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'ko'));
    persistDb((prev) => ({
      ...prev,
      destinationOptions: normalized,
    }));
  };

  const handleUpdateStageOptions = (nextStageOptions: string[]) => {
    const normalized = Array.from(
      new Set(nextStageOptions.map((item) => item.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'ko'));
    persistDb((prev) => ({
      ...prev,
      stageOptions: normalized,
    }));
  };

  const handleCopyAssignment = (row: TripAssignment) => {
    const cloned: TripAssignment = {
      ...row,
      id: generateId('as'),
      name: row.name === '미정' ? '미정' : `${row.name} (복사)`,
    };
    persistDb((prev) => {
      const idx = prev.assignments.findIndex((a) => a.id === row.id);
      const next = [...prev.assignments];
      next.splice(idx + 1, 0, cloned);
      return { ...prev, assignments: next };
    });
    showToast(`${row.company} 인원 행이 복사되었습니다.`);
  };

  const handleDeleteAssignment = (assignmentId: string) => {
    const target = currentDb.assignments.find((a) => a.id === assignmentId);
    setConfirmState({
      title: '출장 인원 삭제',
      message: `${target?.company || ''} ${target?.name || ''} 항목을 이 프로젝트에서 삭제하시겠습니까?`,
      onConfirm: () => {
        persistDb((prev) => ({
          ...prev,
          assignments: prev.assignments.filter((a) => a.id !== assignmentId),
        }));
        setConfirmState(null);
        showToast('출장 항목이 삭제되었습니다.');
      },
    });
  };

  const handleQuickStatusChange = (assignmentId: string, status: TripStatus) => {
    persistDb((prev) => ({
      ...prev,
      assignments: prev.assignments.map((a) => (a.id === assignmentId ? { ...a, status } : a)),
    }));
  };

  const handleMoveAssignment = (
    assignmentId: string,
    direction: 'up' | 'down',
    visibleIdsInProject: string[]
  ) => {
    const currentIdx = visibleIdsInProject.indexOf(assignmentId);
    if (currentIdx === -1) return;
    const targetIdx = direction === 'up' ? currentIdx - 1 : currentIdx + 1;
    if (targetIdx < 0 || targetIdx >= visibleIdsInProject.length) return;
    const targetId = visibleIdsInProject[targetIdx];

    persistDb((prev) => {
      const idxA = prev.assignments.findIndex((a) => a.id === assignmentId);
      const idxB = prev.assignments.findIndex((a) => a.id === targetId);
      if (idxA === -1 || idxB === -1) return prev;
      const next = [...prev.assignments];
      const temp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = temp;
      return { ...prev, assignments: next };
    });
  };

  const handleAddAssignmentsToProject = (
    newAssignments: TripAssignment[],
    newTeamMember?: TeamMember,
    newVendor?: VendorPerson
  ) => {
    persistDb((prev) => ({
      ...prev,
      teamMembers: newTeamMember ? [...prev.teamMembers, newTeamMember] : prev.teamMembers,
      vendors: newVendor ? [...prev.vendors, newVendor] : prev.vendors,
      assignments: [...prev.assignments, ...newAssignments],
    }));
    setAddMemberProject(null);
    showToast(`${newAssignments.length}명의 인원이 프로젝트에 추가되었습니다.`);
  };

  // Project handlers
  const handleSaveProject = (
    data: Omit<Project, 'id' | 'order'>,
    copyFromProjectId?: string
  ) => {
    if (editingProject) {
      persistDb((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === editingProject.id ? { ...p, ...data } : p
        ),
      }));
      showToast('프로젝트 정보가 수정되었습니다.');
    } else {
      const newProjectId = generateId('prj');
      const maxOrder = currentDb.projects.reduce((m, p) => Math.max(m, p.order), 0);
      const newProject: Project = {
        id: newProjectId,
        order: maxOrder + 1,
        ...data,
      };

      const copiedAssignments: TripAssignment[] = copyFromProjectId
        ? currentDb.assignments
            .filter((a) => a.projectId === copyFromProjectId)
            .map((a) => ({
              ...a,
              id: generateId('as'),
              projectId: newProjectId,
              plannedStartDate: '',
              plannedEndDate: '',
              actualStartDate: '',
              actualEndDate: '',
              actualHeadcount: 0,
              status: '준비중' as TripStatus,
              costs: { meal: 0, lodging: 0, rental: 0 },
            }))
        : [];

      persistDb((prev) => ({
        ...prev,
        projects: [...prev.projects, newProject],
        assignments: [...prev.assignments, ...copiedAssignments],
      }));
      setFocusedProjectId(newProjectId);
      setActiveTab('projects');
      showToast(
        copiedAssignments.length > 0
          ? `프로젝트 및 인원 ${copiedAssignments.length}명이 생성되었습니다.`
          : '새 프로젝트가 생성되었습니다.'
      );
    }
    setProjectModalOpen(false);
    setEditingProject(null);
  };

  const handleDeleteProject = (projectId: string) => {
    const prj = currentDb.projects.find((p) => p.id === projectId);
    setConfirmState({
      title: '프로젝트 삭제',
      message: `"${prj?.vehicleModel} ${prj?.stage}" 프로젝트와 소속 출장 일정을 모두 삭제하시겠습니까?`,
      onConfirm: () => {
        persistDb((prev) => ({
          ...prev,
          projects: prev.projects.filter((p) => p.id !== projectId),
          assignments: prev.assignments.filter((a) => a.projectId !== projectId),
        }));
        setConfirmState(null);
        showToast('프로젝트가 삭제되었습니다.');
      },
    });
  };

  // Team Member handlers
  const handleSaveTeamMember = (member: TeamMember, isNew: boolean) => {
    persistDb((prev) => ({
      ...prev,
      teamMembers: isNew
        ? [...prev.teamMembers, member]
        : prev.teamMembers.map((m) => (m.id === member.id ? member : m)),
      // Also sync name in linked assignments if edited
      assignments: !isNew
        ? prev.assignments.map((a) =>
            a.teamMemberId === member.id ? { ...a, name: member.name } : a
          )
        : prev.assignments,
    }));
    showToast(isNew ? `${member.name}님이 팀 명단에 추가되었습니다.` : `${member.name}님 정보가 수정되었습니다.`);
  };

  const handleDeleteTeamMember = (memberId: string) => {
    const member = currentDb.teamMembers.find((m) => m.id === memberId);
    setConfirmState({
      title: '선행기술팀 인원 삭제',
      message: `${member?.name || ''}님을 선행기술팀 인원 명단에서 삭제하시겠습니까? (기존 프로젝트 기록의 이름은 유지됩니다.)`,
      onConfirm: () => {
        persistDb((prev) => ({
          ...prev,
          teamMembers: prev.teamMembers.filter((m) => m.id !== memberId),
        }));
        setConfirmState(null);
        showToast('팀원이 삭제되었습니다.');
      },
    });
  };

  // Vendor handlers
  const handleSaveVendor = (vendor: VendorPerson, isNew: boolean) => {
    persistDb((prev) => ({
      ...prev,
      vendors: isNew
        ? [...prev.vendors, vendor]
        : prev.vendors.map((v) => (v.id === vendor.id ? vendor : v)),
    }));
    showToast(
      isNew
        ? `${vendor.company} · ${vendor.name}님이 등록되었습니다.`
        : `${vendor.company} · ${vendor.name}님 정보가 수정되었습니다.`
    );
  };

  const handleDeleteVendor = (vendorId: string) => {
    const v = currentDb.vendors.find((item) => item.id === vendorId);
    setConfirmState({
      title: '협력업체 인원 삭제',
      message: `${v?.company || ''} ${v?.name || ''} 인원을 명단에서 삭제하시겠습니까?`,
      onConfirm: () => {
        persistDb((prev) => ({
          ...prev,
          vendors: prev.vendors.filter((item) => item.id !== vendorId),
        }));
        setConfirmState(null);
        showToast('협력업체 인원이 삭제되었습니다.');
      },
    });
  };

  const handleAssignVendorToProject = (vendor: VendorPerson, projectId: string) => {
    const newAssignment: TripAssignment = {
      id: generateId('as'),
      projectId,
      personType: 'vendor',
      vendorPersonId: vendor.id,
      company: vendor.company,
      name: vendor.name,
      task: '',
      plannedHeadcount: 1,
      actualHeadcount: 0,
      plannedStartDate: '',
      plannedEndDate: '',
      actualStartDate: '',
      actualEndDate: '',
      status: '준비중',
      costs: { meal: 0, lodging: 0, rental: 0 },
      jig: '',
      equipment: { co2: '', spot: '', laser: '', assemblyInspection: '' },
      note: '',
    };
    persistDb((prev) => ({
      ...prev,
      assignments: [...prev.assignments, newAssignment],
    }));
    setFocusedProjectId(projectId);
    setActiveTab('projects');
    showToast(`${vendor.company} ${vendor.name}님이 프로젝트에 배정되었습니다.`);
  };

  const handleResetToSample = () => {
    setConfirmState({
      title: '기본 데이터 초기화',
      message: '현재 저장된 모든 변경사항을 초기 DSC 선행기술팀 기준 데이터로 되돌리시겠습니까?',
      onConfirm: () => {
        const token = authTokenRef.current;
        if (!token) {
          lockSession();
          return;
        }
        fetch('/api/reset', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        })
          .then((r) => {
            if (r.status === 401) throw new Error('UNAUTHORIZED');
            if (!r.ok) throw new Error('RESET_FAILED');
            return r.json();
          })
          .then((data: AppDatabase) => {
            dbRef.current = data;
            setDb(data);
            syncEncryptedMirror(data);
            showToast('초기 데이터로 복원되었습니다.');
          })
          .catch((err: Error) => {
            if (err.message === 'UNAUTHORIZED') {
              lockSession();
            } else {
              showToast('데이터 초기화 중 오류가 발생했습니다.');
            }
          })
          .finally(() => {
            setConfirmState(null);
          });
      },
    });
  };

  const navigateToProject = (projectId?: string) => {
    setFocusedProjectId(projectId || null);
    setActiveTab('projects');
  };

  if (!authToken) {
    return (
      <AuthGate
        loading={authStatus.loading}
        configured={authStatus.configured}
        noticeMessage={authNotice}
        onAuthenticated={(token, envOverride, payload: AuthSuccessPayload) => {
          authTokenRef.current = token;
          authBackupRef.current = payload.authBackup ?? null;
          pendingSeedRecoveryRef.current =
            !payload.restoredFromColdStart && payload.recoveredData
              ? payload.recoveredData
              : payload.restoredFromColdStart && !payload.authBackup && payload.recoveredData
                ? payload.recoveredData
                : null;

          if (payload.mirrorKey) {
            mirrorKeyRef.current = payload.mirrorKey;
          } else if (payload.password) {
            mirrorKeyRef.current = null;
            void deriveMirrorKey(payload.password).then((derived) => {
              if (!derived) return;
              mirrorKeyRef.current = derived;
              if (dbRef.current) {
                syncEncryptedMirror(dbRef.current);
              }
            });
          }

          setAuthToken(token);
          setAuthNotice(null);
          setAuthStatus({ loading: false, configured: true, envOverride });
          setLoading(true);
          if (payload.restoredFromColdStart) {
            showToast('서버 재시작 후 저장된 데이터와 비밀번호가 SQLite에 자동 복원되었습니다.');
          }
        }}
      />
    );
  }

  const editingProjectObj = editingAssignment
    ? currentDb.projects.find((p) => p.id === editingAssignment.projectId) || null
    : null;

  return (
    <div className="h-screen overflow-hidden flex bg-[#111113] text-[#f2efeb]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab !== 'projects') setFocusedProjectId(null);
        }}
        years={years}
        selectedYear={selectedYear}
        onSelectYear={setSelectedYear}
        onExportCsv={() => setExportModalFormat('csv')}
        onExportPptx={() => setExportModalFormat('pptx')}
        onOpenPasswordSettings={() => setPasswordSettingsOpen(true)}
        onLockScreen={() => {
          void flushAndLockSession('화면이 잠겼습니다. 다시 접속하려면 비밀번호를 입력해 주세요.');
        }}
        counts={counts}
        onDownloadBackup={handleDownloadBackup}
        onUploadBackup={handleUploadBackup}
        onManualSave={handleManualSave}
        onResetToSample={handleResetToSample}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Clean Top Header */}
        <header className="shrink-0 z-30 bg-[#111113] border-b border-[rgba(242,239,235,0.1)] px-4 lg:px-6 py-2.5 min-h-16 flex flex-wrap items-center justify-between gap-3">
          <div
            className={`flex items-center gap-2.5 min-w-0 ${
              activeTab === 'dashboard' && !loading && db ? 'flex-1' : 'flex-wrap'
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded text-[rgba(242,239,235,0.6)] hover:bg-white/5 shrink-0"
              aria-label="메뉴 열기"
            >
              <Menu className="w-5 h-5" />
            </button>

            {activeTab === 'dashboard' && !loading && db && (
              <div className="flex-1 min-w-0 overflow-x-auto">
                <div className="grid grid-cols-6 gap-2 min-w-[820px]">
                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      출장 인원 (계획/실적)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#f2efeb]">
                        {dashboardKpi.plannedHeadcount}
                      </span>
                      <span className="text-xs text-[rgba(242,239,235,0.4)]">/</span>
                      <span className="text-sm font-semibold text-[#3b82f6]">
                        {dashboardKpi.actualHeadcount}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">명</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#f2efeb]">
                          {dashboardKpi.internalPlannedHeadcount}/{dashboardKpi.internalActualHeadcount}명
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>
                          {dashboardKpi.vendorPlannedHeadcount}/{dashboardKpi.vendorActualHeadcount}명
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      총 출장일수 (계획)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#f2efeb]">
                        {dashboardKpi.plannedDays.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">일</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#f2efeb]">
                          {dashboardKpi.internalPlannedDays.toLocaleString()}일
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>{dashboardKpi.vendorPlannedDays.toLocaleString()}일</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      총 출장일수 (실적)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#f2efeb]">
                        {dashboardKpi.actualDays.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">일</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#f2efeb]">
                          {dashboardKpi.internalActualDays.toLocaleString()}일
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>{dashboardKpi.vendorActualDays.toLocaleString()}일</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      출장중 (진행)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#10b981]">
                        {dashboardKpi.activeCount}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">명</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#10b981]">{dashboardKpi.internalActiveCount}명</span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>{dashboardKpi.vendorActiveCount}명</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      준비중 (예정)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#f59e0b]">
                        {dashboardKpi.preparingCount}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">명</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#f59e0b]">{dashboardKpi.internalPreparingCount}명</span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>{dashboardKpi.vendorPreparingCount}명</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[rgba(255,255,255,0.03)] border border-[rgba(242,239,235,0.1)] rounded px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[rgba(242,239,235,0.5)] truncate">
                      완료 (복귀)
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1 font-mono-num">
                      <span className="text-lg font-bold text-[#3b82f6]">
                        {dashboardKpi.completedCount}
                      </span>
                      <span className="text-[10px] text-[rgba(242,239,235,0.5)]">명</span>
                    </div>
                    <div className="mt-1 space-y-0.5 text-[10px] font-mono-num text-[rgba(242,239,235,0.65)] leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">선행기술팀</span>
                        <span className="text-[#3b82f6]">{dashboardKpi.internalCompletedCount}명</span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[rgba(242,239,235,0.45)]">협력업체</span>
                        <span>{dashboardKpi.vendorCompletedCount}명</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'projects' && !loading && db && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={projectSearchQuery}
                    onChange={(e) => setProjectSearchQuery(e.target.value)}
                    placeholder="차종, 출장지, 업체, 성명, 업무 검색"
                    className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-52 sm:w-56 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>

                <div className="flex items-center gap-1 p-0.5 bg-[rgba(0,0,0,0.25)] rounded border border-[rgba(242,239,235,0.1)]">
                  {(['all', '준비중', '출장중', '완료'] as Array<'all' | TripStatus>).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setProjectStatusFilter(st)}
                      className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        projectStatusFilter === st
                          ? 'bg-[#3b82f6] text-white shadow-xs'
                          : 'text-[rgba(242,239,235,0.6)] hover:text-[#f2efeb]'
                      }`}
                    >
                      {st === 'all' ? '전체 상태' : st}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={projectOnlyInternal}
                    onChange={(e) => setProjectOnlyInternal(e.target.checked)}
                    className="rounded bg-black/40 border-[rgba(242,239,235,0.3)] text-[#3b82f6] focus:ring-[#3b82f6]"
                  />
                  <span>선행기술팀만 보기</span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={projectHideCompletedRosters}
                    onChange={(e) => {
                      setProjectHideCompletedRosters(e.target.checked);
                      setProjectManualRosterVisibility({});
                    }}
                    className="rounded bg-black/40 border-[rgba(242,239,235,0.3)] text-[#3b82f6] focus:ring-[#3b82f6]"
                  />
                  <span>출장완료 프로젝트 인원명단 숨김</span>
                </label>
              </div>
            )}

            {activeTab === 'team' && !loading && db && (
              <div>
                <h2 className="text-sm font-bold text-[#f2efeb] whitespace-nowrap">
                  DSC 선행기술팀 인원 관리
                </h2>
                <p className="hidden sm:block text-[11px] text-[rgba(242,239,235,0.5)]">
                  선행기술팀(디에스시) 소속 인원을 추가·수정·삭제하고 개인별 누적 출장 현황을 확인합니다.
                </p>
              </div>
            )}

            {activeTab === 'vendors' && !loading && db && (
              <div>
                <h2 className="text-sm font-bold text-[#f2efeb] whitespace-nowrap">
                  협력업체 인원 명단 관리
                </h2>
                <p className="hidden sm:block text-[11px] text-[rgba(242,239,235,0.5)]">
                  업체 인원 명단을 생성하고 기존 내용을 복사하여 빠르게 추가·수정·삭제할 수 있습니다.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0 ml-auto">
            <div
              className={`items-center gap-3 text-xs text-[rgba(242,239,235,0.5)] whitespace-nowrap ${
                activeTab === 'dashboard' ? 'hidden 2xl:flex' : 'hidden xl:flex'
              }`}
            >
              <span>조회 기준: {selectedYear === 'all' ? '전체 연도' : `${selectedYear}년`}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">선행기술팀 {currentDb.teamMembers.length}명</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">협력업체 {currentDb.vendors.length}명</span>
            </div>

            {activeTab === 'projects' && !loading && db && (
              <button
                type="button"
                onClick={() => {
                  setEditingProject(null);
                  setProjectModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>새 프로젝트 추가</span>
              </button>
            )}

            {activeTab === 'team' && !loading && db && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={teamSearchQuery}
                    onChange={(e) => setTeamSearchQuery(e.target.value)}
                    placeholder="성명, 직급, 담당업무 검색"
                    className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-48 sm:w-52 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setTeamAddSignal((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>팀원 추가</span>
                </button>
              </div>
            )}

            {activeTab === 'vendors' && !loading && db && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={vendorSearchQuery}
                    onChange={(e) => setVendorSearchQuery(e.target.value)}
                    placeholder="업체명, 성명, 업무 검색"
                    className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-44 sm:w-48 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>

                <select
                  value={vendorCompanyFilter}
                  onChange={(e) => setVendorCompanyFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                >
                  <option value="all">전체 업체 ({currentDb.vendors.length}명)</option>
                  {vendorCompanies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setVendorAddSignal((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>업체 인원 추가</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6 w-full">
          {loading || !db ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse"
                  />
                ))}
              </div>
              <div className="h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  projects={currentDb.projects}
                  teamMembers={currentDb.teamMembers}
                  assignments={currentDb.assignments}
                  selectedYear={selectedYear}
                  onEditAssignment={setEditingAssignment}
                  onNavigateToProjects={navigateToProject}
                />
              )}

              {activeTab === 'projects' && (
                <ProjectScheduleView
                  projects={currentDb.projects}
                  assignments={currentDb.assignments}
                  selectedYear={selectedYear}
                  focusedProjectId={focusedProjectId}
                  searchQuery={projectSearchQuery}
                  statusFilter={projectStatusFilter}
                  onlyInternal={projectOnlyInternal}
                  hideCompletedRosters={projectHideCompletedRosters}
                  manualRosterVisibility={projectManualRosterVisibility}
                  onToggleProjectRoster={(projectId, currentlyHidden) =>
                    setProjectManualRosterVisibility((prev) => ({
                      ...prev,
                      [projectId]: currentlyHidden,
                    }))
                  }
                  onAddProject={() => {
                    setEditingProject(null);
                    setProjectModalOpen(true);
                  }}
                  onEditProject={(prj) => {
                    setEditingProject(prj);
                    setProjectModalOpen(true);
                  }}
                  onDeleteProject={handleDeleteProject}
                  onOpenAddMember={setAddMemberProject}
                  onEditAssignment={setEditingAssignment}
                  onCopyAssignment={handleCopyAssignment}
                  onDeleteAssignment={handleDeleteAssignment}
                  onQuickStatusChange={handleQuickStatusChange}
                  onMoveAssignment={handleMoveAssignment}
                />
              )}

              {activeTab === 'team' && (
                <TeamMembersView
                  teamMembers={currentDb.teamMembers}
                  projects={currentDb.projects}
                  assignments={currentDb.assignments}
                  searchQuery={teamSearchQuery}
                  openAddSignal={teamAddSignal}
                  onSaveMember={handleSaveTeamMember}
                  onDeleteMember={handleDeleteTeamMember}
                  onNavigateToProject={navigateToProject}
                />
              )}

              {activeTab === 'vendors' && (
                <VendorsView
                  vendors={currentDb.vendors}
                  projects={currentDb.projects}
                  assignments={currentDb.assignments}
                  searchQuery={vendorSearchQuery}
                  companyFilter={vendorCompanyFilter}
                  openAddSignal={vendorAddSignal}
                  onSaveVendor={handleSaveVendor}
                  onDeleteVendor={handleDeleteVendor}
                  onAssignVendorToProject={handleAssignVendorToProject}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Drawers & Modals */}
      <TripAssignmentModal
        assignment={editingAssignment}
        project={editingProjectObj}
        teamMembers={currentDb.teamMembers}
        vendors={currentDb.vendors}
        allAssignments={currentDb.assignments}
        taskOptions={currentDb.taskOptions}
        onUpdateTaskOptions={handleUpdateTaskOptions}
        draftGetterRef={draftGetterRef}
        onClose={() => setEditingAssignment(null)}
        onSave={handleSaveAssignment}
      />

      <AddMemberToProjectModal
        project={addMemberProject}
        teamMembers={currentDb.teamMembers}
        vendors={currentDb.vendors}
        onClose={() => setAddMemberProject(null)}
        onAddAssignments={handleAddAssignmentsToProject}
      />

      <ProjectModal
        open={projectModalOpen}
        editingProject={editingProject}
        existingProjects={currentDb.projects}
        destinationOptions={currentDb.destinationOptions}
        stageOptions={currentDb.stageOptions}
        onUpdateDestinationOptions={handleUpdateDestinationOptions}
        onUpdateStageOptions={handleUpdateStageOptions}
        onClose={() => {
          setProjectModalOpen(false);
          setEditingProject(null);
        }}
        onSave={handleSaveProject}
      />

      <ExportProjectsModal
        open={exportModalFormat !== null}
        format={exportModalFormat ?? 'pptx'}
        projects={currentDb.projects}
        assignments={currentDb.assignments}
        selectedYear={selectedYear}
        focusedProjectId={focusedProjectId}
        onClose={() => setExportModalFormat(null)}
        onConfirmExport={(selectedProjects, fmt) => {
          setExportModalFormat(null);
          if (fmt === 'pptx') {
            exportSchedulesToPptx(selectedProjects, currentDb.assignments, selectedYear)
              .then(() =>
                showToast(`선택한 ${selectedProjects.length}개 프로젝트 PPT 파일이 생성되었습니다.`)
              )
              .catch(() => showToast('PPT 파일 생성 중 오류가 발생했습니다.'));
          } else {
            exportSchedulesToCsv(selectedProjects, currentDb.assignments);
            showToast(`선택한 ${selectedProjects.length}개 프로젝트 엑셀(CSV) 파일이 생성되었습니다.`);
          }
        }}
      />

      <PasswordSettingsModal
        open={passwordSettingsOpen}
        authToken={authToken}
        envOverride={authStatus.envOverride}
        onClose={() => setPasswordSettingsOpen(false)}
        onTokenUpdated={(newToken, newPassword, newAuthBackup) => {
          authTokenRef.current = newToken;
          authBackupRef.current = newAuthBackup ?? null;
          setAuthToken(newToken);
          void deriveMirrorKey(newPassword).then((derived) => {
            if (!derived) return;
            mirrorKeyRef.current = derived;
            if (dbRef.current) {
              syncEncryptedMirror(dbRef.current);
            }
          });
          showToast('접속 비밀번호가 변경되었으며 자동 복원 백업도 갱신되었습니다.');
        }}
        onLockScreen={() => {
          void flushAndLockSession('화면이 잠겼습니다. 다시 접속하려면 비밀번호를 입력해 주세요.');
        }}
      />

      {/* 15-Minute Inactivity Session Check Modal */}
      {inactivityModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="relative z-10 w-full max-w-sm bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded bg-amber-500/10 text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#f2efeb]">접속 시간 연장 확인</h3>
                <p className="text-xs text-[rgba(242,239,235,0.7)] mt-1 leading-relaxed">
                  비밀번호 입력 후 15분이 경과했습니다. 접속 상태를 계속 유지하시겠습니까?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={() => {
                  void flushAndLockSession(
                    '세션이 종료되었습니다. 다시 접속하려면 비밀번호를 입력해 주세요.'
                  );
                }}
                className="px-3.5 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5 disabled:opacity-50"
              >
                {isLoggingOut ? '저장 후 종료 중...' : '로그아웃'}
              </button>
              <button
                type="button"
                disabled={isLoggingOut}
                onClick={() => {
                  sessionStartTimeRef.current = Date.now();
                  setInactivityModalOpen(false);
                  showToast('접속 시간이 15분 연장되었습니다.');
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded shadow-xs disabled:opacity-50"
              >
                계속 유지
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {confirmState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div
            className="fixed inset-0"
            onClick={() => setConfirmState(null)}
            aria-hidden="true"
          />
          <div
            role="alertdialog"
            aria-modal="true"
            className="relative z-10 w-full max-w-sm bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded bg-rose-500/10 text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#f2efeb]">{confirmState.title}</h3>
                <p className="text-xs text-[rgba(242,239,235,0.7)] mt-1 leading-relaxed">
                  {confirmState.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="px-3.5 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5"
              >
                취소
              </button>
              <button
                type="button"
                onClick={confirmState.onConfirm}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded shadow-xs"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg border border-slate-700">
          {toastMessage}
        </div>
      )}
    </div>
  );
}
