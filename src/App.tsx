import { useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Plus, RotateCcw, AlertTriangle, Save, KeyRound } from 'lucide-react';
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

  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueueSave = (snapshot: AppDatabase, notifyOnSuccess = false) => {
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
        if (savedData && Array.isArray(savedData.projects)) {
          syncEncryptedMirror(savedData);
        } else {
          syncEncryptedMirror(snapshot);
        }
        if (notifyOnSuccess) {
          showToast('SQLite 데이터베이스에 저장되었습니다.');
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

  const tabTitles: Record<WorkspaceTab, string> = {
    dashboard: '선행기술팀 전체 해외출장 현황',
    projects: '프로젝트별 출장 일정표',
    team: '선행기술팀 인원 관리',
    vendors: '협력업체 인원 명단 관리',
  };

  // Assignment handlers
  const handleSaveAssignment = (updated: TripAssignment) => {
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

    const syncedUpdated: TripAssignment = {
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
    persistDb((prev) => ({
      ...prev,
      assignments: prev.assignments.map((a) => (a.id === syncedUpdated.id ? syncedUpdated : a)),
    }));
    setEditingAssignment(null);
    showToast(`${syncedUpdated.name}님의 출장 일정이 저장되었습니다.`);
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
      task: vendor.defaultTask,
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
    <div className="min-h-screen flex bg-[#111113] text-[#f2efeb]">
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
        onLockScreen={() =>
          lockSession('화면이 잠겼습니다. 다시 접속하려면 비밀번호를 입력해 주세요.')
        }
        counts={counts}
        onDownloadBackup={handleDownloadBackup}
        onUploadBackup={handleUploadBackup}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-zone Top Header */}
        <header className="sticky top-0 z-30 bg-[#111113] border-b border-[rgba(242,239,235,0.1)] px-5 lg:px-8 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded text-[rgba(242,239,235,0.6)] hover:bg-white/5"
              aria-label="메뉴 열기"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-bold text-[#f2efeb] truncate whitespace-nowrap">
              {tabTitles[activeTab]}
            </h1>
          </div>

          <div className="hidden md:flex items-center gap-4 text-xs text-[rgba(242,239,235,0.5)] whitespace-nowrap shrink-0">
            <span>조회 기준: {selectedYear === 'all' ? '전체 연도' : `${selectedYear}년`}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">선행기술팀 {currentDb.teamMembers.length}명</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">협력업체 {currentDb.vendors.length}명</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPasswordSettingsOpen(true)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] hover:text-white hover:bg-white/5 rounded transition-colors whitespace-nowrap border border-[rgba(242,239,235,0.15)]"
              title="사용자 접속 비밀번호 설정"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>비밀번호 설정</span>
            </button>
            <button
              type="button"
              onClick={handleManualSave}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] hover:text-white bg-white/5 hover:bg-white/10 rounded transition-colors whitespace-nowrap border border-[rgba(242,239,235,0.15)]"
              title="SQLite 데이터베이스에 즉시 저장"
            >
              <Save className="w-3.5 h-3.5" />
              <span>저장</span>
            </button>
            <button
              type="button"
              onClick={handleResetToSample}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] hover:text-white hover:bg-white/5 rounded transition-colors whitespace-nowrap border border-[rgba(242,239,235,0.15)]"
              title="초기 데이터 복원"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>초기화</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingProject(null);
                setProjectModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>프로젝트 추가</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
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
        onLockScreen={() =>
          lockSession('화면이 잠겼습니다. 다시 접속하려면 비밀번호를 입력해 주세요.')
        }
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
                onClick={() => {
                  lockSession('세션이 종료되었습니다. 다시 접속하려면 비밀번호를 입력해 주세요.');
                  setInactivityModalOpen(false);
                }}
                className="px-3.5 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5"
              >
                로그아웃
              </button>
              <button
                type="button"
                onClick={() => {
                  sessionStartTimeRef.current = Date.now();
                  setInactivityModalOpen(false);
                  showToast('접속 시간이 15분 연장되었습니다.');
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded shadow-xs"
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
