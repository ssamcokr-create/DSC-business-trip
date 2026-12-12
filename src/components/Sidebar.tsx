import React, { useRef } from 'react';
import {
  LayoutDashboard,
  Table2,
  Users,
  Building2,
  Download,
  Presentation,
  X,
  KeyRound,
  Lock,
  Upload,
  Database,
  Save,
  RotateCcw,
} from 'lucide-react';
import { WorkspaceTab } from '../types/trip';

interface SidebarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  years: number[];
  selectedYear: number | 'all';
  onSelectYear: (year: number | 'all') => void;
  onExportCsv: () => void;
  onExportPptx: () => void;
  onDownloadBackup: () => void;
  onUploadBackup: (file: File) => void;
  onOpenPasswordSettings: () => void;
  onLockScreen: () => void;
  onManualSave: () => void;
  onResetToSample: () => void;
  counts: {
    projects: number;
    teamMembers: number;
    vendors: number;
    activeTrips: number;
  };
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  years,
  selectedYear,
  onSelectYear,
  onExportCsv,
  onExportPptx,
  onDownloadBackup,
  onUploadBackup,
  onOpenPasswordSettings,
  onLockScreen,
  onManualSave,
  onResetToSample,
  counts,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }> = [
    { id: 'dashboard', label: '전체 현황 대시보드', icon: LayoutDashboard, count: counts.activeTrips },
    { id: 'projects', label: '프로젝트별 출장표', icon: Table2, count: counts.projects },
    { id: 'team', label: '선행기술팀 인원', icon: Users, count: counts.teamMembers },
    { id: 'vendors', label: '협력업체 인원', icon: Building2, count: counts.vendors },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#111113] text-[#f2efeb] select-none border-r border-[rgba(242,239,235,0.1)]">
      <div className="shrink-0 p-6 border-b border-[rgba(242,239,235,0.1)] flex items-center justify-between">
        <div className="brand">
          <h1 className="font-syne text-[15px] font-extrabold tracking-tight text-[#f2efeb] leading-snug">
            DSC 선행기술팀 출장표
          </h1>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded text-[rgba(242,239,235,0.5)] hover:text-white hover:bg-[rgba(242,239,235,0.1)]"
          aria-label="메뉴 닫기"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto" aria-label="주 메뉴">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded text-xs transition-all ${
                isActive
                  ? 'bg-[rgba(255,255,255,0.06)] text-[#f2efeb] border-l-2 border-[#3b82f6] font-semibold'
                  : 'text-[rgba(242,239,235,0.6)] hover:bg-[rgba(255,255,255,0.03)] hover:text-[#f2efeb]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span
                  className={`font-mono-num text-[11px] ${
                    isActive ? 'text-blue-400' : 'text-[rgba(242,239,235,0.4)]'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <div className="px-1 pt-5 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onSelectYear('all')}
            className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap border ${
              selectedYear === 'all'
                ? 'bg-[#3b82f6] text-white border-[#3b82f6]'
                : 'bg-transparent border-[rgba(242,239,235,0.1)] text-[rgba(242,239,235,0.7)] hover:border-[rgba(242,239,235,0.3)] hover:text-[#f2efeb]'
            }`}
          >
            전체
          </button>
          {years.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => onSelectYear(y)}
              className={`flex-1 px-2.5 py-1.5 text-xs font-medium font-mono-num rounded transition-colors whitespace-nowrap border ${
                selectedYear === y
                  ? 'bg-[#3b82f6] text-white border-[#3b82f6]'
                  : 'bg-transparent border-[rgba(242,239,235,0.1)] text-[rgba(242,239,235,0.7)] hover:border-[rgba(242,239,235,0.3)] hover:text-[#f2efeb]'
              }`}
            >
              {y}
            </button>
          ))}
        </div>
      </nav>

      <div className="shrink-0 p-4 border-t border-[rgba(242,239,235,0.1)] space-y-2 bg-[#111113]">
        <button
          type="button"
          onClick={onExportPptx}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded text-xs font-semibold bg-[#3b82f6] hover:bg-blue-600 text-white transition-colors whitespace-nowrap shadow-sm"
        >
          <Presentation className="w-3.5 h-3.5 shrink-0" />
          <span>PPT 내보내기</span>
        </button>
        <button
          type="button"
          onClick={onExportCsv}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded text-xs font-medium bg-transparent hover:bg-[rgba(255,255,255,0.05)] text-[#f2efeb] border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>CSV 내보내기</span>
        </button>

        <div className="pt-1 border-t border-[rgba(242,239,235,0.1)] grid grid-cols-2 gap-1.5 pt-2">
          <button
            type="button"
            onClick={onDownloadBackup}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded text-[11px] font-medium text-[rgba(242,239,235,0.8)] hover:text-white bg-white/5 hover:bg-white/10 border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
            title="모든 데이터와 암호화된 비밀번호를 JSON 백업 파일로 다운로드"
          >
            <Database className="w-3 h-3 shrink-0 text-[#3b82f6]" />
            <span>백업 다운로드</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded text-[11px] font-medium text-[rgba(242,239,235,0.8)] hover:text-white bg-white/5 hover:bg-white/10 border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
            title="JSON 백업 파일을 업로드하여 SQLite 데이터 및 비밀번호 복원"
          >
            <Upload className="w-3 h-3 shrink-0 text-[#10b981]" />
            <span>백업 업로드</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadBackup(file);
                e.target.value = '';
              }
            }}
          />
        </div>

        <div className="pt-2 border-t border-[rgba(242,239,235,0.1)] grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenPasswordSettings();
              onCloseMobile();
            }}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded text-xs font-medium text-[rgba(242,239,235,0.8)] hover:text-white hover:bg-[rgba(255,255,255,0.05)] border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>비밀번호 설정</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onLockScreen();
            }}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded text-xs font-medium text-[rgba(242,239,235,0.6)] hover:text-white hover:bg-[rgba(255,255,255,0.05)] border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
            title="화면 잠금"
            aria-label="화면 잠금"
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>잠금</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onManualSave();
              onCloseMobile();
            }}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded text-xs font-medium text-[rgba(242,239,235,0.85)] hover:text-white bg-white/5 hover:bg-white/10 border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
            title="SQLite 데이터베이스에 즉시 저장"
          >
            <Save className="w-3.5 h-3.5 shrink-0" />
            <span>저장</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onResetToSample();
            }}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded text-xs font-medium text-[rgba(242,239,235,0.7)] hover:text-white hover:bg-[rgba(255,255,255,0.05)] border border-[rgba(242,239,235,0.15)] transition-colors whitespace-nowrap"
            title="초기 데이터 복원"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>초기화</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[260px] h-full shrink-0 border-r border-[rgba(242,239,235,0.1)] bg-[#111113]">
        {sidebarContent}
      </aside>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[280px] max-w-[85vw] h-full z-10 shadow-2xl bg-[#111113]">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
