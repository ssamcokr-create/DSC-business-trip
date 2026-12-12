import type { TripAssignment, TripExtension, TripStatus } from '../types/trip';

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * Parse YYYY-MM-DD string in local calendar date without timezone drift
 */
export function parseLocalDate(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Format next calendar day as YYYY-MM-DD
 */
export function formatNextDateStr(dateStr: string): string {
  const d = parseLocalDate(dateStr);
  if (!d) return '';
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const y = next.getFullYear();
  const m = String(next.getMonth() + 1).padStart(2, '0');
  const day = String(next.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getAssignmentExtensions(
  assignment: Pick<TripAssignment, 'extensions' | 'extendedStartDate' | 'extendedEndDate'>
): TripExtension[] {
  if (Array.isArray(assignment.extensions)) {
    return assignment.extensions;
  }
  if (assignment.extendedStartDate || assignment.extendedEndDate) {
    return [
      {
        startDate: assignment.extendedStartDate || '',
        endDate: assignment.extendedEndDate || '',
      },
    ];
  }
  return [];
}

function resolveExtensionList(
  extendedStartDate?: string,
  extendedEndDate?: string,
  extensions?: TripExtension[]
): TripExtension[] {
  if (Array.isArray(extensions)) return extensions;
  if (extendedStartDate || extendedEndDate) {
    return [{ startDate: extendedStartDate || '', endDate: extendedEndDate || '' }];
  }
  return [];
}

export function getEffectivePlannedStart(
  plannedStartDate: string,
  extendedStartDate?: string,
  extensions?: TripExtension[]
): string {
  const extList = resolveExtensionList(extendedStartDate, undefined, extensions);
  const rawDates = [plannedStartDate, ...extList.map((e) => e.startDate)];
  const candidates = rawDates
    .map((str) => ({ str, d: parseLocalDate(str) }))
    .filter((item): item is { str: string; d: Date } => item.d !== null);
  if (candidates.length === 0) {
    return plannedStartDate || extList.find((e) => e.startDate)?.startDate || '';
  }
  candidates.sort((a, b) => a.d.getTime() - b.d.getTime());
  return candidates[0].str;
}

export function getEffectivePlannedEnd(
  plannedEndDate: string,
  extendedStartDate?: string,
  extendedEndDate?: string,
  extensions?: TripExtension[]
): string {
  const extList = resolveExtensionList(extendedStartDate, extendedEndDate, extensions);
  const rawDates = [
    plannedEndDate,
    ...extList.flatMap((e) => [e.startDate, e.endDate]),
  ];
  const candidates = rawDates
    .map((str) => ({ str, d: parseLocalDate(str) }))
    .filter((item): item is { str: string; d: Date } => item.d !== null);
  if (candidates.length === 0) {
    for (let i = extList.length - 1; i >= 0; i -= 1) {
      if (extList[i].endDate || extList[i].startDate) {
        return extList[i].endDate || extList[i].startDate;
      }
    }
    return plannedEndDate || '';
  }
  candidates.sort((a, b) => a.d.getTime() - b.d.getTime());
  return candidates[candidates.length - 1].str;
}

/**
 * Compute automatic trip status based on current local date vs effective planned/extended dates:
 * - Before planned start date -> '준비중'
 * - Within planned/extended start..end dates (inclusive) -> '출장중'
 * - After effective end date -> '완료'
 * - If no planned dates are provided -> keep fallbackStatus
 */
export function computeAutoTripStatus(
  plannedStartDate: string,
  plannedEndDate: string,
  fallbackStatus: TripStatus = '준비중',
  referenceDate: Date = new Date(),
  extendedStartDate?: string,
  extendedEndDate?: string,
  extensions?: TripExtension[]
): TripStatus {
  const effectiveStart = getEffectivePlannedStart(
    plannedStartDate,
    extendedStartDate,
    extensions
  );
  const effectiveEnd = getEffectivePlannedEnd(
    plannedEndDate,
    extendedStartDate,
    extendedEndDate,
    extensions
  );
  const start = parseLocalDate(effectiveStart);
  const end = parseLocalDate(effectiveEnd);
  if (!start && !end) return fallbackStatus;

  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();

  if (start && end) {
    const startMs = start.getTime();
    const endMs = end.getTime();
    if (today < startMs) return '준비중';
    if (today > endMs) return '완료';
    return '출장중';
  }

  if (start) {
    return today < start.getTime() ? '준비중' : '출장중';
  }

  return today > end!.getTime() ? '완료' : '출장중';
}

export function isBeforePlannedPeriod(
  plannedStartDate: string,
  referenceDate: Date = new Date()
): boolean {
  const start = parseLocalDate(plannedStartDate);
  if (!start) return false;
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();
  return today < start.getTime();
}

export function isPlannedPeriodExceeded(
  plannedEndDate: string,
  referenceDate: Date = new Date()
): boolean {
  const end = parseLocalDate(plannedEndDate);
  if (!end) return false;
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();
  return today > end.getTime();
}

export function applyAutoStatuses(
  assignments: TripAssignment[],
  referenceDate: Date = new Date()
): { assignments: TripAssignment[]; changed: boolean } {
  let changed = false;
  const next = assignments.map((a) => {
    const extList = getAssignmentExtensions(a);
    const effectiveStart = getEffectivePlannedStart(
      a.plannedStartDate,
      a.extendedStartDate,
      extList
    );
    const effectiveEnd = getEffectivePlannedEnd(
      a.plannedEndDate,
      a.extendedStartDate,
      a.extendedEndDate,
      extList
    );
    const autoStatus = computeAutoTripStatus(
      a.plannedStartDate,
      a.plannedEndDate,
      a.status,
      referenceDate,
      a.extendedStartDate,
      a.extendedEndDate,
      extList
    );

    let nextActualStart = a.actualStartDate;
    let nextActualEnd = a.actualEndDate;
    let nextActualHeadcount = a.actualHeadcount;

    if (isBeforePlannedPeriod(effectiveStart, referenceDate)) {
      nextActualStart = '';
      nextActualEnd = '';
      nextActualHeadcount = 0;
    } else if (
      !a.actualStartDate &&
      !a.actualEndDate &&
      (effectiveStart || effectiveEnd) &&
      isPlannedPeriodExceeded(effectiveEnd, referenceDate)
    ) {
      nextActualStart = effectiveStart;
      nextActualEnd = effectiveEnd;
      nextActualHeadcount = 1;
    }

    if (
      autoStatus !== a.status ||
      nextActualStart !== a.actualStartDate ||
      nextActualEnd !== a.actualEndDate ||
      nextActualHeadcount !== a.actualHeadcount
    ) {
      changed = true;
      return {
        ...a,
        status: autoStatus,
        actualStartDate: nextActualStart,
        actualEndDate: nextActualEnd,
        actualHeadcount: nextActualHeadcount,
      };
    }
    return a;
  });
  return { assignments: changed ? next : assignments, changed };
}

/**
 * Inclusive day count (e.g., 10/10 ~ 10/14 = 5 days, matching Excel DAYS + 1)
 */
export function calculateTripDays(startStr: string, endStr: string): number {
  const start = parseLocalDate(startStr);
  const end = parseLocalDate(endStr);
  if (!start || !end) return 0;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return 0;
  return Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
}

export function calculatePlannedDaysWithExtension(
  plannedStartDate: string,
  plannedEndDate: string,
  extendedStartDate?: string,
  extendedEndDate?: string,
  extensions?: TripExtension[]
): number {
  const extList = resolveExtensionList(extendedStartDate, extendedEndDate, extensions);
  const intervals: Array<{ startMs: number; endMs: number }> = [];

  const pushInterval = (sStr: string, eStr: string) => {
    const s = parseLocalDate(sStr);
    const e = parseLocalDate(eStr);
    if (!s || !e) return;
    if (e.getTime() < s.getTime()) return;
    intervals.push({ startMs: s.getTime(), endMs: e.getTime() });
  };

  pushInterval(plannedStartDate, plannedEndDate);

  let prevEndForImplicitStart = plannedEndDate;
  for (const ext of extList) {
    if (ext.startDate && ext.endDate) {
      pushInterval(ext.startDate, ext.endDate);
      prevEndForImplicitStart = ext.endDate;
    } else if (!ext.startDate && ext.endDate && prevEndForImplicitStart) {
      const nextDay = formatNextDateStr(prevEndForImplicitStart);
      if (nextDay) {
        pushInterval(nextDay, ext.endDate);
      }
      prevEndForImplicitStart = ext.endDate;
    }
  }

  if (intervals.length === 0) return 0;
  intervals.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const merged: Array<{ startMs: number; endMs: number }> = [intervals[0]];
  const DAY_MS = 1000 * 60 * 60 * 24;

  for (let i = 1; i < intervals.length; i += 1) {
    const curr = intervals[i];
    const last = merged[merged.length - 1];
    if (curr.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }

  return merged.reduce(
    (sum, iv) => sum + Math.round((iv.endMs - iv.startMs) / DAY_MS) + 1,
    0
  );
}

/**
 * Format YYYY-MM-DD into Excel-style "10/9" + weekday "금"
 */
export function formatShortDateWithDay(dateStr: string): { date: string; day: string } | null {
  const d = parseLocalDate(dateStr);
  if (!d) return null;
  const month = d.getMonth() + 1;
  const dayNum = d.getDate();
  const weekday = WEEKDAYS_KO[d.getDay()];
  return {
    date: `${month}/${dayNum}`,
    day: weekday,
  };
}

export function formatDateRangeCompact(startStr: string, endStr: string): string {
  const s = formatShortDateWithDay(startStr);
  const e = formatShortDateWithDay(endStr);
  if (!s && !e) return '-';
  if (s && !e) return `${s.date}(${s.day}) ~`;
  if (!s && e) return `~ ${e.date}(${e.day})`;
  return `${s!.date}(${s!.day}) ~ ${e!.date}(${e!.day})`;
}

export function formatCurrencyKRW(amount: number): string {
  if (!amount) return '-';
  return amount.toLocaleString('ko-KR');
}

export function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
