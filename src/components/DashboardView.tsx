import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ArrowUpRight, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { Project, TeamMember, TripAssignment, TripStatus } from '../types/trip';
import {
  calculatePlannedDaysWithExtension,
  calculateTripDays,
  formatDateRangeCompact,
  getAssignmentExtensions,
  parseLocalDate,
} from '../utils/dateUtils';
import { StatusCell } from './StatusCell';

interface DashboardViewProps {
  projects: Project[];
  teamMembers: TeamMember[];
  assignments: TripAssignment[];
  selectedYear: number | 'all';
  onEditAssignment: (assignment: TripAssignment) => void;
  onNavigateToProjects: (projectId?: string) => void;
}

type SelectableMemberStatus = TripStatus | '대기';

export function DashboardView({
  projects,
  teamMembers,
  assignments,
  selectedYear,
  onEditAssignment,
  onNavigateToProjects,
}: DashboardViewProps) {
  const [selectedStatuses, setSelectedStatuses] = useState<SelectableMemberStatus[]>(['출장중']);
  const [searchQuery, setSearchQuery] = useState('');
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    isDown: boolean;
    startX: number;
    scrollLeft: number;
    moved: boolean;
  }>({ isDown: false, startX: 0, scrollLeft: 0, moved: false });
  const [isDraggingTimeline, setIsDraggingTimeline] = useState(false);

  const visibleProjectIds = useMemo(() => {
    return new Set(
      projects
        .filter((p) => selectedYear === 'all' || p.year === selectedYear)
        .map((p) => p.id)
    );
  }, [projects, selectedYear]);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => visibleProjectIds.has(a.projectId));
  }, [assignments, visibleProjectIds]);

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    projects.forEach((p) => map.set(p.id, p));
    return map;
  }, [projects]);

  // Per-DSC-member summary
  const memberSummaries = useMemo(() => {
    return teamMembers.map((member) => {
      const memberTrips = filteredAssignments.filter(
        (a) =>
          a.personType === 'internal' &&
          (a.teamMemberId === member.id || a.name === member.name)
      );

      let plannedDays = 0;
      let actualDays = 0;
      let hasActive = false;
      let hasPreparing = false;
      let hasCompleted = false;

      for (const t of memberTrips) {
        plannedDays += calculatePlannedDaysWithExtension(
          t.plannedStartDate,
          t.plannedEndDate,
          t.extendedStartDate,
          t.extendedEndDate,
          getAssignmentExtensions(t)
        );
        actualDays += calculateTripDays(t.actualStartDate, t.actualEndDate);
        if (t.status === '출장중') hasActive = true;
        else if (t.status === '준비중') hasPreparing = true;
        else if (t.status === '완료') hasCompleted = true;
      }

      const currentStatus: TripStatus | '대기' = hasActive
        ? '출장중'
        : hasPreparing
          ? '준비중'
          : hasCompleted
            ? '완료'
            : '대기';

      const primaryTrip =
        memberTrips.find((t) => t.status === '출장중') ||
        memberTrips.find((t) => t.status === '준비중') ||
        memberTrips[memberTrips.length - 1] ||
        null;

      return {
        member,
        trips: memberTrips,
        primaryTrip,
        primaryProject: primaryTrip ? projectMap.get(primaryTrip.projectId) || null : null,
        plannedDays,
        actualDays,
        currentStatus,
      };
    });
  }, [teamMembers, filteredAssignments, projectMap]);

  // Flattened 1-row-per-project list for the status table
  const memberTripRows = useMemo(() => {
    const rows: Array<{
      rowKey: string;
      member: TeamMember;
      trip: TripAssignment | null;
      project: Project | null;
      status: TripStatus | '대기';
      plannedDays: number;
      actualDays: number;
      isFirstForMember: boolean;
      memberTripCount: number;
    }> = [];

    for (const { member, trips } of memberSummaries) {
      if (trips.length === 0) {
        rows.push({
          rowKey: `${member.id}_none`,
          member,
          trip: null,
          project: null,
          status: '대기',
          plannedDays: 0,
          actualDays: 0,
          isFirstForMember: true,
          memberTripCount: 0,
        });
      } else {
        const sortedTrips = [...trips].sort((a, b) => {
          const pA = projectMap.get(a.projectId);
          const pB = projectMap.get(b.projectId);
          if (pA && pB && pA.year !== pB.year) return pA.year - pB.year;
          if (pA && pB && pA.order !== pB.order) return pA.order - pB.order;
          return a.plannedStartDate.localeCompare(b.plannedStartDate);
        });

        sortedTrips.forEach((trip, idx) => {
          rows.push({
            rowKey: trip.id,
            member,
            trip,
            project: projectMap.get(trip.projectId) || null,
            status: trip.status,
            plannedDays: calculateTripDays(trip.plannedStartDate, trip.plannedEndDate),
            actualDays: calculateTripDays(trip.actualStartDate, trip.actualEndDate),
            isFirstForMember: idx === 0,
            memberTripCount: sortedTrips.length,
          });
        });
      }
    }

    return rows;
  }, [memberSummaries, projectMap]);

  const toggleStatusFilter = (status: SelectableMemberStatus) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
  };

  const filteredMemberTripRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memberTripRows.filter((item) => {
      const matchStatus =
        selectedStatuses.length === 0 || selectedStatuses.includes(item.status);
      const matchQuery =
        !q ||
        item.member.name.toLowerCase().includes(q) ||
        (item.trip?.task || '').toLowerCase().includes(q) ||
        (item.project &&
          `${item.project.vehicleModel} ${item.project.stage} ${item.project.destination}`
            .toLowerCase()
            .includes(q));
      return matchStatus && matchQuery;
    });
  }, [memberTripRows, selectedStatuses, searchQuery]);

  // Destination & Project summary (exclude projects where all assigned members are 완료)
  const destinationStats = useMemo(() => {
    const projectCompletionMap = new Map<string, { total: number; completed: number }>();
    for (const a of filteredAssignments) {
      const counts = projectCompletionMap.get(a.projectId) || { total: 0, completed: 0 };
      counts.total += 1;
      if (a.status === '완료') counts.completed += 1;
      projectCompletionMap.set(a.projectId, counts);
    }

    const map = new Map<
      string,
      {
        key: string;
        destination: string;
        projectLabels: string[];
        totalPeople: number;
        internalPeople: number;
        activeCount: number;
        preparingCount: number;
        completedCount: number;
        plannedDays: number;
      }
    >();

    for (const a of filteredAssignments) {
      const prjCounts = projectCompletionMap.get(a.projectId);
      if (prjCounts && prjCounts.total > 0 && prjCounts.completed === prjCounts.total) {
        continue;
      }

      const prj = projectMap.get(a.projectId);
      if (!prj) continue;
      const key = `${prj.destination}__${prj.stage}`;
      const entry = map.get(key) || {
        key,
        destination: prj.destination,
        projectLabels: [],
        totalPeople: 0,
        internalPeople: 0,
        activeCount: 0,
        preparingCount: 0,
        completedCount: 0,
        plannedDays: 0,
      };
      const projectLabel = [prj.vehicleModel, prj.stage].filter(Boolean).join(' ').trim();
      if (projectLabel && !entry.projectLabels.includes(projectLabel)) {
        entry.projectLabels.push(projectLabel);
      }
      entry.totalPeople += 1;
      if (a.personType === 'internal') entry.internalPeople += 1;
      if (a.status === '출장중') entry.activeCount += 1;
      if (a.status === '준비중') entry.preparingCount += 1;
      if (a.status === '완료') entry.completedCount += 1;
      entry.plannedDays += calculatePlannedDaysWithExtension(
        a.plannedStartDate,
        a.plannedEndDate,
        a.extendedStartDate,
        a.extendedEndDate,
        getAssignmentExtensions(a)
      );
      map.set(key, entry);
    }

    return Array.from(map.values())
      .filter((d) => d.completedCount < d.totalPeople)
      .sort((a, b) => b.totalPeople - a.totalPeople);
  }, [filteredAssignments, projectMap]);

  const MONTH_WIDTH_PX = 165;

  const timelineWindow = useMemo(() => {
    let minYear = 2026;
    let maxYear = 2027;

    for (const a of filteredAssignments) {
      const extDates = getAssignmentExtensions(a).flatMap((e) => [e.startDate, e.endDate]);
      for (const dStr of [
        a.plannedStartDate,
        a.plannedEndDate,
        ...extDates,
        a.actualStartDate,
        a.actualEndDate,
      ]) {
        const d = parseLocalDate(dStr);
        if (d) {
          if (d.getFullYear() < minYear) minYear = d.getFullYear();
          if (d.getFullYear() > maxYear) maxYear = d.getFullYear();
        }
      }
    }

    const months: Array<{
      label: string;
      year: number;
      month: number;
      start: Date;
      end: Date;
    }> = [];

    for (let y = minYear; y <= maxYear; y++) {
      for (let m = 0; m < 12; m++) {
        months.push({
          label: `${y}.${String(m + 1).padStart(2, '0')}`,
          year: y,
          month: m,
          start: new Date(y, m, 1),
          end: new Date(y, m + 1, 1),
        });
      }
    }

    const start = months[0].start;
    const end = months[months.length - 1].end;
    const totalMs = end.getTime() - start.getTime();
    return { start, end, totalMs, months };
  }, [filteredAssignments]);

  const scrollToYearMonth = (year: number, monthZeroBased: number, smooth = true) => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const idx = timelineWindow.months.findIndex(
      (m) => m.year === year && m.month === monthZeroBased
    );
    if (idx === -1) return;
    el.scrollTo({
      left: Math.max(0, idx * MONTH_WIDTH_PX),
      behavior: smooth ? 'smooth' : 'auto',
    });
  };

  useEffect(() => {
    scrollToYearMonth(2026, 9, false);
  }, [timelineWindow.months.length]);

  const handlePanByMonths = (deltaMonths: number) => {
    const el = timelineScrollRef.current;
    if (!el) return;
    el.scrollBy({
      left: deltaMonths * MONTH_WIDTH_PX,
      behavior: 'smooth',
    });
  };

  const handleTimelineMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = timelineScrollRef.current;
    if (!el) return;
    dragStateRef.current = {
      isDown: true,
      startX: e.pageX - el.offsetLeft,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
    setIsDraggingTimeline(true);
  };

  const handleTimelineMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.isDown) return;
    const el = timelineScrollRef.current;
    if (!el) return;
    e.preventDefault();
    const x = e.pageX - el.offsetLeft;
    const walk = x - dragStateRef.current.startX;
    if (Math.abs(walk) > 4) {
      dragStateRef.current.moved = true;
    }
    el.scrollLeft = dragStateRef.current.scrollLeft - walk;
  };

  const handleTimelineMouseUpOrLeave = () => {
    if (!dragStateRef.current.isDown) return;
    dragStateRef.current.isDown = false;
    setIsDraggingTimeline(false);
    setTimeout(() => {
      dragStateRef.current.moved = false;
    }, 0);
  };

  const computeBarPercent = (sStr: string, eStr: string) => {
    const s = parseLocalDate(sStr);
    const e = parseLocalDate(eStr);
    if (!s || !e) return null;
    const wStart = timelineWindow.start.getTime();
    const wEnd = timelineWindow.end.getTime();
    const sTime = Math.max(wStart, s.getTime());
    const eTime = Math.min(wEnd, e.getTime() + 86400000);
    if (eTime <= wStart || sTime >= wEnd || eTime <= sTime) return null;
    const left = ((sTime - wStart) / timelineWindow.totalMs) * 100;
    const width = ((eTime - sTime) / timelineWindow.totalMs) * 100;
    return { left: `${left}%`, width: `${Math.max(width, 0.4)}%` };
  };

  const todayDate = useMemo(() => new Date(), []);
  const todayLabel = `${todayDate.getMonth() + 1}/${todayDate.getDate()}`;

  const todayMarkerLeft = useMemo(() => {
    const t = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate()
    ).getTime();
    const wStart = timelineWindow.start.getTime();
    const wEnd = timelineWindow.end.getTime();
    if (t < wStart || t > wEnd) return null;
    return `${((t - wStart) / timelineWindow.totalMs) * 100}%`;
  }, [timelineWindow, todayDate]);

  return (
    <div className="space-y-6">
      {/* Main Team Member Overseas Trip Status Table */}
      <section className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
        <div className="px-5 py-4 border-b border-[rgba(242,239,235,0.1)] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-[#f2efeb]">
              선행기술팀 인원 전체 해외출장 현황
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="이름, 업무, 출장지 검색"
                className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-48 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[rgba(0,0,0,0.2)] rounded border border-[rgba(242,239,235,0.1)]">
              <button
                type="button"
                onClick={() => setSelectedStatuses([])}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  selectedStatuses.length === 0
                    ? 'bg-[#3b82f6] text-white shadow-xs'
                    : 'text-[rgba(242,239,235,0.6)] hover:text-[#f2efeb]'
                }`}
              >
                전체
              </button>
              {(['출장중', '준비중', '완료', '대기'] as SelectableMemberStatus[]).map((st) => {
                const isSelected = selectedStatuses.includes(st);
                const buttonColorClass =
                  st === '출장중'
                    ? isSelected
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-emerald-400 hover:text-emerald-300 hover:bg-emerald-600/15'
                    : st === '준비중'
                      ? isSelected
                        ? 'bg-amber-100/90 text-amber-900 shadow-xs'
                        : 'text-amber-200/85 hover:text-amber-100 hover:bg-amber-100/15'
                      : isSelected
                        ? 'bg-[#3b82f6] text-white shadow-xs'
                        : 'text-[rgba(242,239,235,0.6)] hover:text-[#f2efeb]';

                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleStatusFilter(st)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${buttonColorClass}`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] table-fixed text-left border-collapse">
            <colgroup>
              <col className="w-[14%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[11%]" />
              <col className="w-[17.5%]" />
              <col className="w-[14.5%]" />
              <col className="w-[17%]" />
              <col className="w-[9%]" />
            </colgroup>
            <thead>
              <tr className="bg-[rgba(255,255,255,0.03)] border-b border-[rgba(242,239,235,0.1)] font-mono-num text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.6)]">
                <th className="py-3 px-4 whitespace-nowrap">성명 / 직급</th>
                <th className="py-2.5 px-2 whitespace-nowrap">주 담당업무</th>
                <th className="py-3 px-4 whitespace-nowrap">현재 상태</th>
                <th className="py-2.5 px-2 leading-tight whitespace-nowrap">
                  <div>배정 프로젝트</div>
                  <div className="text-[10px] font-normal">및 출장지</div>
                </th>
                <th className="py-2.5 px-2 whitespace-nowrap">계획일정</th>
                <th className="py-2.5 px-2 whitespace-nowrap">실적일정</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">계획 / 실적 일수</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(242,239,235,0.05)] text-sm">
              {filteredMemberTripRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[rgba(242,239,235,0.4)]">
                    조건에 해당하는 선행기술팀 출장 일정이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredMemberTripRows.map(
                  (
                    { rowKey, member, trip, project, status, plannedDays, actualDays, isFirstForMember },
                    rowIdx
                  ) => {
                    const prevRow = rowIdx > 0 ? filteredMemberTripRows[rowIdx - 1] : null;
                    const isSameMemberAsPrev = prevRow?.member.id === member.id;

                    return (
                      <tr
                        key={rowKey}
                        className={`hover:bg-[rgba(255,255,255,0.02)] transition-colors ${
                          !isSameMemberAsPrev && rowIdx > 0 ? 'border-t border-[rgba(242,239,235,0.1)]' : ''
                        }`}
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div
                            className={
                              isSameMemberAsPrev
                                ? 'font-medium text-[rgba(242,239,235,0.5)]'
                                : 'font-semibold text-[#f2efeb]'
                            }
                          >
                            {member.name}
                          </div>
                          {(!isSameMemberAsPrev || isFirstForMember) && (
                            <div className="text-xs text-[rgba(242,239,235,0.5)]">{member.position}</div>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-2 text-xs text-[rgba(242,239,235,0.8)] truncate"
                          title={trip?.task || undefined}
                        >
                          {trip?.task || '-'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {status === '대기' ? (
                            <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded bg-[rgba(255,255,255,0.05)] text-[rgba(242,239,235,0.6)] border border-[rgba(242,239,235,0.1)]">
                              일정없음
                            </span>
                          ) : (
                            <StatusCell status={status} />
                          )}
                        </td>
                        <td className="py-2.5 px-2">
                          {!project ? (
                            <span className="text-xs text-[rgba(242,239,235,0.4)]">배정된 해외출장 없음</span>
                          ) : (
                            <div className="text-xs leading-snug min-w-0">
                              <button
                                type="button"
                                onClick={() => onNavigateToProjects(project.id)}
                                className="block max-w-full truncate font-medium text-[#f2efeb] hover:text-[#3b82f6] hover:underline"
                                title={`${project.vehicleModel} ${project.stage}`}
                              >
                                {project.vehicleModel} {project.stage}
                              </button>
                              <div
                                className="text-[11px] text-[rgba(242,239,235,0.65)] truncate"
                                title={project.destination}
                              >
                                {project.destination}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-mono-num text-[11px] text-[rgba(242,239,235,0.8)] whitespace-nowrap">
                          {trip ? (
                            <>
                              <div>
                                {formatDateRangeCompact(trip.plannedStartDate, trip.plannedEndDate)}
                              </div>
                              {getAssignmentExtensions(trip)
                                .filter((ext) => ext.startDate || ext.endDate)
                                .map((ext, extIdx) => (
                                  <div key={extIdx} className="text-[10px] text-[#f59e0b] mt-0.5">
                                    {extIdx + 1}차 연장{' '}
                                    {formatDateRangeCompact(ext.startDate, ext.endDate)}
                                  </div>
                                ))}
                            </>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-mono-num text-[11px] text-[#3b82f6] whitespace-nowrap">
                          {trip
                            ? formatDateRangeCompact(trip.actualStartDate, trip.actualEndDate)
                            : '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num whitespace-nowrap">
                          <div className="text-xs font-semibold text-[#f2efeb]">
                            {plannedDays}일 <span className="text-[rgba(242,239,235,0.4)] font-normal">/</span>{' '}
                            <span className="text-[#3b82f6]">{actualDays}일</span>
                          </div>
                          <div className="mt-1 w-24 ml-auto h-1.5 bg-[rgba(255,255,255,0.06)] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#3b82f6] rounded-full"
                              style={{
                                width:
                                  plannedDays > 0
                                    ? `${Math.min(100, Math.round((actualDays / plannedDays) * 100))}%`
                                    : '0%',
                              }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-2 text-right whitespace-nowrap">
                          {trip ? (
                            <button
                              type="button"
                              onClick={() => onEditAssignment(trip)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-1.5 text-xs font-medium text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded transition-colors whitespace-nowrap"
                            >
                              <span>일정 입력</span>
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onNavigateToProjects()}
                              className="text-xs text-[rgba(242,239,235,0.5)] hover:text-[#f2efeb] whitespace-nowrap"
                            >
                              프로젝트 배정
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  }
                )
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom 2-column grid: Timeline Gantt & Destination/Project Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.3fr)_minmax(310px,1fr)] gap-4 lg:gap-6">
        {/* Gantt Timeline */}
        <section className="min-w-0 bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[rgba(242,239,235,0.1)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <h3 className="text-sm font-bold text-[#f2efeb] flex items-center gap-2 whitespace-nowrap">
                <Calendar className="w-4 h-4 text-[#3b82f6]" />
                <span>선행기술팀 해외출장 월별 타임라인</span>
              </h3>
              <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-[rgba(242,239,235,0.65)]">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b] border border-amber-400" />
                  준비중
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#10b981]" />
                  출장중
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#3b82f6]" />
                  완료
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-3.5 h-1 rounded-full bg-white/50" />
                  실적 기간
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-px h-3 bg-[#f59e0b]" />
                  기준일 ({todayLabel})
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-[rgba(0,0,0,0.2)] rounded border border-[rgba(242,239,235,0.1)]">
                <button
                  type="button"
                  onClick={() => handlePanByMonths(-3)}
                  className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-medium text-[rgba(242,239,235,0.8)] hover:bg-[rgba(255,255,255,0.05)] hover:text-white rounded transition-colors whitespace-nowrap"
                  title="과거 3개월로 이동"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>과거</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToYearMonth(todayDate.getFullYear(), Math.max(0, todayDate.getMonth() - 1))
                  }
                  className="px-2.5 py-1 text-xs font-medium bg-[#3b82f6] text-white rounded shadow-xs transition-colors whitespace-nowrap"
                  title="현재 시점으로 이동"
                >
                  현재 ({todayDate.getFullYear()}.{String(todayDate.getMonth() + 1).padStart(2, '0')})
                </button>
                <button
                  type="button"
                  onClick={() => handlePanByMonths(3)}
                  className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-medium text-[rgba(242,239,235,0.8)] hover:bg-[rgba(255,255,255,0.05)] hover:text-white rounded transition-colors whitespace-nowrap"
                  title="미래 3개월로 이동"
                >
                  <span>미래</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="p-5">
            <div
              ref={timelineScrollRef}
              onMouseDown={handleTimelineMouseDown}
              onMouseMove={handleTimelineMouseMove}
              onMouseUp={handleTimelineMouseUpOrLeave}
              onMouseLeave={handleTimelineMouseUpOrLeave}
              className={`overflow-x-auto schedule-scroll select-none pb-2 ${
                isDraggingTimeline ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div style={{ width: `${110 + timelineWindow.months.length * MONTH_WIDTH_PX}px` }}>
                {/* Month Header */}
                <div className="grid grid-cols-[110px_1fr] items-center border-b border-[rgba(242,239,235,0.1)] pb-2 mb-3">
                  <div className="sticky left-0 z-20 bg-[#111113] text-xs font-semibold text-[rgba(242,239,235,0.5)] pr-2">
                    팀원
                  </div>
                  <div
                    className="grid text-xs font-mono-num font-semibold text-[rgba(242,239,235,0.7)]"
                    style={{
                      gridTemplateColumns: `repeat(${timelineWindow.months.length}, ${MONTH_WIDTH_PX}px)`,
                    }}
                  >
                    {timelineWindow.months.map((m) => (
                      <div key={m.label} className="border-l border-[rgba(242,239,235,0.1)] pl-2">
                        {m.label}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Member rows */}
                <div className="space-y-2.5">
                  {memberSummaries.map(({ member, trips, currentStatus }) => (
                    <div key={member.id} className="grid grid-cols-[110px_1fr] items-center">
                      <div
                        className={`sticky left-0 z-20 text-xs truncate py-1 ${
                          currentStatus === '출장중'
                            ? 'bg-[#10b981] text-white font-semibold px-2 rounded-l border-r-4 border-[#111113]'
                            : 'bg-[#111113] text-[#f2efeb] font-medium pr-2'
                        }`}
                      >
                        {member.name}
                      </div>
                      <div className="relative h-7 bg-[rgba(255,255,255,0.01)] rounded border border-[rgba(242,239,235,0.08)]">
                        {/* Grid lines */}
                        <div
                          className="absolute inset-0 grid pointer-events-none"
                          style={{
                            gridTemplateColumns: `repeat(${timelineWindow.months.length}, ${MONTH_WIDTH_PX}px)`,
                          }}
                        >
                          {timelineWindow.months.map((m) => (
                            <div key={m.label} className="border-l border-[rgba(242,239,235,0.06)] h-full" />
                          ))}
                        </div>
                        {/* Today indicator */}
                        {todayMarkerLeft && (
                          <div
                            className="absolute top-0 bottom-0 w-px bg-[#f59e0b] z-10 pointer-events-none"
                            style={{ left: todayMarkerLeft }}
                            title={`오늘 (${todayLabel})`}
                          />
                        )}
                        {trips.map((t) => {
                          const prj = projectMap.get(t.projectId);
                          const pPos = computeBarPercent(t.plannedStartDate, t.plannedEndDate);
                          const extList = getAssignmentExtensions(t).filter(
                            (ext) => ext.startDate && ext.endDate
                          );
                          const aPos = computeBarPercent(t.actualStartDate, t.actualEndDate);
                          const colorClass =
                            t.status === '완료'
                              ? 'bg-[#3b82f6]/90 border-blue-500 text-white'
                              : t.status === '출장중'
                                ? 'bg-[#10b981]/90 border-emerald-500 text-white'
                                : 'bg-[#f59e0b]/90 border-amber-500 text-black';
                          const extTitle =
                            extList.length > 0
                              ? extList
                                  .map(
                                    (ext, idx) =>
                                      ` / ${idx + 1}차 연장 ${ext.startDate} ~ ${ext.endDate}`
                                  )
                                  .join('')
                              : '';

                          return (
                            <div key={t.id}>
                              {pPos && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (dragStateRef.current.moved) return;
                                    onEditAssignment(t);
                                  }}
                                  title={`${prj?.vehicleModel || ''} (${t.plannedStartDate} ~ ${t.plannedEndDate}${extTitle})`}
                                  className={`absolute top-1 h-5 rounded text-[10px] font-medium px-1.5 truncate border transition-opacity hover:opacity-90 ${colorClass}`}
                                  style={pPos}
                                >
                                  {prj?.vehicleModel} {prj?.destination.split(' ')[0]}
                                </button>
                              )}
                              {extList.map((ext, extIdx) => {
                                const extPos = computeBarPercent(ext.startDate, ext.endDate);
                                if (!extPos) return null;
                                return (
                                  <button
                                    key={extIdx}
                                    type="button"
                                    onClick={() => {
                                      if (dragStateRef.current.moved) return;
                                      onEditAssignment(t);
                                    }}
                                    title={`${extIdx + 1}차 연장일정 (${ext.startDate} ~ ${ext.endDate})`}
                                    className="absolute top-1 h-5 rounded-r bg-[#f59e0b]/45 border border-dashed border-[#f59e0b] pointer-events-auto"
                                    style={extPos}
                                  />
                                );
                              })}
                              {aPos && (
                                <div
                                  className="absolute bottom-0.5 h-1 rounded-full bg-white/50 pointer-events-none"
                                  style={aPos}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Destination & Project Breakdown */}
        <section className="min-w-0 bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[rgba(242,239,235,0.1)]">
            <h3 className="text-sm font-bold text-[#f2efeb] whitespace-nowrap">
              출장지별 인원 현황
            </h3>
          </div>
          <div className="p-4 space-y-3.5 flex-1">
            {destinationStats.length === 0 ? (
              <div className="text-xs text-[rgba(242,239,235,0.4)] text-center py-8">
                진행 중이거나 예정된 출장 현황이 없습니다.
              </div>
            ) : (
              destinationStats.map((d) => {
                const segments = [
                  {
                    key: 'active',
                    label: '출장중',
                    count: d.activeCount,
                    stroke: '#10b981',
                    dotClass: 'bg-[#10b981]',
                    textClass: 'text-[#10b981]',
                  },
                  {
                    key: 'preparing',
                    label: '준비중',
                    count: d.preparingCount,
                    stroke: '#f59e0b',
                    dotClass: 'bg-[#f59e0b]',
                    textClass: 'text-[#f59e0b]',
                  },
                  {
                    key: 'completed',
                    label: '완료',
                    count: d.completedCount,
                    stroke: '#3b82f6',
                    dotClass: 'bg-[#3b82f6]',
                    textClass: 'text-[#3b82f6]',
                  },
                ].filter((s) => s.count > 0);

                const size = 68;
                const strokeWidth = 9;
                const center = size / 2;
                const radius = (size - strokeWidth) / 2;
                const circumference = 2 * Math.PI * radius;
                let cumulativeLen = 0;

                return (
                  <div
                    key={d.key}
                    className="flex items-center gap-3.5 pb-3.5 border-b border-[rgba(242,239,235,0.06)] last:border-b-0 last:pb-0"
                  >
                    <div
                      className="relative shrink-0"
                      style={{ width: size, height: size }}
                      title={`총 ${d.totalPeople}명 (팀 ${d.internalPeople}명) · 계획 ${d.plannedDays}일`}
                    >
                      <svg
                        width={size}
                        height={size}
                        viewBox={`0 0 ${size} ${size}`}
                        className="-rotate-90"
                        aria-label={`${d.destination} 인원 분포 도넛 그래프`}
                      >
                        <circle
                          cx={center}
                          cy={center}
                          r={radius}
                          fill="none"
                          stroke="rgba(242,239,235,0.08)"
                          strokeWidth={strokeWidth}
                        />
                        {segments.map((seg) => {
                          const segLen = (seg.count / d.totalPeople) * circumference;
                          const dashLength = Math.max(
                            1,
                            segLen - (segments.length > 1 ? 1.5 : 0)
                          );
                          const dashOffset = -cumulativeLen;
                          cumulativeLen += segLen;

                          return (
                            <circle
                              key={seg.key}
                              cx={center}
                              cy={center}
                              r={radius}
                              fill="none"
                              stroke={seg.stroke}
                              strokeWidth={strokeWidth}
                              strokeDasharray={`${dashLength} ${circumference}`}
                              strokeDashoffset={dashOffset}
                              strokeLinecap="butt"
                            >
                              <title>
                                {seg.label} {seg.count}명 (
                                {Math.round((seg.count / d.totalPeople) * 100)}%)
                              </title>
                            </circle>
                          );
                        })}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none font-mono-num">
                        <span className="text-[11px] font-bold text-[#f2efeb] leading-none">
                          {d.totalPeople}명
                        </span>
                        <span className="text-[9px] text-[rgba(242,239,235,0.55)] leading-none mt-0.5">
                          팀 {d.internalPeople}
                        </span>
                      </div>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className="min-w-0 truncate text-xs font-semibold text-[#f2efeb]"
                          title={`${d.destination}${d.projectLabels.length > 0 ? ` (${d.projectLabels.join(', ')})` : ''}`}
                        >
                          {d.destination}
                          {d.projectLabels.length > 0 && (
                            <span className="ml-1 text-[11px] font-medium text-[#93c5fd]">
                              ({d.projectLabels.join(', ')})
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] font-mono-num font-semibold text-[rgba(242,239,235,0.85)] whitespace-nowrap shrink-0">
                          계획 {d.plannedDays}일
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num font-semibold">
                        {segments.map((seg) => (
                          <span
                            key={seg.key}
                            className={`inline-flex items-center gap-1 ${seg.textClass}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${seg.dotClass}`} />
                            <span>
                              {seg.label} {seg.count}명
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
