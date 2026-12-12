import { useMemo, useState } from 'react';
import {
  Plus,
  Copy,
  Pencil,
  Trash2,
  Search,
  UserPlus,
  CalendarClock,
  EyeOff,
  Eye,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { Project, TripAssignment, TripStatus } from '../types/trip';
import {
  calculatePlannedDaysWithExtension,
  calculateTripDays,
  computeAutoTripStatus,
  formatCurrencyKRW,
  formatDateRangeCompact,
  getAssignmentExtensions,
} from '../utils/dateUtils';
import { StatusCell } from './StatusCell';

interface ProjectScheduleViewProps {
  projects: Project[];
  assignments: TripAssignment[];
  selectedYear: number | 'all';
  focusedProjectId?: string | null;
  onAddProject: () => void;
  onEditProject: (project: Project) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenAddMember: (project: Project) => void;
  onEditAssignment: (assignment: TripAssignment) => void;
  onCopyAssignment: (assignment: TripAssignment) => void;
  onDeleteAssignment: (assignmentId: string) => void;
  onQuickStatusChange: (assignmentId: string, status: TripStatus) => void;
  onMoveAssignment: (
    assignmentId: string,
    direction: 'up' | 'down',
    visibleIdsInProject: string[]
  ) => void;
}

export function ProjectScheduleView({
  projects,
  assignments,
  selectedYear,
  focusedProjectId,
  onAddProject,
  onEditProject,
  onDeleteProject,
  onOpenAddMember,
  onEditAssignment,
  onCopyAssignment,
  onDeleteAssignment,
  onQuickStatusChange,
  onMoveAssignment,
}: ProjectScheduleViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TripStatus>('all');
  const [onlyInternal, setOnlyInternal] = useState(false);
  const [hideCompletedRosters, setHideCompletedRosters] = useState(true);
  const [manualRosterVisibility, setManualRosterVisibility] = useState<Record<string, boolean>>({});
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  const toggleProjectRoster = (projectId: string, currentlyHidden: boolean) => {
    setManualRosterVisibility((prev) => ({
      ...prev,
      [projectId]: currentlyHidden,
    }));
  };

  const sortedProjects = useMemo(() => {
    return [...projects]
      .filter((p) => selectedYear === 'all' || p.year === selectedYear)
      .sort((a, b) => a.year - b.year || a.order - b.order);
  }, [projects, selectedYear]);

  const groupedByYear = useMemo(() => {
    const groups: Array<{ year: number; items: Project[] }> = [];
    for (const p of sortedProjects) {
      let group = groups.find((g) => g.year === p.year);
      if (!group) {
        group = { year: p.year, items: [] };
        groups.push(group);
      }
      group.items.push(p);
    }
    return groups;
  }, [sortedProjects]);

  const filterAssignment = (a: TripAssignment, p: Project) => {
    if (onlyInternal && a.personType !== 'internal') return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      a.company.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      a.task.toLowerCase().includes(q) ||
      p.vehicleModel.toLowerCase().includes(q) ||
      p.destination.toLowerCase().includes(q) ||
      p.stage.toLowerCase().includes(q)
    );
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="차종, 출장지, 업체, 성명, 업무 검색"
              className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-60 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[rgba(0,0,0,0.2)] rounded border border-[rgba(242,239,235,0.1)]">
            {(['all', '준비중', '출장중', '완료'] as Array<'all' | TripStatus>).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#3b82f6] text-white shadow-xs'
                    : 'text-[rgba(242,239,235,0.6)] hover:text-[#f2efeb]'
                }`}
              >
                {st === 'all' ? '전체 상태' : st}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyInternal}
              onChange={(e) => setOnlyInternal(e.target.checked)}
              className="rounded bg-black/40 border-[rgba(242,239,235,0.3)] text-[#3b82f6] focus:ring-[#3b82f6]"
            />
            <span>선행기술팀(디에스시)만 보기</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[rgba(242,239,235,0.8)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hideCompletedRosters}
              onChange={(e) => {
                setHideCompletedRosters(e.target.checked);
                setManualRosterVisibility({});
              }}
              className="rounded bg-black/40 border-[rgba(242,239,235,0.3)] text-[#3b82f6] focus:ring-[#3b82f6]"
            />
            <span>출장완료 프로젝트 인원명단 숨김</span>
          </label>
        </div>

        <button
          type="button"
          onClick={onAddProject}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shrink-0 shadow-xs"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>새 프로젝트 추가</span>
        </button>
      </div>

      {groupedByYear.length === 0 ? (
        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-12 text-center">
          <div className="text-sm font-semibold text-[#f2efeb]">
            등록된 프로젝트가 없습니다
          </div>
          <p className="text-xs text-[rgba(242,239,235,0.5)] mt-1">
            새 프로젝트를 생성하고 선행기술팀 및 협력업체 출장 인원을 추가하세요.
          </p>
          <button
            type="button"
            onClick={onAddProject}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>첫 프로젝트 추가</span>
          </button>
        </div>
      ) : (
        groupedByYear.map((group) => (
          <div key={group.year} className="space-y-4">
            <div className="bg-[#18181b] border border-[rgba(242,239,235,0.1)] text-[#f2efeb] px-4 py-2.5 rounded flex items-center justify-between">
              <span className="font-mono-num text-sm font-bold tracking-wide">
                {group.year}년 해외출장 프로젝트
              </span>
              <span className="text-xs text-[rgba(242,239,235,0.6)] font-mono-num">
                {group.items.length}개 프로젝트
              </span>
            </div>

            {group.items.map((project) => {
              const allProjectRows = assignments.filter((a) => a.projectId === project.id);
              const rows = allProjectRows.filter((a) => filterAssignment(a, project));

              const hasActiveFilter =
                Boolean(searchQuery.trim()) || statusFilter !== 'all' || onlyInternal;
              if (hasActiveFilter && rows.length === 0) return null;

              let subPlannedHeadcount = 0;
              let subActualHeadcount = 0;
              let subPlannedDays = 0;
              let subActualDays = 0;
              let subPreparing = 0;
              let subActive = 0;
              let subCompleted = 0;
              let subTotalCost = 0;

              for (const r of rows) {
                subPlannedHeadcount += r.plannedHeadcount;
                subActualHeadcount += r.actualHeadcount;
                subPlannedDays += calculatePlannedDaysWithExtension(
                  r.plannedStartDate,
                  r.plannedEndDate,
                  r.extendedStartDate,
                  r.extendedEndDate,
                  getAssignmentExtensions(r)
                );
                subActualDays += calculateTripDays(r.actualStartDate, r.actualEndDate);
                if (r.status === '준비중') subPreparing += 1;
                else if (r.status === '출장중') subActive += 1;
                else if (r.status === '완료') subCompleted += 1;
                subTotalCost += r.costs.meal + r.costs.lodging + r.costs.rental;
              }
              const subDiff = subActualDays - subPlannedDays;
              const isFocused = focusedProjectId === project.id;
              const isProjectCompleted =
                allProjectRows.length > 0 &&
                allProjectRows.every((r) => r.status === '완료');
              const isRosterHidden =
                manualRosterVisibility[project.id] !== undefined
                  ? !manualRosterVisibility[project.id]
                  : hideCompletedRosters && isProjectCompleted;

              const visibleRowIds = rows.map((r) => r.id);
              const selectedRowInProject = rows.find((r) => r.id === selectedRowId) || null;
              const selectedRowIndex = selectedRowInProject
                ? visibleRowIds.indexOf(selectedRowInProject.id)
                : -1;

              return (
                <section
                  key={project.id}
                  id={`project-${project.id}`}
                  className={`bg-[rgba(255,255,255,0.02)] border rounded overflow-hidden ${
                    isFocused ? 'border-[#3b82f6] ring-2 ring-blue-500/20' : 'border-[rgba(242,239,235,0.1)]'
                  }`}
                >
                  {/* Project Header Bar */}
                  <div className="px-4 py-3 bg-[rgba(255,255,255,0.04)] border-b border-[rgba(242,239,235,0.1)] text-[#f2efeb] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 min-w-0">
                      <div className="text-sm font-bold text-[#f59e0b] whitespace-nowrap">
                        {project.vehicleModel} {project.stage}
                      </div>
                      <span className="text-[rgba(242,239,235,0.3)] text-xs">·</span>
                      <div className="text-sm font-medium text-[#f2efeb] whitespace-nowrap">
                        {project.destination}
                      </div>
                      <span className="text-[rgba(242,239,235,0.3)] text-xs">·</span>
                      <div className="text-xs text-[rgba(242,239,235,0.7)] font-mono-num whitespace-nowrap">
                        총 {rows.length}명 (준비 {subPreparing} / 출장중 {subActive} / 완료 {subCompleted})
                      </div>
                      {isProjectCompleted && (
                        <>
                          <span className="text-[rgba(242,239,235,0.3)] text-xs">·</span>
                          <span className="text-xs font-semibold text-[#10b981] whitespace-nowrap">
                            출장완료 (계획 {subPlannedDays}일 / 실적 {subActualDays}일)
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {selectedRowInProject && !isRosterHidden && (
                        <div className="inline-flex items-center gap-1 bg-black/40 border border-[rgba(242,239,235,0.15)] rounded px-2 py-1 mr-1">
                          <span className="text-[11px] text-blue-300 font-medium mr-1 whitespace-nowrap">
                            선택: {selectedRowInProject.company} {selectedRowInProject.name}
                          </span>
                          <button
                            type="button"
                            disabled={selectedRowIndex <= 0}
                            onClick={() =>
                              onMoveAssignment(selectedRowInProject.id, 'up', visibleRowIds)
                            }
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium bg-[#3b82f6] hover:bg-blue-600 disabled:bg-white/10 disabled:text-[rgba(242,239,235,0.3)] text-white rounded transition-colors whitespace-nowrap"
                            title="선택한 행 위로 이동"
                          >
                            <ArrowUp className="w-3 h-3" />
                            <span>위로</span>
                          </button>
                          <button
                            type="button"
                            disabled={selectedRowIndex === -1 || selectedRowIndex >= rows.length - 1}
                            onClick={() =>
                              onMoveAssignment(selectedRowInProject.id, 'down', visibleRowIds)
                            }
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium bg-[#3b82f6] hover:bg-blue-600 disabled:bg-white/10 disabled:text-[rgba(242,239,235,0.3)] text-white rounded transition-colors whitespace-nowrap"
                            title="선택한 행 아래로 이동"
                          >
                            <ArrowDown className="w-3 h-3" />
                            <span>아래로</span>
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleProjectRoster(project.id, isRosterHidden)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[rgba(255,255,255,0.06)] hover:bg-[rgba(255,255,255,0.1)] text-[#f2efeb] border border-[rgba(242,239,235,0.15)] rounded transition-colors whitespace-nowrap"
                        title={isRosterHidden ? '인원명단 펼치기' : '인원명단 숨기기'}
                      >
                        {isRosterHidden ? (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>명단 보기</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>명단 숨김</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenAddMember(project)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shadow-xs"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>인원 추가</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditProject(project)}
                        className="p-1.5 text-[rgba(242,239,235,0.7)] hover:text-white hover:bg-[rgba(255,255,255,0.1)] rounded transition-colors"
                        title="프로젝트 정보 수정"
                        aria-label="프로젝트 정보 수정"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(project.id)}
                        className="p-1.5 text-[rgba(242,239,235,0.7)] hover:text-rose-400 hover:bg-[rgba(255,255,255,0.1)] rounded transition-colors"
                        title="프로젝트 삭제"
                        aria-label="프로젝트 삭제"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Spreadsheet Table */}
                  {!isRosterHidden && (
                    <div className="overflow-x-auto schedule-scroll">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[rgba(255,255,255,0.03)] border-b border-[rgba(242,239,235,0.1)] font-mono-num text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.6)]">
                          <th className="py-2.5 px-2 text-center whitespace-nowrap w-12">순번</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">소속 / 업체</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">성명</th>
                          <th className="py-2.5 px-3 whitespace-nowrap min-w-[170px]">담당업무</th>
                          <th className="py-2.5 px-2 text-center whitespace-nowrap">인원(계획/실적)</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">출장기간 (계획)</th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap">계획일</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">출장기간 (실적)</th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap">실적일</th>
                          <th className="py-2.5 px-3 text-center whitespace-nowrap">상태</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">비용 합계</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">지그 / 설비</th>
                          <th className="py-2.5 px-3 whitespace-nowrap min-w-[100px]">비고</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">관리</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[rgba(242,239,235,0.05)]">
                        {rows.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="py-8 text-center text-[rgba(242,239,235,0.4)]">
                              배정된 인원이 없습니다. 우측 상단 <span className="font-semibold text-[#3b82f6]">인원 추가</span> 버튼을 눌러 팀원 또는 협력업체를 추가하세요.
                            </td>
                          </tr>
                        ) : (
                          rows.map((row, index) => {
                            const rowExtensions = getAssignmentExtensions(row).filter(
                              (ext) => ext.startDate || ext.endDate
                            );
                            const pDays = calculatePlannedDaysWithExtension(
                              row.plannedStartDate,
                              row.plannedEndDate,
                              row.extendedStartDate,
                              row.extendedEndDate,
                              rowExtensions
                            );
                            const aDays = calculateTripDays(
                              row.actualStartDate,
                              row.actualEndDate
                            );
                            const totalCost =
                              row.costs.meal + row.costs.lodging + row.costs.rental;
                            const equipList = [
                              row.jig ? `지그(${row.jig})` : '',
                              row.equipment.co2 ? `CO2` : '',
                              row.equipment.spot ? `SPOT` : '',
                              row.equipment.laser ? `LASER` : '',
                              row.equipment.assemblyInspection ? `조립&검사` : '',
                            ].filter(Boolean);

                            const nextStatusMap: Record<TripStatus, TripStatus> = {
                              준비중: '출장중',
                              출장중: '완료',
                              완료: '준비중',
                            };

                            const isSelected = selectedRowId === row.id;
                            const isDsc =
                              row.personType === 'internal' || row.company.includes('디에스시');
                            const rowTextClass = isDsc
                              ? 'font-bold text-white'
                              : 'font-normal text-[#9ca3af]';

                            return (
                              <tr
                                key={row.id}
                                onClick={(e) => {
                                  if ((e.target as HTMLElement).closest('button')) return;
                                  setSelectedRowId((prev) => (prev === row.id ? null : row.id));
                                }}
                                title="클릭하여 행 선택 (위·아래 위치 이동 가능)"
                                className={`cursor-pointer transition-colors ${rowTextClass} ${
                                  isSelected
                                    ? 'bg-[#3b82f6]/20 ring-1 ring-inset ring-[#3b82f6]'
                                    : isDsc
                                      ? 'bg-[rgba(255,255,255,0.02)] hover:bg-[rgba(255,255,255,0.04)]'
                                      : 'bg-transparent hover:bg-[rgba(255,255,255,0.03)]'
                                }`}
                              >
                                <td className={`py-2.5 px-2 text-center font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  {index + 1}
                                </td>
                                <td className={`py-2.5 px-3 whitespace-nowrap ${rowTextClass}`}>
                                  <span>{row.company}</span>
                                </td>
                                <td className={`py-2.5 px-3 whitespace-nowrap ${rowTextClass}`}>
                                  <span>{row.name}</span>
                                </td>
                                <td className={`py-2.5 px-3 ${rowTextClass}`}>{row.task || '-'}</td>
                                <td className={`py-2.5 px-2 text-center font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  <span>{row.plannedHeadcount}</span>
                                  <span className="mx-1 opacity-60">/</span>
                                  <span>{row.actualHeadcount || '-'}</span>
                                </td>
                                <td className={`py-2.5 px-3 font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  <button
                                    type="button"
                                    onClick={() => onEditAssignment(row)}
                                    className={`text-left hover:text-[#3b82f6] hover:underline ${rowTextClass}`}
                                    title="클릭하여 계획·연장일정 수정"
                                  >
                                    <div>
                                      {formatDateRangeCompact(
                                        row.plannedStartDate,
                                        row.plannedEndDate
                                      )}
                                    </div>
                                    {rowExtensions.map((ext, extIdx) => (
                                      <div
                                        key={extIdx}
                                        className="text-[11px] font-medium text-[#f59e0b] mt-0.5"
                                      >
                                        {extIdx + 1}차 연장{' '}
                                        {formatDateRangeCompact(ext.startDate, ext.endDate)}
                                      </div>
                                    ))}
                                  </button>
                                </td>
                                <td className={`py-2.5 px-2 text-right font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  {pDays > 0 ? pDays : 0}
                                </td>
                                <td className={`py-2.5 px-3 font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  <button
                                    type="button"
                                    onClick={() => onEditAssignment(row)}
                                    className={`text-left hover:text-[#3b82f6] hover:underline ${rowTextClass}`}
                                    title="클릭하여 실적일정 입력"
                                  >
                                    {formatDateRangeCompact(
                                      row.actualStartDate,
                                      row.actualEndDate
                                    )}
                                  </button>
                                </td>
                                <td className={`py-2.5 px-2 text-right font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  {aDays > 0 ? aDays : 0}
                                </td>
                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  {(() => {
                                    const hasPlannedDates = Boolean(
                                      row.plannedStartDate ||
                                        row.plannedEndDate ||
                                        rowExtensions.length > 0
                                    );
                                    const effectiveStatus = computeAutoTripStatus(
                                      row.plannedStartDate,
                                      row.plannedEndDate,
                                      row.status,
                                      undefined,
                                      row.extendedStartDate,
                                      row.extendedEndDate,
                                      rowExtensions
                                    );
                                    return (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          hasPlannedDates
                                            ? onEditAssignment(row)
                                            : onQuickStatusChange(
                                                row.id,
                                                nextStatusMap[effectiveStatus]
                                              )
                                        }
                                        title={
                                          hasPlannedDates
                                            ? '출장기간(계획) 기준 자동 상태 (클릭하여 계획일정 수정)'
                                            : '클릭하여 상태 전환 (준비중 → 출장중 → 완료)'
                                        }
                                        className="cursor-pointer hover:opacity-85 transition-opacity"
                                      >
                                        <StatusCell status={effectiveStatus} compact />
                                      </button>
                                    );
                                  })()}
                                </td>
                                <td className={`py-2.5 px-3 text-right font-mono-num whitespace-nowrap ${rowTextClass}`}>
                                  {totalCost > 0 ? `${formatCurrencyKRW(totalCost)}원` : '-'}
                                </td>
                                <td className={`py-2.5 px-3 whitespace-nowrap ${rowTextClass}`}>
                                  {equipList.length > 0 ? equipList.join(', ') : '-'}
                                </td>
                                <td className={`py-2.5 px-3 max-w-[160px] truncate ${rowTextClass}`} title={row.note}>
                                  {row.note || '-'}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={index === 0}
                                      onClick={() => {
                                        setSelectedRowId(row.id);
                                        onMoveAssignment(row.id, 'up', visibleRowIds);
                                      }}
                                      className={`p-1.5 rounded transition-colors ${
                                        isSelected
                                          ? 'text-[#3b82f6] bg-[rgba(59,130,246,0.15)] hover:bg-[rgba(59,130,246,0.25)] disabled:text-[rgba(242,239,235,0.2)] disabled:bg-transparent'
                                          : 'text-[rgba(242,239,235,0.5)] hover:text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] disabled:text-[rgba(242,239,235,0.2)] disabled:hover:bg-transparent'
                                      }`}
                                      title="위로 이동"
                                      aria-label="위로 이동"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={index === rows.length - 1}
                                      onClick={() => {
                                        setSelectedRowId(row.id);
                                        onMoveAssignment(row.id, 'down', visibleRowIds);
                                      }}
                                      className={`p-1.5 rounded transition-colors ${
                                        isSelected
                                          ? 'text-[#3b82f6] bg-[rgba(59,130,246,0.15)] hover:bg-[rgba(59,130,246,0.25)] disabled:text-[rgba(242,239,235,0.2)] disabled:bg-transparent'
                                          : 'text-[rgba(242,239,235,0.5)] hover:text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] disabled:text-[rgba(242,239,235,0.2)] disabled:hover:bg-transparent'
                                      }`}
                                      title="아래로 이동"
                                      aria-label="아래로 이동"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onEditAssignment(row)}
                                      className="p-1.5 text-[rgba(242,239,235,0.6)] hover:text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded"
                                      title="계획·실적 일정 및 상세 편집"
                                      aria-label="일정 편집"
                                    >
                                      <CalendarClock className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onCopyAssignment(row)}
                                      className="p-1.5 text-[rgba(242,239,235,0.6)] hover:text-[#10b981] hover:bg-[rgba(16,185,129,0.1)] rounded"
                                      title="이 행 내용 복사하여 추가"
                                      aria-label="행 복사"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDeleteAssignment(row.id)}
                                      className="p-1.5 text-[rgba(242,239,235,0.4)] hover:text-rose-400 hover:bg-rose-500/10 rounded"
                                      title="삭제"
                                      aria-label="행 삭제"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                      {rows.length > 0 && (
                        <tfoot>
                          <tr className="bg-[rgba(255,255,255,0.04)] border-t border-[rgba(242,239,235,0.15)] font-semibold text-[#f2efeb]">
                            <td colSpan={4} className="py-2.5 px-3 text-center tracking-wide">
                              소계 ({rows.length}명)
                            </td>
                            <td className="py-2.5 px-2 text-center font-mono-num whitespace-nowrap">
                              {subPlannedHeadcount} / {subActualHeadcount || '-'}
                            </td>
                            <td className="py-2.5 px-3 text-[rgba(242,239,235,0.5)]">계획 합계</td>
                            <td className="py-2.5 px-2 text-right font-mono-num">
                              {subPlannedDays}
                            </td>
                            <td className="py-2.5 px-3 text-[rgba(242,239,235,0.5)]">실적 합계</td>
                            <td className="py-2.5 px-2 text-right font-mono-num text-[#3b82f6]">
                              {subActualDays}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono-num text-[11px] whitespace-nowrap">
                              {subPreparing}/{subActive}/{subCompleted}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num whitespace-nowrap">
                              {subTotalCost > 0 ? `${formatCurrencyKRW(subTotalCost)}원` : '-'}
                            </td>
                            <td colSpan={3} className="py-2.5 px-3 text-xs font-mono-num">
                              <span
                                className={
                                  subDiff > 0
                                    ? 'text-rose-400'
                                    : subDiff < 0
                                      ? 'text-sky-400'
                                      : 'text-[rgba(242,239,235,0.6)]'
                                }
                              >
                                {subDiff > 0 ? `+${subDiff}` : subDiff}일 (계획대비 출장일 증감)
                              </span>
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}
