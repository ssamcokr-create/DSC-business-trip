import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, X, ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { Project, TeamMember, TripAssignment } from '../types/trip';
import { calculateTripDays, generateId } from '../utils/dateUtils';

interface TeamMembersViewProps {
  teamMembers: TeamMember[];
  projects: Project[];
  assignments: TripAssignment[];
  searchQuery: string;
  openAddSignal: number;
  onSaveMember: (member: TeamMember, isNew: boolean) => void;
  onDeleteMember: (memberId: string) => void;
  onNavigateToProject: (projectId: string) => void;
}

export function TeamMembersView({
  teamMembers,
  projects,
  assignments,
  searchQuery,
  openAddSignal,
  onSaveMember,
  onDeleteMember,
  onNavigateToProject,
}: TeamMembersViewProps) {
  const [nameSortOrder, setNameSortOrder] = useState<'asc' | 'desc' | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const lastAddSignalRef = useRef(openAddSignal);

  const [name, setName] = useState('');
  const [position, setPosition] = useState('');
  const [defaultTask, setDefaultTask] = useState('');
  const [phone, setPhone] = useState('');
  const [active, setActive] = useState(true);
  const [note, setNote] = useState('');

  const projectMap = useMemo(() => {
    const m = new Map<string, Project>();
    projects.forEach((p) => m.set(p.id, p));
    return m;
  }, [projects]);

  const openAdd = () => {
    setEditingMember(null);
    setName('');
    setPosition('선임연구원');
    setDefaultTask('');
    setPhone('');
    setActive(true);
    setNote('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (openAddSignal !== lastAddSignalRef.current) {
      lastAddSignalRef.current = openAddSignal;
      openAdd();
    }
  }, [openAddSignal]);

  const openEdit = (m: TeamMember) => {
    setEditingMember(m);
    setName(m.name);
    setPosition(m.position);
    setDefaultTask(m.defaultTask);
    setPhone(m.phone);
    setActive(m.active);
    setNote(m.note);
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const member: TeamMember = {
      id: editingMember ? editingMember.id : generateId('tm'),
      name: name.trim(),
      position: position.trim() || '연구원',
      defaultTask: defaultTask.trim(),
      phone: phone.trim(),
      active,
      note: note.trim(),
    };
    onSaveMember(member, !editingMember);
    setModalOpen(false);
  };

  const handleToggleNameSort = () => {
    setNameSortOrder((prev) => (prev === null ? 'asc' : prev === 'asc' ? 'desc' : null));
  };

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = teamMembers.filter(
      (m) =>
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.position.toLowerCase().includes(q) ||
        m.defaultTask.toLowerCase().includes(q)
    );

    if (!nameSortOrder) return list;

    return [...list].sort((a, b) => {
      const cmp = a.name.localeCompare(b.name, 'ko');
      return nameSortOrder === 'asc' ? cmp : -cmp;
    });
  }, [teamMembers, searchQuery, nameSortOrder]);

  return (
    <div className="space-y-5">
      <div className="w-fit max-w-full bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table-fixed w-[768px] text-left border-collapse text-xs">
            <colgroup>
              <col className="w-[40px]" />
              <col className="w-[70px]" />
              <col className="w-[82px]" />
              <col className="w-[110px]" />
              <col className="w-[110px]" />
              <col className="w-[132px]" />
              <col className="w-[92px]" />
              <col className="w-[80px]" />
              <col className="w-[52px]" />
            </colgroup>
            <thead>
              <tr className="bg-[rgba(255,255,255,0.03)] border-b border-[rgba(242,239,235,0.1)] font-mono-num text-[11px] font-semibold text-[rgba(242,239,235,0.6)]">
                <th className="py-2 px-1 text-center whitespace-nowrap">순번</th>
                <th className="py-2 px-1.5 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={handleToggleNameSort}
                    className={`inline-flex items-center gap-0.5 hover:text-[#f2efeb] transition-colors ${
                      nameSortOrder ? 'text-[#3b82f6] font-bold' : ''
                    }`}
                  >
                    <span>성명</span>
                    {nameSortOrder === 'asc' ? (
                      <ArrowUp className="w-3 h-3" />
                    ) : nameSortOrder === 'desc' ? (
                      <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-[rgba(242,239,235,0.4)]" />
                    )}
                  </button>
                </th>
                <th className="py-2 px-1.5 whitespace-nowrap">직급/직책</th>
                <th className="py-2 px-1.5 whitespace-nowrap">주 담당업무</th>
                <th className="py-2 px-1.5 whitespace-nowrap">연락처</th>
                <th className="py-2 px-1.5 whitespace-nowrap">배정 프로젝트</th>
                <th className="py-2 px-1.5 text-right leading-tight whitespace-nowrap">
                  누적<br />계획/실적
                </th>
                <th className="py-2 px-1.5 whitespace-nowrap">비고</th>
                <th className="py-2 px-1.5 text-right whitespace-nowrap">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(242,239,235,0.05)]">
              {filteredMembers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-[rgba(242,239,235,0.4)]">
                    등록된 선행기술팀 인원이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredMembers.map((member, index) => {
                  const trips = assignments.filter(
                    (a) =>
                      a.personType === 'internal' &&
                      (a.teamMemberId === member.id || a.name === member.name)
                  );
                  const plannedDays = trips.reduce(
                    (sum, t) => sum + calculateTripDays(t.plannedStartDate, t.plannedEndDate),
                    0
                  );
                  const actualDays = trips.reduce(
                    (sum, t) => sum + calculateTripDays(t.actualStartDate, t.actualEndDate),
                    0
                  );
                  const tripsByYear = new Map<number, Array<{ tripId: string; project: Project }>>();
                  trips.forEach((t) => {
                    const p = projectMap.get(t.projectId);
                    if (!p) return;
                    const list = tripsByYear.get(p.year) || [];
                    list.push({ tripId: t.id, project: p });
                    tripsByYear.set(p.year, list);
                  });
                  const sortedYearEntries = Array.from(tripsByYear.entries()).sort(
                    ([yearA], [yearB]) => yearB - yearA
                  );

                  return (
                    <tr key={member.id} className="hover:bg-[rgba(255,255,255,0.02)] transition-colors">
                      <td className="py-2 px-1 text-center text-xs font-mono-num text-[rgba(242,239,235,0.5)] whitespace-nowrap">
                        {index + 1}
                      </td>
                      <td className="py-2 px-1.5 whitespace-nowrap truncate" title={member.name}>
                        <div className="font-semibold text-[#f2efeb] truncate">{member.name}</div>
                        {!member.active && (
                          <span className="text-[10px] text-[rgba(242,239,235,0.4)]">비활성</span>
                        )}
                      </td>
                      <td
                        className="py-2 px-1.5 text-xs text-[rgba(242,239,235,0.8)] truncate"
                        title={member.position || undefined}
                      >
                        {member.position}
                      </td>
                      <td
                        className="py-2 px-1.5 text-xs text-[rgba(242,239,235,0.8)] truncate"
                        title={member.defaultTask || undefined}
                      >
                        {member.defaultTask || '-'}
                      </td>
                      <td
                        className="py-2 px-1.5 text-[11px] font-mono-num text-[rgba(242,239,235,0.7)] whitespace-nowrap truncate"
                        title={member.phone || undefined}
                      >
                        {member.phone || '-'}
                      </td>
                      <td className="py-2 px-1.5 overflow-hidden">
                        {sortedYearEntries.length === 0 ? (
                          <span className="text-xs text-[rgba(242,239,235,0.4)]">-</span>
                        ) : (
                          <div className="space-y-1 text-[11px] leading-tight">
                            {sortedYearEntries.map(([year, items]) => (
                              <div key={year} className="flex items-start gap-1.5 min-w-0">
                                <span className="shrink-0 font-mono-num text-[10px] font-semibold text-[rgba(242,239,235,0.55)] pt-[1px]">
                                  {year}
                                </span>
                                <div className="flex flex-wrap gap-x-1 gap-y-0.5 min-w-0">
                                  {items.map(({ tripId, project: p }) => (
                                    <button
                                      key={tripId}
                                      type="button"
                                      onClick={() => onNavigateToProject(p.id)}
                                      className="max-w-full truncate text-left text-[#3b82f6] hover:underline"
                                      title={`${p.vehicleModel} ${p.stage}`}
                                    >
                                      {p.vehicleModel} {p.stage}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-1.5 text-right text-[11px] font-mono-num whitespace-nowrap">
                        <span className="font-semibold text-[#f2efeb]">{plannedDays}일</span>
                        <span className="text-[rgba(242,239,235,0.4)] mx-0.5">/</span>
                        <span className="font-semibold text-[#3b82f6]">{actualDays}일</span>
                      </td>
                      <td
                        className="py-2 px-1.5 text-xs text-[rgba(242,239,235,0.6)] truncate"
                        title={member.note || undefined}
                      >
                        {member.note || '-'}
                      </td>
                      <td className="py-2 px-1 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => openEdit(member)}
                            className="p-1 text-[rgba(242,239,235,0.6)] hover:text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded"
                            title="수정"
                            aria-label="팀원 수정"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteMember(member.id)}
                            className="p-1 text-[rgba(242,239,235,0.4)] hover:text-rose-400 hover:bg-rose-500/10 rounded"
                            title="삭제"
                            aria-label="팀원 삭제"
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
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="fixed inset-0" onClick={() => setModalOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="team-modal-title"
            className="relative z-10 w-full max-w-md bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
              <h3 id="team-modal-title" className="text-sm font-bold text-[#f2efeb]">
                {editingMember ? '선행기술팀 인원 수정' : '선행기술팀 인원 추가'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">성명</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="홍길동"
                    className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">직급 / 직책</label>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="예: 책임연구원, 선임연구원"
                    className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">주 담당업무</label>
                <input
                  type="text"
                  value={defaultTask}
                  onChange={(e) => setDefaultTask(e.target.value)}
                  placeholder="예: 셋업총괄, ROBOT 티칭 및 시운전"
                  className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">연락처</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="010-0000-0000"
                  className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">비고</label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[rgba(242,239,235,0.8)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded bg-black/40 border-[rgba(242,239,235,0.3)] text-[#3b82f6] focus:ring-[#3b82f6]"
                />
                <span>활성 인원 (프로젝트 배정 목록에 표시)</span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[rgba(242,239,235,0.1)]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded shadow-xs"
                >
                  {editingMember ? '수정 저장' : '인원 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
