import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { Check, Eye, EyeOff, Lock, LogOut, Mail, RefreshCw, User as UserIcon, X } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

type AuthMode = 'login' | 'register' | 'reset';

interface AuthModalProps {
  open: boolean;
  user: User | null;
  onClose: () => void;
  onAuthChanged?: (user: User | null) => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Địa chỉ email không hợp lệ.';
    case 'auth/user-disabled':
      return 'Tài khoản này đã bị vô hiệu hóa.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email hoặc mật khẩu chưa chính xác.';
    case 'auth/email-already-in-use':
      return 'Email này đã được đăng ký. Hãy chuyển sang tab Đăng nhập.';
    case 'auth/weak-password':
      return 'Mật khẩu quá yếu (cần ít nhất 6 ký tự).';
    case 'auth/too-many-requests':
      return 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.';
    case 'auth/popup-closed-by-user':
      return 'Bạn đã đóng cửa sổ đăng nhập Google.';
    case 'auth/operation-not-allowed':
      return 'Phương thức Email/Mật khẩu chưa được bật trong Firebase Console (Authentication > Sign-in method > Email/Password).';
    case 'auth/network-request-failed':
      return 'Lỗi kết nối mạng. Vui lòng kiểm tra Internet và thử lại.';
    default:
      return err instanceof Error ? err.message : 'Đăng nhập thất bại. Vui lòng thử lại.';
  }
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  user,
  onClose,
  onAuthChanged,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Vui lòng nhập địa chỉ email.');
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        setNotice(`Đã gửi liên kết đặt lại mật khẩu tới ${cleanEmail}.`);
      } catch (err) {
        setError(mapFirebaseAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('Vui lòng nhập mật khẩu.');
      return;
    }

    if (mode === 'register') {
      if (password.length < 6) {
        setError('Mật khẩu phải có ít nhất 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Mật khẩu nhập lại không khớp.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        onAuthChanged?.(cred.user);
        onClose();
      } else {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        const trimmedName = displayName.trim();
        if (trimmedName) {
          await updateProfile(cred.user, { displayName: trimmedName });
        }
        try {
          await sendEmailVerification(cred.user);
          setNotice(
            `Đã tạo tài khoản ${cleanEmail} và gửi email xác minh. Kiểm tra hộp thư để kích hoạt đồng bộ tiến độ xem phim.`
          );
        } catch {
          setNotice(`Đã tạo tài khoản ${cleanEmail} thành công.`);
        }
        onAuthChanged?.(cred.user);
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    resetMessages();
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      onAuthChanged?.(cred.user);
      onClose();
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    resetMessages();
    setSubmitting(true);
    try {
      await sendEmailVerification(user);
      setNotice(`Đã gửi lại email xác minh tới ${user.email}.`);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshUser = async () => {
    if (!user) return;
    resetMessages();
    setSubmitting(true);
    try {
      await user.reload();
      onAuthChanged?.(auth.currentUser);
      if (auth.currentUser?.emailVerified) {
        setNotice('Email đã được xác minh! Đồng bộ đám mây đã sẵn sàng.');
      } else {
        setNotice('Email vẫn chưa được xác minh. Vui lòng bấm liên kết trong hộp thư.');
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    resetMessages();
    setSubmitting(true);
    try {
      await signOut(auth);
      onAuthChanged?.(null);
      onClose();
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800/80">
          <h2 className="text-base font-semibold text-white tracking-tight">
            {user
              ? 'Tài khoản CineGit'
              : mode === 'login'
              ? 'Đăng nhập bằng Email'
              : mode === 'register'
              ? 'Tạo tài khoản mới'
              : 'Khôi phục mật khẩu'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {user ? (
            /* Signed-in Account View */
            <div className="space-y-5">
              <div className="flex items-center gap-3.5 p-4 rounded-xl border border-zinc-800/90 bg-zinc-900/50">
                <div className="w-11 h-11 rounded-full bg-rose-600/20 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
                  <UserIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate">
                    {user.displayName || user.email?.split('@')[0] || 'Thành viên'}
                  </div>
                  <div className="text-xs text-zinc-400 font-mono truncate">{user.email}</div>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-800/80 bg-zinc-900/30 space-y-3 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">Trạng thái xác minh email</span>
                  <span
                    className={`font-medium inline-flex items-center gap-1.5 ${
                      user.emailVerified ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {user.emailVerified && <Check className="w-3.5 h-3.5" />}
                    {user.emailVerified ? 'Đã xác minh' : 'Chưa xác minh'}
                  </span>
                </div>

                {!user.emailVerified && (
                  <div className="space-y-2.5 pt-2 border-t border-zinc-800/70">
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Hãy kiểm tra hộp thư để xác minh email và bật đồng bộ tiến độ xem phim lên đám mây.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleResendVerification}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium transition-colors cursor-pointer"
                      >
                        Gửi lại email xác minh
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleRefreshUser}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Kiểm tra lại
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-900/60 text-xs text-rose-200">
                  {error}
                </div>
              )}
              {notice && (
                <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-900/60 text-xs text-emerald-200">
                  {notice}
                </div>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-700 hover:bg-zinc-900 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Đăng xuất
              </button>
            </div>
          ) : (
            /* Sign In / Register / Reset Form */
            <>
              {mode !== 'reset' && (
                <div className="grid grid-cols-2 p-1 rounded-lg bg-zinc-900 border border-zinc-800/90 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      resetMessages();
                    }}
                    className={`py-2 rounded-md transition-colors cursor-pointer ${
                      mode === 'login'
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Đăng nhập
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      resetMessages();
                    }}
                    className={`py-2 rounded-md transition-colors cursor-pointer ${
                      mode === 'register'
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Đăng ký
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs text-zinc-400">Tên hiển thị</label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Ví dụ: Vũ Nguyễn"
                        autoComplete="name"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs text-zinc-400">Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      autoComplete="email"
                      required
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                    />
                  </div>
                </div>

                {mode !== 'reset' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs text-zinc-400">Mật khẩu</label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            setMode('reset');
                            resetMessages();
                          }}
                          className="text-xs text-zinc-400 hover:text-rose-400 cursor-pointer"
                        >
                          Quên mật khẩu?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu"
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        required
                        className="w-full pl-10 pr-10 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs text-zinc-400">Nhập lại mật khẩu</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Nhập lại mật khẩu"
                        autoComplete="new-password"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                      />
                    </div>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-900/60 text-xs text-rose-200 leading-relaxed">
                    {error}
                  </div>
                )}

                {notice && (
                  <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-900/60 text-xs text-emerald-200 leading-relaxed">
                    {notice}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  {submitting
                    ? 'Đang xử lý...'
                    : mode === 'login'
                    ? 'Đăng nhập'
                    : mode === 'register'
                    ? 'Đăng ký tài khoản'
                    : 'Gửi liên kết đặt lại mật khẩu'}
                </button>

                {mode === 'reset' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      resetMessages();
                    }}
                    className="w-full py-2 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    Quay lại đăng nhập
                  </button>
                )}
              </form>

              {mode !== 'reset' && (
                <>
                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-zinc-800" />
                    <span className="shrink mx-3 text-xs text-zinc-500">hoặc</span>
                    <div className="flex-grow border-t border-zinc-800" />
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleLogin}
                    className="w-full py-2.5 px-4 rounded-lg border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-900 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Tiếp tục với Google
                  </button>
                </>
              )}

              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Tài khoản Email/Mật khẩu giúp đồng bộ tiến độ xem phim trên CineGit. Để đẩy video trực tiếp lên GitHub Release, vui lòng dùng nút Đăng nhập GitHub trong tab GitHub Repo.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
