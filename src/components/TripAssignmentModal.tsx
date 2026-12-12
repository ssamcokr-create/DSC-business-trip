import React, { useState, useEffect, useMemo } from 'react';
import { X, Copy, Calendar, Plus, Trash2 } from 'lucide-react';
import { Project, TeamMember, TripAssignment, TripExtension, VendorPerson } from '../types/trip';
import {
  calculatePlannedDaysWithExtension,
  calculateTripDays,
  computeAutoTripStatus,
  formatNextDateStr,
  getAssignmentExtensions,
  getEffectivePlannedEnd,
  getEffectivePlannedStart,
  isBeforePlannedPeriod,
  isPlannedPeriodExceeded,
} from '../utils/dateUtils';

interface TripAssignmentModalProps {
  assignment: TripAssignment | null;
  project: Project | null;
  teamMembers: TeamMember[];
  vendors: VendorPerson[];
  onClose: () => void;
  onSave: (updated: TripAssignment) => void;
}

const CUSTOM_OPTION = '__custom__';

export function TripAssignmentModal({
  assignment,
  project,
  teamMembers,
  vendors,
  onClose,
  onSave,
}: TripAssignmentModalProps) {
  const [form, setForm] = useState<TripAssignment | null>(assignment);
  const [isCustomCompany, setIsCustomCompany] = useState(false);
  const [isCustomName, setIsCustomName] = useState(false);

  const vendorCompanies = useMemo(() => {
    const set = new Set(
      vendors.map((v) => v.company.trim()).filter((c) => Boolean(c) && c !== '디에스시')
    );
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [vendors]);

  const registeredCompanies = useMemo(() => ['디에스시', ...vendorCompanies], [vendorCompanies]);

  useEffect(() => {
    if (!assignment) {
      setForm(null);
      setIsCustomCompany(false);
      setIsCustomName(false);
      return;
    }

    const hydratedExtensions = getAssignmentExtensions(assignment);
    const effectiveStart = getEffectivePlannedStart(
      assignment.plannedStartDate,
      assignment.extendedStartDate,
      hydratedExtensions
    );
    const effectiveEnd = getEffectivePlannedEnd(
      assignment.plannedEndDate,
      assignment.extendedStartDate,
      assignment.extendedEndDate,
      hydratedExtensions
    );
    const isBefore = isBeforePlannedPeriod(effectiveStart);
    const shouldAutoFillActual =
      !isBefore &&
      !assignment.actualStartDate &&
      !assignment.actualEndDate &&
      Boolean(effectiveStart || effectiveEnd) &&
      isPlannedPeriodExceeded(effectiveEnd);

    const syncedForm: TripAssignment = {
      ...assignment,
      extensions: hydratedExtensions,
      extendedStartDate: hydratedExtensions[0]?.startDate || '',
      extendedEndDate: hydratedExtensions[0]?.endDate || '',
      actualStartDate: isBefore
        ? ''
        : shouldAutoFillActual
          ? effectiveStart
          : assignment.actualStartDate,
      actualEndDate: isBefore
        ? ''
        : shouldAutoFillActual
          ? effectiveEnd
          : assignment.actualEndDate,
      actualHeadcount: isBefore
        ? 0
        : shouldAutoFillActual
          ? 1
          : assignment.actualHeadcount,
      status: computeAutoTripStatus(
        assignment.plannedStartDate,
        assignment.plannedEndDate,
        assignment.status,
        new Date(),
        assignment.extendedStartDate,
        assignment.extendedEndDate,
        hydratedExtensions
      ),
    };
    setForm(syncedForm);

    const companyExists = registeredCompanies.includes(syncedForm.company);
    setIsCustomCompany(!companyExists && Boolean(syncedForm.company));

    if (syncedForm.company === '디에스시') {
      const hasMember = teamMembers.some((m) => m.name === syncedForm.name);
      setIsCustomName(!hasMember);
    } else if (companyExists) {
      const hasVendor = vendors.some(
        (v) => v.company === syncedForm.company && v.name === syncedForm.name
      );
      setIsCustomName(!hasVendor);
    } else {
      setIsCustomName(true);
    }
  }, [assignment, registeredCompanies, teamMembers, vendors]);

  if (!form) return null;

  const extensions = getAssignmentExtensions(form);
  const basePlannedDays = calculateTripDays(form.plannedStartDate, form.plannedEndDate);
  const totalPlannedDays = calculatePlannedDaysWithExtension(
    form.plannedStartDate,
    form.plannedEndDate,
    form.extendedStartDate,
    form.extendedEndDate,
    extensions
  );
  const extensionDays = Math.max(0, totalPlannedDays - basePlannedDays);
  const actualDays = calculateTripDays(form.actualStartDate, form.actualEndDate);
  const diffDays = actualDays - totalPlannedDays;

  const updateScheduleDates = (
    nextPlanStart: string,
    nextPlanEnd: string,
    nextExtensions: TripExtension[]
  ) => {
    const oldExtensions = getAssignmentExtensions(form);
    const oldEffectiveStart = getEffectivePlannedStart(
      form.plannedStartDate,
      form.extendedStartDate,
      oldExtensions
    );
    const oldEffectiveEnd = getEffectivePlannedEnd(
      form.plannedEndDate,
      form.extendedStartDate,
      form.extendedEndDate,
      oldExtensions
    );

    const firstExt = nextExtensions[0];
    const nextEffectiveStart = getEffectivePlannedStart(
      nextPlanStart,
      firstExt?.startDate,
      nextExtensions
    );
    const nextEffectiveEnd = getEffectivePlannedEnd(
      nextPlanEnd,
      firstExt?.startDate,
      firstExt?.endDate,
      nextExtensions
    );

    const nextStatus = computeAutoTripStatus(
      nextPlanStart,
      nextPlanEnd,
      form.status,
      new Date(),
      firstExt?.startDate,
      firstExt?.endDate,
      nextExtensions
    );
    const isBefore = isBeforePlannedPeriod(nextEffectiveStart);
    const isExceeded =
      !isBefore &&
      Boolean(nextEffectiveStart || nextEffectiveEnd) &&
      isPlannedPeriodExceeded(nextEffectiveEnd);
    const matchedOldPlanned =
      (form.actualStartDate === oldEffectiveStart && form.actualEndDate === oldEffectiveEnd) ||
      (form.actualStartDate === form.plannedStartDate &&
        form.actualEndDate === form.plannedEndDate);

    setForm({
      ...form,
      plannedStartDate: nextPlanStart,
      plannedEndDate: nextPlanEnd,
      extensions: nextExtensions,
      extendedStartDate: firstExt?.startDate || '',
      extendedEndDate: firstExt?.endDate || '',
      actualStartDate: isBefore
        ? ''
        : isExceeded
          ? nextEffectiveStart
          : matchedOldPlanned
            ? ''
            : form.actualStartDate,
      actualEndDate: isBefore
        ? ''
        : isExceeded
          ? nextEffectiveEnd
          : matchedOldPlanned
            ? ''
            : form.actualEndDate,
      actualHeadcount: isBefore
        ? 0
        : isExceeded
          ? 1
          : matchedOldPlanned
            ? 0
            : form.actualHeadcount,
      status: nextStatus,
    });
  };

  const handleAddExtension = () => {
    const lastEndCandidate =
      [...extensions]
        .reverse()
        .find((ext) => Boolean(ext.endDate || ext.startDate))
        ?.endDate ||
      [...extensions]
        .reverse()
        .find((ext) => Boolean(ext.startDate))
        ?.startDate ||
      form.plannedEndDate;

    const suggestedStart = lastEndCandidate ? formatNextDateStr(lastEndCandidate) : '';
    updateScheduleDates(form.plannedStartDate, form.plannedEndDate, [
      ...extensions,
      { startDate: suggestedStart, endDate: '' },
    ]);
  };

  const handleUpdateExtension = (
    idx: number,
    field: 'startDate' | 'endDate',
    value: string
  ) => {
    const nextExtensions = extensions.map((ext, i) =>
      i === idx ? { ...ext, [field]: value } : ext
    );
    updateScheduleDates(form.plannedStartDate, form.plannedEndDate, nextExtensions);
  };

  const handleRemoveExtension = (idx: number) => {
    const nextExtensions = extensions.filter((_, i) => i !== idx);
    updateScheduleDates(form.plannedStartDate, form.plannedEndDate, nextExtensions);
  };

  const handleCopyPlannedToActual = () => {
    setForm((prev) => {
      if (!prev) return null;
      const extList = getAssignmentExtensions(prev);
      const effectiveStart = getEffectivePlannedStart(
        prev.plannedStartDate,
        prev.extendedStartDate,
        extList
      );
      const effectiveEnd = getEffectivePlannedEnd(
        prev.plannedEndDate,
        prev.extendedStartDate,
        prev.extendedEndDate,
        extList
      );
      return {
        ...prev,
        actualStartDate: effectiveStart,
        actualEndDate: effectiveEnd,
        actualHeadcount: effectiveStart || effectiveEnd ? 1 : 0,
      };
    });
  };

  const handleClearActual = () => {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            actualStartDate: '',
            actualEndDate: '',
            actualHeadcount: 0,
          }
        : null
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCompany = form.company.trim();
    if (!trimmedCompany) return;
    const hasActual = Boolean(form.actualStartDate || form.actualEndDate);
    const cleanedExtensions = extensions.filter((ext) => ext.startDate || ext.endDate);
    onSave({
      ...form,
      company: trimmedCompany,
      name: form.name.trim() || '미정',
      extensions: cleanedExtensions,
      extendedStartDate: cleanedExtensions[0]?.startDate || '',
      extendedEndDate: cleanedExtensions[0]?.endDate || '',
      actualHeadcount: hasActual ? 1 : 0,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="trip-modal-title"
        className="relative z-10 h-full w-full max-w-xl bg-[#18181b] text-[#f2efeb] shadow-2xl border-l border-[rgba(242,239,235,0.15)] flex flex-col"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
          <div>
            <h2 id="trip-modal-title" className="text-sm font-bold text-[#f2efeb]">
              개인별 계획·실적 일정 및 상세 입력
            </h2>
            {project && (
              <p className="text-xs text-[rgba(242,239,235,0.5)] mt-0.5">
                {project.year} · {project.vehicleModel} {project.stage} · {project.destination}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-white/10"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form id="trip-assignment-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {(() => {
            const candidatePeople: Array<{
              id: string;
              name: string;
              defaultTask: string;
              subLabel?: string;
            }> =
              isCustomCompany
                ? []
                : form.company === '디에스시'
                  ? teamMembers.map((m) => ({
                      id: m.id,
                      name: m.name,
                      defaultTask: m.defaultTask,
                      subLabel: m.position,
                    }))
                  : vendors
                      .filter((v) => v.company === form.company)
                      .map((v) => ({
                        id: v.id,
                        name: v.name,
                        defaultTask: v.defaultTask,
                        subLabel: v.specialty,
                      }));

            const handleCompanySelectChange = (value: string) => {
              if (value === CUSTOM_OPTION) {
                setIsCustomCompany(true);
                setIsCustomName(true);
                setForm({
                  ...form,
                  personType: 'vendor',
                  teamMemberId: undefined,
                  vendorPersonId: undefined,
                  company: registeredCompanies.includes(form.company) ? '' : form.company,
                });
                return;
              }

              setIsCustomCompany(false);
              if (value === '디에스시') {
                const matchedMember =
                  teamMembers.find((m) => m.name === form.name) || teamMembers[0];
                if (matchedMember) {
                  setIsCustomName(false);
                  setForm({
                    ...form,
                    personType: 'internal',
                    company: '디에스시',
                    name: matchedMember.name,
                    teamMemberId: matchedMember.id,
                    vendorPersonId: undefined,
                    task: form.task.trim() ? form.task : matchedMember.defaultTask,
                  });
                } else {
                  setIsCustomName(true);
                  setForm({
                    ...form,
                    personType: 'internal',
                    company: '디에스시',
                    teamMemberId: undefined,
                    vendorPersonId: undefined,
                  });
                }
                return;
              }

              const companyVendors = vendors.filter((v) => v.company === value);
              const matchedVendor =
                companyVendors.find((v) => v.name === form.name) || companyVendors[0];
              if (matchedVendor) {
                setIsCustomName(false);
                setForm({
                  ...form,
                  personType: 'vendor',
                  company: value,
                  name: matchedVendor.name,
                  teamMemberId: undefined,
                  vendorPersonId: matchedVendor.id,
                  task: form.task.trim() ? form.task : matchedVendor.defaultTask,
                });
              } else {
                setIsCustomName(true);
                setForm({
                  ...form,
                  personType: 'vendor',
                  company: value,
                  teamMemberId: undefined,
                  vendorPersonId: undefined,
                });
              }
            };

            const handleNameSelectChange = (value: string) => {
              if (value === CUSTOM_OPTION) {
                setIsCustomName(true);
                setForm({
                  ...form,
                  teamMemberId: undefined,
                  vendorPersonId: undefined,
                  name: candidatePeople.some((p) => p.name === form.name) ? '' : form.name,
                });
                return;
              }

              setIsCustomName(false);
              const picked = candidatePeople.find((p) => p.id === value);
              if (!picked) return;
              if (form.company === '디에스시') {
                setForm({
                  ...form,
                  personType: 'internal',
                  name: picked.name,
                  teamMemberId: picked.id,
                  vendorPersonId: undefined,
                  task: form.task.trim() ? form.task : picked.defaultTask,
                });
              } else {
                setForm({
                  ...form,
                  personType: 'vendor',
                  name: picked.name,
                  teamMemberId: undefined,
                  vendorPersonId: picked.id,
                  task: form.task.trim() ? form.task : picked.defaultTask,
                });
              }
            };

            const selectedCompanyValue = isCustomCompany
              ? CUSTOM_OPTION
              : registeredCompanies.includes(form.company)
                ? form.company
                : CUSTOM_OPTION;

            const selectedPersonId = isCustomName
              ? CUSTOM_OPTION
              : candidatePeople.find(
                  (p) =>
                    p.id === (form.company === '디에스시' ? form.teamMemberId : form.vendorPersonId) ||
                    p.name === form.name
                )?.id || CUSTOM_OPTION;

            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)]">
                    소속 / 업체명
                  </label>
                  <select
                    value={selectedCompanyValue}
                    onChange={(e) => handleCompanySelectChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  >
                    <option value="디에스시">디에스시 (선행기술팀)</option>
                    {vendorCompanies.map((company) => (
                      <option key={company} value={company}>
                        {company}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>직접 입력</option>
                  </select>
                  {isCustomCompany && (
                    <input
                      type="text"
                      required
                      value={form.company}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          personType: e.target.value.trim() === '디에스시' ? 'internal' : 'vendor',
                          company: e.target.value,
                        })
                      }
                      placeholder="업체명 직접 입력"
                      className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)]">
                    성명
                  </label>
                  {!isCustomCompany && candidatePeople.length > 0 && (
                    <select
                      value={selectedPersonId}
                      onChange={(e) => handleNameSelectChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                    >
                      {candidatePeople.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}
                          {person.subLabel ? ` (${person.subLabel})` : ''}
                        </option>
                      ))}
                      <option value={CUSTOM_OPTION}>직접 입력</option>
                    </select>
                  )}
                  {(isCustomCompany || isCustomName || candidatePeople.length === 0) && (
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="성명 직접 입력 (예: 홍길동 또는 미정)"
                      className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                    />
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">
                    담당업무
                  </label>
                  <input
                    type="text"
                    value={form.task}
                    onChange={(e) => setForm({ ...form, task: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>
              </div>
            );
          })()}

          <div className="pt-4 border-t border-[rgba(242,239,235,0.1)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f2efeb]">
                <Calendar className="w-4 h-4 text-[#3b82f6]" />
                <span>계획일정 (Plan)</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono-num font-semibold text-[#3b82f6]">
                  출장일수: {totalPlannedDays}일
                  {extensionDays > 0 && (
                    <span className="text-[#f59e0b] ml-1">(연장 +{extensionDays}일)</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleAddExtension}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#f59e0b] bg-[rgba(245,158,11,0.1)] hover:bg-[rgba(245,158,11,0.2)] rounded border border-[rgba(245,158,11,0.3)] transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>{extensions.length + 1}차 연장 추가</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">계획 시작일</label>
                <input
                  type="date"
                  value={form.plannedStartDate}
                  onChange={(e) =>
                    updateScheduleDates(e.target.value, form.plannedEndDate, extensions)
                  }
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-95 [&::-webkit-calendar-picker-indicator]:cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">계획 종료일</label>
                <input
                  type="date"
                  value={form.plannedEndDate}
                  min={form.plannedStartDate || undefined}
                  onChange={(e) =>
                    updateScheduleDates(form.plannedStartDate, e.target.value, extensions)
                  }
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-95 [&::-webkit-calendar-picker-indicator]:cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
            </div>

            {extensions.length > 0 && (
              <div className="p-3 rounded bg-[rgba(245,158,11,0.06)] border border-[rgba(245,158,11,0.25)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#f59e0b]">
                    연장일정 ({extensions.length}차까지 추가됨)
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleAddExtension}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-[#f59e0b] bg-[rgba(245,158,11,0.12)] hover:bg-[rgba(245,158,11,0.22)] rounded border border-[rgba(245,158,11,0.35)] transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{extensions.length + 1}차 연장 추가</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateScheduleDates(form.plannedStartDate, form.plannedEndDate, [])
                      }
                      className="inline-flex items-center gap-1 text-xs text-[rgba(242,239,235,0.55)] hover:text-rose-400 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>전체 삭제</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {extensions.map((ext, idx) => {
                    const extRoundDays = calculateTripDays(ext.startDate, ext.endDate);
                    const prevEndBoundary =
                      idx === 0
                        ? form.plannedEndDate
                        : extensions[idx - 1]?.endDate ||
                          extensions[idx - 1]?.startDate ||
                          form.plannedEndDate;

                    return (
                      <div
                        key={idx}
                        className="p-2.5 rounded bg-black/30 border border-[rgba(245,158,11,0.2)] space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[#f59e0b]">
                              {idx + 1}차 연장
                            </span>
                            {extRoundDays > 0 && (
                              <span className="text-[11px] font-mono-num text-[rgba(245,158,11,0.85)]">
                                +{extRoundDays}일
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveExtension(idx)}
                            className="inline-flex items-center gap-1 text-xs text-[rgba(242,239,235,0.5)] hover:text-rose-400 transition-colors"
                            aria-label={`${idx + 1}차 연장 삭제`}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>삭제</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">
                              {idx + 1}차 연장 시작일
                            </label>
                            <input
                              type="date"
                              value={ext.startDate}
                              onChange={(e) =>
                                handleUpdateExtension(idx, 'startDate', e.target.value)
                              }
                              className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(245,158,11,0.3)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#f59e0b]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">
                              {idx + 1}차 연장 종료일
                            </label>
                            <input
                              type="date"
                              value={ext.endDate}
                              min={ext.startDate || prevEndBoundary || undefined}
                              onChange={(e) =>
                                handleUpdateExtension(idx, 'endDate', e.target.value)
                              }
                              className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(245,158,11,0.3)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#f59e0b]"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[rgba(242,239,235,0.1)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f2efeb]">
                <Calendar className="w-4 h-4 text-[#10b981]" />
                <span>실적일정 (Actual)</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleCopyPlannedToActual}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#3b82f6] bg-[rgba(59,130,246,0.1)] hover:bg-[rgba(59,130,246,0.2)] rounded border border-[rgba(59,130,246,0.3)] transition-colors whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  <span>계획일정 복사</span>
                </button>
                {(form.actualStartDate || form.actualEndDate) && (
                  <button
                    type="button"
                    onClick={handleClearActual}
                    className="text-xs text-[rgba(242,239,235,0.5)] hover:text-white whitespace-nowrap"
                  >
                    초기화
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">실적 시작일</label>
                <input
                  type="date"
                  value={form.actualStartDate}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setForm({
                      ...form,
                      actualStartDate: nextStart,
                      actualHeadcount: nextStart || form.actualEndDate ? 1 : 0,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-95 [&::-webkit-calendar-picker-indicator]:cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">실적 종료일</label>
                <input
                  type="date"
                  value={form.actualEndDate}
                  min={form.actualStartDate || undefined}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    setForm({
                      ...form,
                      actualEndDate: nextEnd,
                      actualHeadcount: form.actualStartDate || nextEnd ? 1 : 0,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:opacity-95 [&::-webkit-calendar-picker-indicator]:cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
            </div>
            <div className="flex items-center justify-between px-3 py-2 bg-black/40 border border-[rgba(242,239,235,0.1)] rounded text-xs">
              <span className="text-[rgba(242,239,235,0.7)]">실적 출장일수 및 계획대비 증감</span>
              <span className="font-mono-num font-semibold text-[#f2efeb]">
                실적 {actualDays}일 · 계획대비{' '}
                <span
                  className={
                    diffDays > 0
                      ? 'text-rose-400'
                      : diffDays < 0
                        ? 'text-sky-400'
                        : 'text-[rgba(242,239,235,0.8)]'
                  }
                >
                  {diffDays > 0 ? `+${diffDays}` : diffDays}일
                </span>
              </span>
            </div>
          </div>

          <div className="pt-4 border-t border-[rgba(242,239,235,0.1)] space-y-3">
            <div className="text-sm font-semibold text-[#f2efeb]">비용 내역 (원)</div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">식대비</label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={form.costs.meal}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      costs: { ...form.costs, meal: Math.max(0, Number(e.target.value)) },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">숙박비</label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={form.costs.lodging}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      costs: { ...form.costs, lodging: Math.max(0, Number(e.target.value)) },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">렌트비</label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={form.costs.rental}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      costs: { ...form.costs, rental: Math.max(0, Number(e.target.value)) },
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[rgba(242,239,235,0.1)] space-y-3">
            <div className="text-sm font-semibold text-[#f2efeb]">지그 및 설비 구분</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">지그</label>
                <input
                  type="text"
                  value={form.jig}
                  placeholder="예: O, 중량지그"
                  onChange={(e) => setForm({ ...form, jig: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">CO2 설비</label>
                <input
                  type="text"
                  value={form.equipment.co2}
                  placeholder="O 또는 내용"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      equipment: { ...form.equipment, co2: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">SPOT 설비</label>
                <input
                  type="text"
                  value={form.equipment.spot}
                  placeholder="O 또는 내용"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      equipment: { ...form.equipment, spot: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb]"
                />
              </div>
              <div>
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">LASER 설비</label>
                <input
                  type="text"
                  value={form.equipment.laser}
                  placeholder="O 또는 내용"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      equipment: { ...form.equipment, laser: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[rgba(242,239,235,0.6)] mb-1">조립 & 검사</label>
                <input
                  type="text"
                  value={form.equipment.assemblyInspection}
                  placeholder="O 또는 내용"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      equipment: { ...form.equipment, assemblyInspection: e.target.value },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb]"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[rgba(242,239,235,0.1)]">
            <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">비고</label>
            <textarea
              rows={2}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="특이사항 또는 변경 사유 입력"
              className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
            />
          </div>
        </form>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[rgba(242,239,235,0.1)] bg-[rgba(0,0,0,0.3)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5 whitespace-nowrap"
          >
            취소
          </button>
          <button
            type="submit"
            form="trip-assignment-form"
            className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded whitespace-nowrap shadow-xs"
          >
            일정 저장
          </button>
        </div>
      </div>
    </div>
  );
}
