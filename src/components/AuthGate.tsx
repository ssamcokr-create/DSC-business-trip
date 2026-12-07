import { FormEvent, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  loading: boolean;
  configured: boolean;
  noticeMessage?: string | null;
  onAuthenticated: (token: string, envOverride: boolean) => void;
}

export function AuthGate({
  loading,
  configured,
  noticeMessage,
  onAuthenticated,
}: AuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!configured) {
      if (password.length < 4) {
        setError('비밀번호는 4자 이상 입력해 주세요.');
        return;
      }
      if (password !== confirmPassword) {
        setError('비밀번호 확인이 일치하지 않습니다.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }),
        });
        const data = (await res.json()) as {
          token?: string;
          envOverride?: boolean;
          error?: string;
        };
        if (!res.ok || !data.token) {
          setError(data.error || '비밀번호 설정에 실패했습니다.');
          return;
        }
        setPassword('');
        setConfirmPassword('');
        onAuthenticated(data.token, Boolean(data.envOverride));
      } catch {
        setError('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('접속 비밀번호를 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        token?: string;
        envOverride?: boolean;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error || '접속에 실패했습니다.');
        return;
      }
      setPassword('');
      onAuthenticated(data.token, Boolean(data.envOverride));
    } catch {
      setError('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#111113] text-[#f2efeb] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#18181b] border border-[rgba(242,239,235,0.15)] rounded-xl shadow-2xl overflow-hidden">
        <div className="bg-[#111113] border-b border-[rgba(242,239,235,0.1)] px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-[#3b82f6] flex items-center justify-center shrink-0">
              {configured ? (
                <Lock className="w-4 h-4 text-white" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-white" />
              )}
            </div>
            <div>
              <div className="font-syne text-sm font-bold tracking-tight text-[#f2efeb]">DSC Pioneer</div>
              <div className="text-xs text-[rgba(242,239,235,0.5)]">해외출장 일정 관리 시스템</div>
            </div>
          </div>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="py-8 text-center space-y-3">
              <div className="w-8 h-8 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-[rgba(242,239,235,0.5)]">보안 상태를 확인하는 중입니다...</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h1 className="text-base font-bold text-[#f2efeb]">
                  {configured ? '접속 비밀번호 입력' : '최초 접속 비밀번호 설정'}
                </h1>
                <p className="text-xs text-[rgba(242,239,235,0.6)] mt-1 leading-relaxed">
                  {configured
                    ? '해외출장 일정 및 인원 정보를 조회하려면 접속 비밀번호를 입력해 주세요.'
                    : '링크 접속 시 사용할 초기 비밀번호를 설정해 주세요. 설정 후에는 사이드바의 [비밀번호 설정]에서 언제든 변경할 수 있습니다.'}
                </p>
              </div>

              {noticeMessage && !error && (
                <div className="rounded bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-xs text-amber-300">
                  {noticeMessage}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-300 font-medium"
                >
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="access-password"
                  className="block text-xs font-semibold text-[rgba(242,239,235,0.8)]"
                >
                  {configured ? '비밀번호' : '새 접속 비밀번호 (4자 이상)'}
                </label>
                <div className="relative">
                  <input
                    id="access-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={configured ? '비밀번호 입력' : '사용할 비밀번호 입력'}
                    autoFocus
                    autoComplete={configured ? 'current-password' : 'new-password'}
                    className="w-full rounded border border-[rgba(242,239,235,0.2)] bg-black/40 px-3.5 py-2.5 pr-10 text-sm text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[rgba(242,239,235,0.4)] hover:text-white"
                    aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {!configured && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="confirm-access-password"
                    className="block text-xs font-semibold text-[rgba(242,239,235,0.8)]"
                  >
                    비밀번호 확인
                  </label>
                  <input
                    id="confirm-access-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="비밀번호 다시 입력"
                    autoComplete="new-password"
                    className="w-full rounded border border-[rgba(242,239,235,0.2)] bg-black/40 px-3.5 py-2.5 text-sm text-[#f2efeb] placeholder:text-[rgba(242,239,235,0.3)] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/20"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded bg-[#3b82f6] hover:bg-blue-600 disabled:bg-blue-400 px-4 py-2.5 text-sm font-semibold text-white transition-colors shadow-xs"
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {submitting
                    ? '확인 중...'
                    : configured
                    ? '접속하기'
                    : '비밀번호 설정 및 접속'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
