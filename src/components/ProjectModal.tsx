import React, { useState, useEffect, useMemo } from 'react';
import { X, Plus, Pencil, Trash2, Check, Settings2 } from 'lucide-react';
import { Project } from '../types/trip';

interface ProjectModalProps {
  open: boolean;
  editingProject: Project | null;
  existingProjects: Project[];
  destinationOptions?: string[];
  stageOptions?: string[];
  onUpdateDestinationOptions: (nextOptions: string[]) => void;
  onUpdateStageOptions: (nextOptions: string[]) => void;
  onClose: () => void;
  onSave: (
    data: Omit<Project, 'id' | 'order'>,
    copyFromProjectId?: string
  ) => void;
}

const CUSTOM_OPTION = '__custom__';

interface ManagedOptionSelectProps {
  label: string;
  value: string;
  options: string[];
  placeholder: string;
  emptyOptionLabel: string;
  required?: boolean;
  isCustom: boolean;
  onCustomChange: (next: boolean) => void;
  onChange: (nextValue: string) => void;
  onUpdateOptions: (nextOptions: string[]) => void;
  managerOpen: boolean;
  onToggleManager: () => void;
  resetSignal: number;
}

function ManagedOptionSelect({
  label,
  value,
  options,
  placeholder,
  emptyOptionLabel,
  required = false,
  isCustom,
  onCustomChange,
  onChange,
  onUpdateOptions,
  managerOpen,
  onToggleManager,
  resetSignal,
}: ManagedOptionSelectProps) {
  const [newItemInput, setNewItemInput] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setNewItemInput('');
    setEditingIndex(null);
    setEditingValue('');
    setErrorMsg('');
  }, [resetSignal]);

  const sortedOptions = useMemo(
    () =>
      Array.from(new Set(options.map((item) => item.trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'ko')
      ),
    [options]
  );

  const handleAdd = () => {
    const trimmed = newItemInput.trim();
    if (!trimmed) {
      setErrorMsg('추가할 항목을 입력해 주세요.');
      return;
    }
    if (sortedOptions.includes(trimmed)) {
      setErrorMsg('이미 등록된 항목입니다.');
      return;
    }
    const nextList = [...sortedOptions, trimmed].sort((a, b) => a.localeCompare(b, 'ko'));
    onUpdateOptions(nextList);
    onCustomChange(false);
    onChange(trimmed);
    setNewItemInput('');
    setErrorMsg('');
  };

  const handleConfirmEdit = (idx: number, originalItem: string) => {
    const trimmed = editingValue.trim();
    if (!trimmed) {
      setErrorMsg('수정할 항목 이름을 입력해 주세요.');
      return;
    }
    const duplicate = sortedOptions.some((opt, i) => i !== idx && opt === trimmed);
    if (duplicate) {
      setErrorMsg('이미 등록된 항목입니다.');
      return;
    }
    const nextList = sortedOptions
      .map((opt, i) => (i === idx ? trimmed : opt))
      .sort((a, b) => a.localeCompare(b, 'ko'));
    onUpdateOptions(nextList);
    if (value === originalItem) {
      onChange(trimmed);
    }
    setEditingIndex(null);
    setEditingValue('');
    setErrorMsg('');
  };

  const handleDelete = (itemToDelete: string) => {
    const nextList = sortedOptions.filter((opt) => opt !== itemToDelete);
    onUpdateOptions(nextList);
    if (value === itemToDelete) {
      onChange('');
    }
    setEditingIndex(null);
    setEditingValue('');
    setErrorMsg('');
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] truncate">
          {label}
        </label>
        <button
          type="button"
          onClick={() => {
            onToggleManager();
            setEditingIndex(null);
            setEditingValue('');
            setErrorMsg('');
          }}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
            managerOpen
              ? 'bg-[#3b82f6]/20 text-[#93c5fd] border-[#3b82f6]/50'
              : 'bg-white/5 text-[rgba(242,239,235,0.7)] border-[rgba(242,239,235,0.2)] hover:text-white hover:bg-white/10'
          }`}
        >
          <Settings2 className="w-2.5 h-2.5" />
          <span>{managerOpen ? '닫기' : '관리'}</span>
        </button>
      </div>

      <select
        required={required && !isCustom}
        value={isCustom ? CUSTOM_OPTION : value}
        onChange={(e) => {
          const next = e.target.value;
          if (next === CUSTOM_OPTION) {
            onCustomChange(true);
            onChange(sortedOptions.includes(value) ? '' : value);
            return;
          }
          onCustomChange(false);
          onChange(next);
        }}
        className="w-full px-3 py-2 text-sm border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
      >
        <option value="">{emptyOptionLabel}</option>
        {!isCustom && value && !sortedOptions.includes(value) && (
          <option value={value}>{value} (현재값)</option>
        )}
        {sortedOptions.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value={CUSTOM_OPTION}>직접 입력</option>
      </select>

      {isCustom && (
        <input
          type="text"
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus
          className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.35)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
        />
      )}

      {managerOpen && (
        <div className="p-2.5 rounded bg-black/35 border border-[rgba(242,239,235,0.15)] space-y-2">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newItemInput}
              onChange={(e) => {
                setNewItemInput(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="새 항목 입력 (자동 정렬)"
              className="flex-1 min-w-0 px-2 py-1 text-xs bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.35)] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
            />
            <button
              type="button"
              onClick={handleAdd}
              className="inline-flex items-center gap-0.5 px-2 py-1 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" />
              <span>추가</span>
            </button>
          </div>

          {errorMsg && <div className="text-[11px] text-rose-400">{errorMsg}</div>}

          <div className="max-h-36 overflow-y-auto divide-y divide-[rgba(242,239,235,0.08)] border border-[rgba(242,239,235,0.1)] rounded bg-black/25">
            {sortedOptions.length === 0 ? (
              <div className="px-2.5 py-2.5 text-center text-[11px] text-[rgba(242,239,235,0.45)]">
                등록된 항목이 없습니다.
              </div>
            ) : (
              sortedOptions.map((item, idx) => {
                const isEditingItem = editingIndex === idx;
                return (
                  <div
                    key={`${item}_${idx}`}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 text-xs"
                  >
                    {isEditingItem ? (
                      <>
                        <input
                          type="text"
                          value={editingValue}
                          onChange={(e) => {
                            setEditingValue(e.target.value);
                            if (errorMsg) setErrorMsg('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleConfirmEdit(idx, item);
                            } else if (e.key === 'Escape') {
                              setEditingIndex(null);
                              setEditingValue('');
                              setErrorMsg('');
                            }
                          }}
                          autoFocus
                          className="flex-1 min-w-0 px-1.5 py-0.5 text-xs bg-black/50 border border-[#3b82f6] rounded text-[#f2efeb] focus:outline-none"
                        />
                        <div className="inline-flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleConfirmEdit(idx, item)}
                            className="p-1 text-emerald-400 hover:bg-emerald-500/15 rounded"
                            title="저장"
                            aria-label="항목 수정 저장"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingIndex(null);
                              setEditingValue('');
                              setErrorMsg('');
                            }}
                            className="p-1 text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-white/10 rounded"
                            title="취소"
                            aria-label="항목 수정 취소"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onCustomChange(false);
                            onChange(item);
                          }}
                          className="flex-1 min-w-0 text-left truncate text-[rgba(242,239,235,0.85)] hover:text-[#93c5fd]"
                          title={item}
                        >
                          {item}
                        </button>
                        <div className="inline-flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingIndex(idx);
                              setEditingValue(item);
                              setErrorMsg('');
                            }}
                            className="p-1 text-[rgba(242,239,235,0.55)] hover:text-[#3b82f6] hover:bg-[#3b82f6]/15 rounded"
                            title="수정"
                            aria-label="항목 수정"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="p-1 text-[rgba(242,239,235,0.45)] hover:text-rose-400 hover:bg-rose-500/15 rounded"
                            title="삭제"
                            aria-label="항목 삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ProjectModal({
  open,
  editingProject,
  existingProjects,
  destinationOptions,
  stageOptions,
  onUpdateDestinationOptions,
  onUpdateStageOptions,
  onClose,
  onSave,
}: ProjectModalProps) {
  const [year, setYear] = useState(2026);
  const [vehicleModel, setVehicleModel] = useState('');
  const [stage, setStage] = useState('');
  const [destination, setDestination] = useState('');
  const [purpose, setPurpose] = useState('');
  const [copyFromProjectId, setCopyFromProjectId] = useState('');

  const [isCustomDestination, setIsCustomDestination] = useState(false);
  const [isCustomStage, setIsCustomStage] = useState(false);
  const [destManagerOpen, setDestManagerOpen] = useState(false);
  const [stageManagerOpen, setStageManagerOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  const availableDestinations = useMemo(() => {
    const source = Array.isArray(destinationOptions)
      ? destinationOptions
      : existingProjects.map((p) => p.destination);
    return Array.from(new Set(source.map((d) => d.trim()).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'ko')
    );
  }, [destinationOptions, existingProjects]);

  const availableStages = useMemo(() => {
    const source = Array.isArray(stageOptions)
      ? stageOptions
      : existingProjects.map((p) => p.stage);
    return Array.from(new Set(source.map((s) => s.trim()).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'ko')
    );
  }, [stageOptions, existingProjects]);

  useEffect(() => {
    if (!open) return;
    if (editingProject) {
      setYear(editingProject.year);
      setVehicleModel(editingProject.vehicleModel);
      setStage(editingProject.stage);
      setDestination(editingProject.destination);
      setPurpose(editingProject.purpose || '');
      setCopyFromProjectId('');
    } else {
      setYear(2026);
      setVehicleModel('');
      setStage(availableStages.includes('[FRM]') ? '[FRM]' : '');
      setDestination('');
      setPurpose('');
      setCopyFromProjectId('');
    }
    setIsCustomDestination(false);
    setIsCustomStage(false);
    setDestManagerOpen(false);
    setStageManagerOpen(false);
    setResetSignal((prev) => prev + 1);
  }, [editingProject, open]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleModel.trim() || !destination.trim()) return;
    onSave(
      {
        year: Number(year),
        vehicleModel: vehicleModel.trim(),
        stage: stage.trim(),
        destination: destination.trim(),
        purpose: purpose.trim(),
      },
      editingProject ? undefined : copyFromProjectId || undefined
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-modal-title"
        className="relative z-10 w-full max-w-md bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
          <h2 id="project-modal-title" className="text-sm font-bold text-[#f2efeb]">
            {editingProject ? '프로젝트 정보 수정' : '새 프로젝트 추가'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-white/10"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-3 gap-3 items-start">
            <div>
              <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1.5">연도</label>
              <input
                type="number"
                required
                min={2024}
                max={2035}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono-num bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
              />
            </div>
            <div className="col-span-2">
              <ManagedOptionSelect
                label="출장지 (국가/거점)"
                value={destination}
                options={availableDestinations}
                placeholder="예: 체코 [트지네츠], 인도 [만누르]"
                emptyOptionLabel="출장지 선택"
                required
                isCustom={isCustomDestination}
                onCustomChange={setIsCustomDestination}
                onChange={setDestination}
                onUpdateOptions={onUpdateDestinationOptions}
                managerOpen={destManagerOpen}
                onToggleManager={() => setDestManagerOpen((prev) => !prev)}
                resetSignal={resetSignal}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-start">
            <div>
              <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1.5">
                차종 (프로젝트명)
              </label>
              <input
                type="text"
                required
                value={vehicleModel}
                onChange={(e) => setVehicleModel(e.target.value)}
                placeholder="예: NX5e, SX3i, QY2i"
                className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
              />
            </div>
            <div>
              <ManagedOptionSelect
                label="아이템 (FRM, CCB, 그외)"
                value={stage}
                options={availableStages}
                placeholder="예: [FRM], [CCB], [그외]"
                emptyOptionLabel="선택 없음"
                isCustom={isCustomStage}
                onCustomChange={setIsCustomStage}
                onChange={setStage}
                onUpdateOptions={onUpdateStageOptions}
                managerOpen={stageManagerOpen}
                onToggleManager={() => setStageManagerOpen((prev) => !prev)}
                resetSignal={resetSignal}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">출장목적</label>
            <input
              type="text"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="예: M단계 라인 셋업 및 양산 안정화 지원"
              className="w-full px-3 py-2 text-sm bg-black/40 border border-[rgba(242,239,235,0.2)] rounded text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
            />
          </div>

          {!editingProject && existingProjects.length > 0 && (
            <div className="pt-2 border-t border-[rgba(242,239,235,0.1)]">
              <label className="block text-xs font-medium text-[rgba(242,239,235,0.8)] mb-1">
                기존 프로젝트 인원 구성 복사 (선택)
              </label>
              <select
                value={copyFromProjectId}
                onChange={(e) => setCopyFromProjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[rgba(242,239,235,0.2)] rounded bg-[#18181b] text-[#f2efeb] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]"
              >
                <option value="">빈 프로젝트로 시작</option>
                {existingProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.year} · {p.vehicleModel} {p.stage} ({p.destination}) 인원 복사
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[rgba(242,239,235,0.5)] mt-1">
                선택 시 해당 프로젝트의 선행기술팀 및 협력업체 인원·업무 목록이 복사됩니다 (일정은 초기화).
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[rgba(242,239,235,0.1)]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5 whitespace-nowrap"
            >
              취소
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded whitespace-nowrap shadow-xs"
            >
              {editingProject ? '수정 저장' : '프로젝트 생성'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
