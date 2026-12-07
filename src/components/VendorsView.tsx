import React, { useMemo, useState } from 'react';
import {
  Plus,
  Copy,
  Pencil,
  Trash2,
  Search,
  X,
  UserPlus,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { Project, TripAssignment, VendorPerson } from '../types/trip';
import { generateId } from '../utils/dateUtils';

interface VendorsViewProps {
  vendors: VendorPerson[];
  projects: Project[];
  assignments: TripAssignment[];
  onSaveVendor: (vendor: VendorPerson, isNew: boolean) => void;
  onDeleteVendor: (vendorId: string) => void;
  onAssignVendorToProject: (vendor: VendorPerson, projectId: string) => void;
}

export function VendorsView({
  vendors,
  projects,
  assignments,
  onSaveVendor,
  onDeleteVendor,
  onAssignVendorToProject,
}: VendorsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [sortField, setSortField] = useState<'company' | 'name' | null>(null);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const [modalOpen, setModalOpen] = useState(false);
  const [modalTitle, setModalTitle] = useState('협력업체 인원 등록');
  const [editingVendorId, setEditingVendorId] = useState<string | null>(null);

  const [company, setCompany] = useState('');
  const [name, setName] = useState('');
  const [defaultTask, setDefaultTask] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');

  // Quick assign modal
  const [assigningVendor, setAssigningVendor] = useState<VendorPerson | null>(null);
  const [targetProjectId, setTargetProjectId] = useState('');

  const companies = useMemo(() => {
    const set = new Set(vendors.map((v) => v.company));
    return Array.from(set).sort();
  }, [vendors]);

  const handleToggleSort = (field: 'company' | 'name') => {
    if (sortField !== field) {
      setSortField(field);
      setSortOrder('asc');
    } else if (sortOrder === 'asc') {
      setSortOrder('desc');
    } else {
      setSortField(null);
    }
  };

  const filteredVendors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = vendors.filter((v) => {
      const matchCompany = companyFilter === 'all' || v.company === companyFilter;
      const matchQuery =
        !q ||
        v.company.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        v.defaultTask.toLowerCase().includes(q) ||
        v.specialty.toLowerCase().includes(q);
      return matchCompany && matchQuery;
    });

    if (!sortField) return list;

    return [...list].sort((a, b) => {
      const valA = sortField === 'company' ? a.company : a.name;
      const valB = sortField === 'company' ? b.company : b.name;
      const cmp = valA.localeCompare(valB, 'ko');
      if (cmp !== 0) {
        return sortOrder === 'asc' ? cmp : -cmp;
      }
      const secA = sortField === 'company' ? a.name : a.company;
      const secB = sortField === 'company' ? b.name : b.company;
      return secA.localeCompare(secB, 'ko');
    });
  }, [vendors, companyFilter, searchQuery, sortField, sortOrder]);

  const openAdd = () => {
    setEditingVendorId(null);
    setModalTitle('협력업체 인원 신규 등록');
    setCompany(companyFilter !== 'all' ? companyFilter : '');
    setName('');
    setDefaultTask('');
    setSpecialty('');
    setPhone('');
    setNote('');
    setModalOpen(true);
  };

  const openEdit = (v: VendorPerson) => {
    setEditingVendorId(v.id);
    setModalTitle('협력업체 인원 수정');
    setCompany(v.company);
    setName(v.name);
    setDefaultTask(v.defaultTask);
    setSpecialty(v.specialty);
    setPhone(v.phone);
    setNote(v.note);
    setModalOpen(true);
  };

  const openCopy = (v: VendorPerson) => {
    setEditingVendorId(null);
    setModalTitle(`기존 내용 복사 등록 (${v.company})`);
    setCompany(v.company);
    setName(v.name === '미정' ? '미정' : `${v.name} (복사)`);
    setDefaultTask(v.defaultTask);
    setSpecialty(v.specialty);
    setPhone(v.phone);
    setNote(v.note);
    setModalOpen(true);
  };

  const handleInstantDuplicate = (v: VendorPerson) => {
    const cloned: VendorPerson = {
      ...v,
      id: generateId('vp'),
      name: v.name === '미정' ? '미정' : `${v.name} (복사)`,
    };
    onSaveVendor(cloned, true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim()) return;
    const vendor: VendorPerson = {
      id: editingVendorId || generateId('vp'),
      company: company.trim(),
      name: name.trim() || '미정',
      defaultTask: defaultTask.trim(),
      specialty: specialty.trim(),
      phone: phone.trim(),
      note: note.trim(),
    };
    onSaveVendor(vendor, !editingVendorId);
    setModalOpen(false);
  };

  const handleConfirmAssign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningVendor || !targetProjectId) return;
    onAssignVendorToProject(assigningVendor, targetProjectId);
    setAssigningVendor(null);
  };

  return (
    <div className="space-y-5">
      <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-[#f2efeb]">협력업체 인원 명단 관리</h2>
          <p className="text-xs text-[rgba(242,239,235,0.5)] mt-0.5">
            업체 인원 명단을 생성하고 기존 내용을 복사하여 빠르게 추가·수정·삭제할 수 있습니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="업체명, 성명, 업무 검색"
              className="pl-8 pr-3 py-1.5 text-xs bg-[rgba(0,0,0,0.3)] border border-[rgba(242,239,235,0.15)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.4)] w-48 focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
            />
          </div>

          <select
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
          >
            <option value="all">전체 업체 ({vendors.length}명)</option>
            {companies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded transition-colors whitespace-nowrap shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>업체 인원 추가</span>
          </button>
        </div>
      </div>

      <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(242,239,235,0.1)] rounded overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[rgba(255,255,255,0.03)] border-b border-[rgba(242,239,235,0.1)] font-mono-num text-xs font-semibold text-[rgba(242,239,235,0.6)]">
                <th className="py-3 px-3 text-center whitespace-nowrap w-14">순번</th>
                <th className="py-3 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('company')}
                    className={`inline-flex items-center gap-1 hover:text-[#f2efeb] transition-colors ${
                      sortField === 'company' ? 'text-[#3b82f6] font-bold' : ''
                    }`}
                  >
                    <span>업체명</span>
                    {sortField === 'company' ? (
                      sortOrder === 'asc' ? (
                        <ArrowUp className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5" />
                      )
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)]" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('name')}
                    className={`inline-flex items-center gap-1 hover:text-[#f2efeb] transition-colors ${
                      sortField === 'name' ? 'text-[#3b82f6] font-bold' : ''
                    }`}
                  >
                    <span>성명</span>
                    {sortField === 'name' ? (
                      sortOrder === 'asc' ? (
                        <ArrowUp className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5" />
                      )
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-[rgba(242,239,235,0.4)]" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-4 whitespace-nowrap">담당업무</th>
                <th className="py-3 px-4 whitespace-nowrap">설비 / 분야</th>
                <th className="py-3 px-4 whitespace-nowrap">연락처</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">투입 횟수</th>
                <th className="py-3 px-4 whitespace-nowrap">비고</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">관리 (복사 / 수정 / 삭제)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(242,239,235,0.05)]">
              {filteredVendors.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-[rgba(242,239,235,0.4)]">
                    등록된 협력업체 인원이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredVendors.map((vendor, index) => {
                  const assignedCount = assignments.filter(
                    (a) =>
                      a.personType === 'vendor' &&
                      (a.vendorPersonId === vendor.id ||
                        (a.company === vendor.company &&
                          a.name !== '미정' &&
                          a.name === vendor.name))
                  ).length;

                  return (
                    <tr key={vendor.id} className="hover:bg-[rgba(255,255,255,0.02)] transition-colors">
                      <td className="py-3 px-3 text-center text-xs font-mono-num text-[rgba(242,239,235,0.5)] whitespace-nowrap">
                        {index + 1}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#f2efeb] whitespace-nowrap">
                        {vendor.company}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            vendor.name === '미정'
                              ? 'text-[rgba(242,239,235,0.4)] font-medium'
                              : 'font-medium text-[rgba(242,239,235,0.9)]'
                          }
                        >
                          {vendor.name}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-[rgba(242,239,235,0.8)]">{vendor.defaultTask || '-'}</td>
                      <td className="py-3 px-4 text-xs text-[rgba(242,239,235,0.7)] whitespace-nowrap">
                        {vendor.specialty || '-'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono-num text-[rgba(242,239,235,0.7)] whitespace-nowrap">
                        {vendor.phone || '-'}
                      </td>
                      <td className="py-3 px-4 text-center text-xs font-mono-num text-[rgba(242,239,235,0.8)] whitespace-nowrap">
                        {assignedCount}건
                      </td>
                      <td className="py-3 px-4 text-xs text-[rgba(242,239,235,0.6)] max-w-[160px] truncate">
                        {vendor.note || '-'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAssigningVendor(vendor);
                              setTargetProjectId(projects[0]?.id || '');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded transition-colors whitespace-nowrap"
                            title="프로젝트에 즉시 배정"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>배정</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openCopy(vendor)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#10b981] hover:bg-[rgba(16,185,129,0.1)] rounded transition-colors whitespace-nowrap"
                            title="기존 내용을 복사하여 새 인원 입력"
                          >
                            <Copy className="w-3 h-3" />
                            <span>내용 복사</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInstantDuplicate(vendor)}
                            className="px-2 py-1 text-[11px] font-medium text-[rgba(242,239,235,0.8)] hover:bg-white/5 rounded transition-colors whitespace-nowrap"
                            title="즉시 1명 복제"
                          >
                            즉시복제
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(vendor)}
                            className="p-1.5 text-[rgba(242,239,235,0.6)] hover:text-[#3b82f6] hover:bg-[rgba(59,130,246,0.1)] rounded"
                            title="수정"
                            aria-label="업체 인원 수정"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteVendor(vendor.id)}
                            className="p-1.5 text-[rgba(242,239,235,0.4)] hover:text-rose-400 hover:bg-rose-500/10 rounded"
                            title="삭제"
                            aria-label="업체 인원 삭제"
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

      {/* Add / Edit / Copy Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="fixed inset-0" onClick={() => setModalOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="vendor-modal-title"
            className="relative z-10 w-full max-w-md bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
              <h3 id="vendor-modal-title" className="text-sm font-bold text-[#f2efeb]">
                {modalTitle}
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
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">업체명</label>
                  <input
                    type="text"
                    required
                    list="vendor-company-suggestions"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="예: 누리ECS, 다올이엔지"
                    className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                  <datalist id="vendor-company-suggestions">
                    {companies.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">
                    성명 (비워두면 미정)
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="성명 또는 미정"
                    className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">담당업무</label>
                <input
                  type="text"
                  value={defaultTask}
                  onChange={(e) => setDefaultTask(e.target.value)}
                  placeholder="예: 부스 셋업, PLC 배선"
                  className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">설비 / 분야</label>
                  <input
                    type="text"
                    value={specialty}
                    onChange={(e) => setSpecialty(e.target.value)}
                    placeholder="예: PLC/제어, LASER 설비"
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
                  저장
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Vendor to Project Modal */}
      {assigningVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div
            className="fixed inset-0"
            onClick={() => setAssigningVendor(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 w-full max-w-md bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
              <h3 className="text-sm font-bold text-[#f2efeb]">프로젝트에 인원 배정</h3>
              <button
                type="button"
                onClick={() => setAssigningVendor(null)}
                className="p-1.5 rounded text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmAssign} className="p-6 space-y-4">
              <div className="p-3 bg-black/40 border border-[rgba(242,239,235,0.1)] rounded text-xs space-y-1">
                <div className="font-semibold text-[#f2efeb]">
                  {assigningVendor.company} · {assigningVendor.name}
                </div>
                <div className="text-[rgba(242,239,235,0.6)]">{assigningVendor.defaultTask || '담당업무 미지정'}</div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">
                  배정할 프로젝트 선택
                </label>
                <select
                  required
                  value={targetProjectId}
                  onChange={(e) => setTargetProjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.year} · {p.vehicleModel} {p.stage} ({p.destination})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[rgba(242,239,235,0.1)]">
                <button
                  type="button"
                  onClick={() => setAssigningVendor(null)}
                  className="px-4 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded shadow-xs"
                >
                  프로젝트에 배정
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
