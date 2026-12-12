import { FormEvent, useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldAlert, X } from 'lucide-react';
import type { AuthBackupSnapshot } from '../types/trip';

interface PasswordSettingsModalProps {
  open: boolean;
  authToken: string;
  envOverride: boolean;
  onClose: () => void;
  onTokenUpdated: (
    newToken: string,
    newPassword: string,
    authBackup?: AuthBackupSnapshot
  ) => void;
  onLockScreen: () => void;
}

export function PasswordSettingsModal({
  open,
  authToken,
  envOverride,
  onClose,
  onTokenUpdated,
  onLockScreen,
}: PasswordSettingsModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswords(false);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentPassword) {
      setError('현재 비밀번호를 입력해 주세요.');
      return;
    }
    if (newPassword.length < 4 || newPassword.length > 100) {
      setError('새 비밀번호는 4자 이상 100자 이하로 입력해 주세요.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('새 비밀번호 확인이 일치하지 않습니다.');
      return;
    }
    if (currentPassword === newPassword) {
      setError('현재 비밀번호와 다른 새 비밀번호를 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = (await res.json()) as {
        token?: string;
        authBackup?: AuthBackupSnapshot;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error || '비밀번호 변경에 실패했습니다.');
        return;
      }

      onTokenUpdated(data.token, newPassword, data.authBackup);
      onClose();
    } catch {
      setError('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="password-settings-title"
        className="relative z-10 w-full max-w-md bg-[#18181b] text-[#f2efeb] rounded-xl shadow-2xl border border-[rgba(242,239,235,0.15)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(242,239,235,0.1)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded bg-[rgba(255,255,255,0.06)] text-[#f2efeb] flex items-center justify-center">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 id="password-settings-title" className="text-sm font-bold text-[#f2efeb]">
                사용자 접속 비밀번호 설정
              </h2>
              <p className="text-[11px] text-[rgba(242,239,235,0.5)]">
                링크 접속 시 요구되는 공용 접속 비밀번호를 관리합니다.
              </p>
            </div>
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

        <div className="p-6">
          {envOverride ? (
            <div className="space-y-4">
              <div className="rounded bg-amber-500/10 border border-amber-500/20 p-3.5 flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-200 leading-relaxed">
                  현재 서버 환경 변수(<span className="font-mono font-semibold">APP_ACCESS_PASSCODE</span>)로 접속 비밀번호가 지정되어 있어 화면에서 직접 변경할 수 없습니다. 변경하려면 호스팅 환경 설정(Secrets)을 수정해 주세요.
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLockScreen();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-white/5 hover:bg-white/10 rounded border border-[rgba(242,239,235,0.15)]"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>화면 잠금</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 rounded"
                >
                  확인
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="rounded bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-300 font-medium"
                >
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[rgba(242,239,235,0.5)]">
                  변경된 비밀번호는 암호화되어 SQLite 및 백업 파일에 함께 저장됩니다.
                </span>
                <button
                  type="button"
                  onClick={() => setShowPasswords((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[rgba(242,239,235,0.7)] hover:text-white shrink-0"
                >
                  {showPasswords ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>숨기기</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      <span>표시</span>
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="current-access-password"
                  className="block text-xs font-semibold text-[rgba(242,239,235,0.8)]"
                >
                  현재 비밀번호
                </label>
                <input
                  id="current-access-password"
                  type={showPasswords ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="현재 사용 중인 비밀번호"
                  autoComplete="current-password"
                  className="w-full rounded border border-[rgba(242,239,235,0.2)] bg-black/40 px-3 py-2 text-sm text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/20"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-access-password"
                  className="block text-xs font-semibold text-[rgba(242,239,235,0.8)]"
                >
                  새 비밀번호 (4자 이상)
                </label>
                <input
                  id="new-access-password"
                  type={showPasswords ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="새 비밀번호 입력"
                  autoComplete="new-password"
                  className="w-full rounded border border-[rgba(242,239,235,0.2)] bg-black/40 px-3 py-2 text-sm text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/20"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="confirm-new-access-password"
                  className="block text-xs font-semibold text-[rgba(242,239,235,0.8)]"
                >
                  새 비밀번호 확인
                </label>
                <input
                  id="confirm-new-access-password"
                  type={showPasswords ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="새 비밀번호 다시 입력"
                  autoComplete="new-password"
                  className="w-full rounded border border-[rgba(242,239,235,0.2)] bg-black/40 px-3 py-2 text-sm text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/20"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[rgba(242,239,235,0.1)]">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLockScreen();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-white/5 hover:bg-white/10 rounded border border-[rgba(242,239,235,0.15)]"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>화면 잠금</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 text-xs font-medium text-[rgba(242,239,235,0.8)] bg-transparent border border-[rgba(242,239,235,0.2)] rounded hover:bg-white/5"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-blue-600 disabled:bg-blue-400 rounded shadow-xs"
                  >
                    {submitting ? '변경 중...' : '비밀번호 저장'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
