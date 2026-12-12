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

type MemberFilterStatus = 'all' | TripStatus | '대기';

export function DashboardView({
  projects,
  teamMembers,
  assignments,
  selectedYear,
  onEditAssignment,
  onNavigateToProjects,
}: DashboardViewProps) {
  const [memberFilter, setMemberFilter] = useState<MemberFilterStatus>('all');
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

  // Overall KPIs (all personnel + internal DSC breakdown)
  const kpi = useMemo(() => {
    let plannedHeadcount = 0;
    let actualHeadcount = 0;
    let plannedDays = 0;
    let actualDays = 0;
    let preparingCount = 0;
    let activeCount = 0;
    let completedCount = 0;
    let internalPlannedDays = 0;
    let internalActualDays = 0;

    for (const a of filteredAssignments) {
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
      if (a.personType === 'internal') {
        internalPlannedDays += pDays;
        internalActualDays += aDays;
      }
      if (a.status === '준비중') preparingCount += 1;
      else if (a.status === '출장중') activeCount += 1;
      else if (a.status === '완료') completedCount += 1;
    }

    return {
      totalRows: filteredAssignments.length,
      plannedHeadcount,
      actualHeadcount,
      plannedDays,
      actualDays,
      diffDays: actualDays - plannedDays,
      preparingCount,
      activeCount,
      completedCount,
      internalPlannedDays,
      internalActualDays,
    };
  }, [filteredAssignments]);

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
            plannedDays: calculatePlannedDaysWithExtension(
              trip.plannedStartDate,
              trip.plannedEndDate,
              trip.extendedStartDate,
              trip.extendedEndDate,
              getAssignmentExtensions(trip)
            ),
            actualDays: calculateTripDays(trip.actualStartDate, trip.actualEndDate),
            isFirstForMember: idx === 0,
            memberTripCount: sortedTrips.length,
          });
        });
      }
    }

    return rows;
  }, [memberSummaries, projectMap]);

  const filteredMemberTripRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memberTripRows.filter((item) => {
      const matchStatus = memberFilter === 'all' || item.status === memberFilter;
      const matchQuery =
        !q ||
        item.member.name.toLowerCase().includes(q) ||
        (item.trip?.task || item.member.defaultTask).toLowerCase().includes(q) ||
        (item.project &&
          `${item.project.vehicleModel} ${item.project.stage} ${item.project.destination}`
            .toLowerCase()
            .includes(q));
      return matchStatus && matchQuery;
    });
  }, [memberTripRows, memberFilter, searchQuery]);

  // Destination & Project summary
  const destinationStats = useMemo(() => {
    const map = new Map<
      string,
      {
        destination: string;
        totalPeople: number;
        internalPeople: number;
        activeCount: number;
        preparingCount: number;
        completedCount: number;
        plannedDays: number;
      }
    >();

    for (const a of filteredAssignments) {
      const prj = projectMap.get(a.projectId);
      if (!prj) continue;
      const key = prj.destination;
      const entry = map.get(key) || {
        destination: key,
        totalPeople: 0,
        internalPeople: 0,
        activeCount: 0,
        preparingCount: 0,
        completedCount: 0,
        plannedDays: 0,
      };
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

    return Array.from(map.values()).sort((a, b) => b.totalPeople - a.totalPeople);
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
      {/* Top 6-column KPI strip */}
      <section aria-label="핵심 요약 지표" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">출장 인원 (계획/실적)</div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono-num">
            <span className="text-2xl font-bold text-[#f2efeb]">{kpi.plannedHeadcount}</span>
            <span className="text-sm text-[rgba(242,239,235,0.4)]">/</span>
            <span className="text-lg font-semibold text-[#3b82f6]">{kpi.actualHeadcount}</span>
            <span className="text-xs text-[rgba(242,239,235,0.5)] ml-0.5">명</span>
          </div>
          <div className="mt-1 text-[11px] text-[rgba(242,239,235,0.5)] font-mono-num">
            총 배정 행 {kpi.totalRows}건
          </div>
        </div>

        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">총 출장일수 (계획)</div>
          <div className="mt-2 flex items-baseline gap-1 font-mono-num">
            <span className="text-2xl font-bold text-[#f2efeb]">
              {kpi.plannedDays.toLocaleString()}
            </span>
            <span className="text-xs text-[rgba(242,239,235,0.5)]">일</span>
          </div>
          <div className="mt-1 text-[11px] text-[rgba(242,239,235,0.5)] font-mono-num">
            선행기술팀 {kpi.internalPlannedDays.toLocaleString()}일
          </div>
        </div>

        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">총 출장일수 (실적)</div>
          <div className="mt-2 flex items-baseline gap-1 font-mono-num">
            <span className="text-2xl font-bold text-[#f2efeb]">
              {kpi.actualDays.toLocaleString()}
            </span>
            <span className="text-xs text-[rgba(242,239,235,0.5)]">일</span>
          </div>
          <div className="mt-1 text-[11px] font-mono-num text-[rgba(242,239,235,0.5)]">
            계획대비{' '}
            <span className={kpi.diffDays >= 0 ? 'text-[#f2efeb]' : 'text-blue-400'}>
              {kpi.diffDays > 0 ? `+${kpi.diffDays}` : kpi.diffDays}일
            </span>
          </div>
        </div>

        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">출장중 (진행)</div>
          <div className="mt-2 flex items-baseline gap-1 font-mono-num">
            <span className="text-2xl font-bold text-[#10b981]">{kpi.activeCount}</span>
            <span className="text-xs text-[rgba(242,239,235,0.5)]">명</span>
          </div>
          <div className="mt-1 text-[11px] text-[rgba(242,239,235,0.5)]">
            선행기술팀 {memberSummaries.filter((m) => m.currentStatus === '출장중').length}명 파견중
          </div>
        </div>

        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">준비중 (예정)</div>
          <div className="mt-2 flex items-baseline gap-1 font-mono-num">
            <span className="text-2xl font-bold text-[#f59e0b]">{kpi.preparingCount}</span>
            <span className="text-xs text-[rgba(242,239,235,0.5)]">명</span>
          </div>
          <div className="mt-1 text-[11px] text-[rgba(242,239,235,0.5)]">
            선행기술팀 {memberSummaries.filter((m) => m.currentStatus === '준비중').length}명 예정
          </div>
        </div>

        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded p-4">
          <div className="text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.5)]">완료 (복귀)</div>
          <div className="mt-2 flex items-baseline gap-1 font-mono-num">
            <span className="text-2xl font-bold text-[#3b82f6]">{kpi.completedCount}</span>
            <span className="text-xs text-[rgba(242,239,235,0.5)]">명</span>
          </div>
          <div className="mt-1 text-[11px] text-[rgba(242,239,235,0.5)]">
            실적 정산 및 복귀 완료
          </div>
        </div>
      </section>

      {/* Main Team Member Overseas Trip Status Table */}
      <section className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
        <div className="px-5 py-4 border-b border-[rgba(242,239,235,0.1)] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-[#f2efeb]">
              선행기술팀 인원 전체 해외출장 현황
            </h2>
            <p className="text-xs text-[rgba(242,239,235,0.5)] mt-0.5">
              소속 인원별 현재 출장 상태, 배정 프로젝트, 계획·실적 출장일수를 한눈에 확인하고 일정을 수정할 수 있습니다.
            </p>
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
              {(['all', '출장중', '준비중', '완료', '대기'] as MemberFilterStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setMemberFilter(st)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    memberFilter === st
                      ? 'bg-[#3b82f6] text-white shadow-xs'
                      : 'text-[rgba(242,239,235,0.6)] hover:text-[#f2efeb]'
                  }`}
                >
                  {st === 'all' ? '전체' : st}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[rgba(255,255,255,0.03)] border-b border-[rgba(242,239,235,0.1)] font-mono-num text-[11px] uppercase tracking-wider text-[rgba(242,239,235,0.6)]">
                <th className="py-3 px-4 whitespace-nowrap">성명 / 직급</th>
                <th className="py-3 px-4 whitespace-nowrap">주 담당업무</th>
                <th className="py-3 px-4 whitespace-nowrap">현재 상태</th>
                <th className="py-3 px-4 whitespace-nowrap">배정 프로젝트 및 출장지</th>
                <th className="py-3 px-4 whitespace-nowrap">계획일정</th>
                <th className="py-3 px-4 whitespace-nowrap">실적일정</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">계획 / 실적 일수</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">관리</th>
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
                        <td className="py-3 px-4 text-xs text-[rgba(242,239,235,0.8)] whitespace-nowrap">
                          {trip?.task || member.defaultTask || '-'}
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
                        <td className="py-3 px-4 whitespace-nowrap">
                          {!project ? (
                            <span className="text-xs text-[rgba(242,239,235,0.4)]">배정된 해외출장 없음</span>
                          ) : (
                            <div className="flex items-center gap-1.5 text-xs">
                              <button
                                type="button"
                                onClick={() => onNavigateToProjects(project.id)}
                                className="font-medium text-[#f2efeb] hover:text-[#3b82f6] hover:underline whitespace-nowrap"
                              >
                                {project.vehicleModel} {project.stage}
                              </button>
                              <span className="text-[rgba(242,239,235,0.3)]">·</span>
                              <span className="text-[rgba(242,239,235,0.7)] whitespace-nowrap">
                                {project.destination}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-xs text-[rgba(242,239,235,0.8)] whitespace-nowrap">
                          {trip ? (
                            <>
                              <div>
                                {formatDateRangeCompact(trip.plannedStartDate, trip.plannedEndDate)}
                              </div>
                              {getAssignmentExtensions(trip)
                                .filter((ext) => ext.startDate || ext.endDate)
                                .map((ext, extIdx) => (
                                  <div key={extIdx} className="text-[11px] text-[#f59e0b] mt-0.5">
                                    {extIdx + 1}차 연장{' '}
                                    {formatDateRangeCompact(ext.startDate, ext.endDate)}
                                  </div>
                                ))}
                            </>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-xs text-[rgba(242,239,235,0.8)] whitespace-nowrap">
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
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {trip ? (
                            <button
                              type="button"
                              onClick={() => onEditAssignment(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded transition-colors whitespace-nowrap"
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
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Gantt Timeline */}
        <section className="xl:col-span-2 bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
          <div className="px-5 py-4 border-b border-[rgba(242,239,235,0.1)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#f2efeb] flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#3b82f6]" />
                <span>선행기술팀 해외출장 월별 타임라인</span>
              </h3>
              <p className="text-xs text-[rgba(242,239,235,0.5)] mt-0.5">
                화면을 좌우로 드래그하거나 이동 버튼을 눌러 과거·현재·미래 일정을 확인합니다.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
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
                  {memberSummaries.map(({ member, trips }) => (
                    <div key={member.id} className="grid grid-cols-[110px_1fr] items-center">
                      <div className="sticky left-0 z-20 bg-[#111113] text-xs font-medium text-[#f2efeb] truncate pr-2 py-1">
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

            <div className="mt-3 pt-3 border-t border-[rgba(242,239,235,0.1)] flex flex-wrap items-center justify-between gap-4 text-[11px] text-[rgba(242,239,235,0.6)]">
              <div className="flex flex-wrap items-center gap-5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-[#f59e0b] border border-amber-400" />
                  준비중
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-[#10b981]" />
                  출장중
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-[#3b82f6]" />
                  완료
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-1 rounded-full bg-white/50" />
                  실적 기간
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-px h-3 bg-[#f59e0b]" />
                  기준일 ({todayLabel})
                </span>
              </div>
              <span className="text-[rgba(242,239,235,0.4)]">
                좌우 드래그하여 {timelineWindow.months[0]?.label} ~{' '}
                {timelineWindow.months[timelineWindow.months.length - 1]?.label} 이동
              </span>
            </div>
          </div>
        </section>

        {/* Destination & Project Breakdown */}
        <section className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[rgba(242,239,235,0.1)]">
            <h3 className="text-sm font-bold text-[#f2efeb]">출장지별 인원 현황</h3>
            <p className="text-xs text-[rgba(242,239,235,0.5)] mt-0.5">
              해외 거점별 투입 인원(선행기술팀 + 협력업체) 집계
            </p>
          </div>
          <div className="p-5 space-y-4 flex-1">
            {destinationStats.length === 0 ? (
              <div className="text-xs text-[rgba(242,239,235,0.4)] text-center py-8">
                집계할 출장 데이터가 없습니다.
              </div>
            ) : (
              destinationStats.map((d) => (
                <div key={d.destination} className="pb-3 border-b border-[rgba(242,239,235,0.06)] last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#f2efeb]">{d.destination}</span>
                    <span className="text-xs font-mono-num font-semibold text-[rgba(242,239,235,0.9)]">
                      총 {d.totalPeople}명 (팀 {d.internalPeople}명)
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-3 text-[11px] text-[rgba(242,239,235,0.5)] font-mono-num">
                    <span>출장중 {d.activeCount}</span>
                    <span>·</span>
                    <span>준비중 {d.preparingCount}</span>
                    <span>·</span>
                    <span>완료 {d.completedCount}</span>
                    <span>·</span>
                    <span>계획 {d.plannedDays}일</span>
                  </div>
                  <div className="mt-2 h-2 bg-[rgba(255,255,255,0.06)] rounded-full overflow-hidden flex">
                    {d.completedCount > 0 && (
                      <div
                        className="bg-[#3b82f6] h-full"
                        style={{ width: `${(d.completedCount / d.totalPeople) * 100}%` }}
                      />
                    )}
                    {d.activeCount > 0 && (
                      <div
                        className="bg-[#10b981] h-full"
                        style={{ width: `${(d.activeCount / d.totalPeople) * 100}%` }}
                      />
                    )}
                    {d.preparingCount > 0 && (
                      <div
                        className="bg-[#f59e0b] h-full"
                        style={{ width: `${(d.preparingCount / d.totalPeople) * 100}%` }}
                      />
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
