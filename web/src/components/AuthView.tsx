import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Settings,
  User,
} from 'lucide-react';
import type { UserSession } from '../types';
import {
  clearSupabaseRuntimeOverride,
  getSupabaseClient,
  getSupabaseConfig,
  isSupabaseConfigured,
  setSupabaseRuntimeOverride,
} from '../lib/supabase';

export interface AuthViewProps {
  onAuthenticated: (session: UserSession) => void;
  recoveryMode?: boolean;
  onPasswordUpdated?: () => void;
  onOtpFlowActive?: (active: boolean) => void;
}

export function AuthView({
  onAuthenticated,
  recoveryMode = false,
  onPasswordUpdated,
  onOtpFlowActive,
}: AuthViewProps) {
  const initialCfg = getSupabaseConfig();
  const [authTab, setAuthTab] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [resetStep, setResetStep] = useState<'request' | 'verify'>('request');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpVerifiedForEmail, setOtpVerifiedForEmail] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [notice, setNotice] = useState('');

  // Optional runtime Supabase config panel (collapsed by default)
  const [showConfig, setShowConfig] = useState(false);
  const [supabaseUrl, setSupabaseUrl] = useState(initialCfg.url);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(initialCfg.anonKey);
  const [configured, setConfigured] = useState(isSupabaseConfigured());

  const clearTemporaryRecoverySession = () => {
    if (!otpVerifiedForEmail) return;
    setOtpVerifiedForEmail(null);
    const supabase = getSupabaseClient();
    if (supabase) {
      void supabase.auth.signOut().catch(() => {
        // Ignore sign-out errors while clearing temporary recovery session
      });
    }
  };

  const switchAuthTab = (nextTab: 'signin' | 'signup' | 'reset') => {
    clearTemporaryRecoverySession();
    setAuthTab(nextTab);
    setResetStep('request');
    setOtpCode('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
    setInfo('');
    setNotice('');
  };

  const handleSaveConfig = () => {
    setError('');
    setInfo('');
    setNotice('');
    const cleanUrl = supabaseUrl.trim();
    const cleanKey = supabaseAnonKey.trim();
    if (!cleanUrl.startsWith('http') || cleanKey.length < 20) {
      setError('Please enter a valid Supabase Project URL (https://...) and Anon Key.');
      return;
    }
    setSupabaseRuntimeOverride(cleanUrl, cleanKey);
    setConfigured(isSupabaseConfigured());
    setShowConfig(false);
    setInfo('Supabase cloud credentials saved locally in this browser.');
  };

  const handleResetConfig = () => {
    setError('');
    setInfo('');
    setNotice('');
    clearSupabaseRuntimeOverride();
    const nextCfg = getSupabaseConfig();
    setSupabaseUrl(nextCfg.url);
    setSupabaseAnonKey(nextCfg.anonKey);
    setConfigured(isSupabaseConfigured());
    setInfo('Cleared runtime Supabase override.');
  };

  const handleResendOtp = async () => {
    setError('');
    setInfo('');
    setNotice('');

    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice(
        'Supabase Cloud is not configured yet. Enter your Project URL & Anon Key below to resend the confirmation code.'
      );
      setShowConfig(true);
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setResetStep('request');
      setError('Please enter your Gmail address first.');
      return;
    }

    clearTemporaryRecoverySession();
    setResending(true);
    try {
      const { error: resendError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      });
      if (resendError) {
        setError(resendError.message);
        return;
      }
      setInfo(
        `Confirmation email resent to ${cleanEmail}! Open Gmail and click the Reset Password link to set a new password (or enter the confirmation code below if shown).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Supabase right now.');
    } finally {
      setResending(false);
    }
  };

  const handleCloudSubmit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setError('');
    setInfo('');
    setNotice('');

    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice(
        authTab === 'reset'
          ? 'Supabase Cloud is not configured yet. Configure your Project URL & Anon Key below to send a Gmail confirmation code.'
          : 'Supabase Cloud is not configured yet. Configure your Project URL & Anon Key below to create an account or log in.'
      );
      setShowConfig(true);
      return;
    }

    const cleanEmail = email.trim();

    if (authTab === 'reset') {
      if (resetStep === 'request') {
        if (!cleanEmail) {
          setError('Please enter the Gmail address you used to create your account.');
          return;
        }

        setBusy(true);
        try {
          const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
            redirectTo: window.location.origin,
          });
          if (resetError) {
            setError(resetError.message);
            return;
          }
          setOtpCode('');
          setOtpVerifiedForEmail(null);
          setNewPassword('');
          setConfirmPassword('');
          setResetStep('verify');
          setInfo(
            `Confirmation email sent to ${cleanEmail}! Open Gmail and click the Reset Password link to set a new password (or enter the confirmation code below if shown).`
          );
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unable to reach Supabase right now.');
        } finally {
          setBusy(false);
        }
        return;
      }

      // Step 2: Verify OTP code from Gmail & set new password
      const cleanCode = otpCode.trim();
      if (!cleanEmail) {
        setResetStep('request');
        setError('Please enter your Gmail address first.');
        return;
      }
      if (cleanCode.length < 6) {
        setError('Please enter the confirmation code from your Gmail (at least 6 characters).');
        return;
      }
      if (newPassword.length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('Passwords do not match. Please re-enter both fields.');
        return;
      }

      setBusy(true);
      onOtpFlowActive?.(true);
      try {
        if (otpVerifiedForEmail !== cleanEmail) {
          const { error: verifyError } = await supabase.auth.verifyOtp({
            email: cleanEmail,
            token: cleanCode,
            type: 'recovery',
          });
          if (verifyError) {
            setError(verifyError.message || 'Invalid or expired confirmation code.');
            return;
          }
          setOtpVerifiedForEmail(cleanEmail);
        }

        const { error: updateError } = await supabase.auth.updateUser({
          password: newPassword,
        });
        if (updateError) {
          setError(updateError.message);
          return;
        }

        try {
          await supabase.auth.signOut();
        } catch {
          // Password already updated; proceed cleanly to Log In
        }

        setOtpCode('');
        setOtpVerifiedForEmail(null);
        setNewPassword('');
        setConfirmPassword('');
        setPassword('');
        setResetStep('request');
        setAuthTab('signin');
        setInfo(
          'Email verified & password reset! You can now log in with your new password.'
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to verify confirmation code right now.');
      } finally {
        onOtpFlowActive?.(false);
        setBusy(false);
      }
      return;
    }

    if (!cleanEmail || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setBusy(true);
    try {
      if (authTab === 'signin') {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) {
          setError(signInError.message);
          return;
        }
        const user = data.user;
        if (!user) {
          setError('Sign-in succeeded but no user profile was returned.');
          return;
        }
        const metaName =
          typeof user.user_metadata?.display_name === 'string' &&
          user.user_metadata.display_name.trim().length > 0
            ? user.user_metadata.display_name.trim()
            : cleanEmail.split('@')[0];

        onAuthenticated({
          mode: 'cloud',
          userId: user.id,
          email: user.email ?? cleanEmail,
          displayName: metaName,
          rememberMe,
        });
      } else {
        if (password.length < 6) {
          setError('Password must be at least 6 characters.');
          return;
        }
        const nameToStore = displayName.trim() || cleanEmail.split('@')[0];
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { display_name: nameToStore },
          },
        });
        if (signUpError) {
          setError(signUpError.message);
          return;
        }
        if (data.session && data.user) {
          onAuthenticated({
            mode: 'cloud',
            userId: data.user.id,
            email: data.user.email ?? cleanEmail,
            displayName: nameToStore,
            rememberMe,
          });
        } else {
          setInfo(
            'Account created! Check your email inbox to confirm your address, then log in.'
          );
          setAuthTab('signin');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Supabase right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setError('');
    setInfo('');
    setNotice('');

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase Cloud is not configured yet. Unable to update your password.');
      return;
    }

    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please re-enter both fields.');
      return;
    }

    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) {
        setError(updateError.message);
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setInfo('Password updated! Entering your workspace...');
      onPasswordUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand-row" style={{ padding: 0 }}>
          <div className="brand-mark">
            <Check size={20} strokeWidth={3} />
          </div>
          <div>
            <div className="brand-title">Taskify</div>
            <div className="brand-sub">Mindful Scheduling · by Rabbi Akanda</div>
          </div>
        </div>

        {recoveryMode ? (
          <>
            <div className="auth-sub-header">
              <div className="row" style={{ gap: 8 }}>
                <KeyRound size={17} style={{ color: 'var(--accent-teal)' }} />
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Set New Password
                </div>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Choose a new password (minimum 6 characters) to finish recovering your cloud
                account.
              </div>
            </div>

            <form
              onSubmit={handleRecoverySubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 13 }}
            >
              <div>
                <label className="field-label" htmlFor="recovery-new-password">
                  New Password
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock
                    size={15}
                    style={{
                      position: 'absolute',
                      left: 12,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                    }}
                  />
                  <input
                    id="recovery-new-password"
                    type="password"
                    className="input"
                    style={{ paddingLeft: 36 }}
                    placeholder="At least 6 characters"
                    autoComplete="new-password"
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="field-label" htmlFor="recovery-confirm-password">
                  Confirm Password
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock
                    size={15}
                    style={{
                      position: 'absolute',
                      left: 12,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                    }}
                  />
                  <input
                    id="recovery-confirm-password"
                    type="password"
                    className="input"
                    style={{ paddingLeft: 36 }}
                    placeholder="Re-enter your new password"
                    autoComplete="new-password"
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </div>

              {error && <div className="error-box">{error}</div>}
              {info && <div className="success-box">{info}</div>}

              <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
                <KeyRound size={16} />
                {busy ? 'Updating Password...' : 'Update Password & Continue'}
              </button>
            </form>
          </>
        ) : (
          <>
            {authTab === 'reset' ? (
              <div className="auth-sub-header">
                <div className="row" style={{ gap: 8 }}>
                  <KeyRound size={17} style={{ color: 'var(--accent-teal)', flexShrink: 0 }} />
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                    Reset Password via Email Code
                  </div>
                  <span className="otp-step-badge">
                    {resetStep === 'request' ? 'Step 1 of 2' : 'Step 2 of 2'}
                  </span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {resetStep === 'request'
                    ? "Enter the Gmail you used to create your account. We'll send a password reset confirmation to your inbox."
                    : 'Open Gmail and click the Reset Password link to set a new password, or enter the confirmation code below if shown.'}
                </div>
              </div>
            ) : (
              <div className="tabs-row">
                <button
                  type="button"
                  className={`tab-btn ${authTab === 'signin' ? 'active' : ''}`}
                  onClick={() => switchAuthTab('signin')}
                >
                  Log In
                </button>
                <button
                  type="button"
                  className={`tab-btn ${authTab === 'signup' ? 'active' : ''}`}
                  onClick={() => switchAuthTab('signup')}
                >
                  Create Account
                </button>
              </div>
            )}

            <form
              onSubmit={handleCloudSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 13 }}
            >
              {authTab === 'signup' && (
                <div>
                  <label className="field-label" htmlFor="auth-display-name">
                    Display Name
                  </label>
                  <div style={{ position: 'relative' }}>
                    <User
                      size={15}
                      style={{
                        position: 'absolute',
                        left: 12,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-muted)',
                      }}
                    />
                    <input
                      id="auth-display-name"
                      type="text"
                      className="input"
                      style={{ paddingLeft: 36 }}
                      placeholder="Your name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {authTab === 'reset' && resetStep === 'verify' ? (
                <>
                  <div className="otp-email-bar">
                    <span className="otp-email-text" title={email.trim()}>
                      <Mail size={14} style={{ color: 'var(--accent-teal)', flexShrink: 0 }} />
                      {email.trim()}
                    </span>
                    <button
                      type="button"
                      className="auth-link-btn"
                      disabled={busy || resending}
                      onClick={() => {
                        clearTemporaryRecoverySession();
                        setResetStep('request');
                        setOtpCode('');
                        setNewPassword('');
                        setConfirmPassword('');
                        setError('');
                        setInfo('');
                        setNotice('');
                      }}
                    >
                      Change email
                    </button>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="auth-otp-code">
                      Confirmation Code (from Gmail)
                    </label>
                    <input
                      id="auth-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className="input input-otp"
                      placeholder="Enter confirmation code"
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value);
                        if (otpVerifiedForEmail) {
                          setOtpVerifiedForEmail(null);
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label className="field-label" htmlFor="auth-reset-new-password">
                      New Password
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock
                        size={15}
                        style={{
                          position: 'absolute',
                          left: 12,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--text-muted)',
                        }}
                      />
                      <input
                        id="auth-reset-new-password"
                        type="password"
                        className="input"
                        style={{ paddingLeft: 36 }}
                        placeholder="At least 6 characters"
                        autoComplete="new-password"
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="auth-reset-confirm-password">
                      Confirm New Password
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock
                        size={15}
                        style={{
                          position: 'absolute',
                          left: 12,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--text-muted)',
                        }}
                      />
                      <input
                        id="auth-reset-confirm-password"
                        type="password"
                        className="input"
                        style={{ paddingLeft: 36 }}
                        placeholder="Re-enter your new password"
                        autoComplete="new-password"
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label className="field-label" htmlFor="auth-email">
                    Email Address
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Mail
                      size={15}
                      style={{
                        position: 'absolute',
                        left: 12,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-muted)',
                      }}
                    />
                    <input
                      id="auth-email"
                      type="email"
                      className="input"
                      style={{ paddingLeft: 36 }}
                      placeholder={authTab === 'reset' ? 'you@gmail.com' : 'you@example.com'}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {authTab !== 'reset' && (
                <>
                  <div>
                    <label className="field-label" htmlFor="auth-password">
                      Password
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock
                        size={15}
                        style={{
                          position: 'absolute',
                          left: 12,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--text-muted)',
                        }}
                      />
                      <input
                        id="auth-password"
                        type="password"
                        className="input"
                        style={{ paddingLeft: 36 }}
                        placeholder="••••••••"
                        autoComplete={authTab === 'signin' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>
                    {authTab === 'signin' && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                        <button
                          type="button"
                          className="auth-link-btn"
                          style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
                          onClick={() => switchAuthTab('reset')}
                        >
                          Forgot password?
                        </button>
                      </div>
                    )}
                  </div>

                  <label
                    className="row"
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                      gap: 8,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
                    />
                    Remember me on this device (stays accessible offline)
                  </label>
                </>
              )}

              {notice && <div className="amber-box">{notice}</div>}
              {error && <div className="error-box">{error}</div>}
              {info && <div className="success-box">{info}</div>}

              {authTab === 'reset' ? (
                resetStep === 'request' ? (
                  <>
                    <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
                      <Mail size={16} />
                      {busy ? 'Sending Code...' : 'Send Confirmation Code'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-lg"
                      disabled={busy}
                      onClick={() => switchAuthTab('signin')}
                    >
                      <ArrowLeft size={16} />
                      Back to Log In
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="submit"
                      className="btn btn-primary btn-lg"
                      disabled={busy || resending}
                    >
                      <KeyRound size={16} />
                      {busy ? 'Verifying & Resetting...' : 'Verify Code & Reset Password'}
                    </button>
                    <div className="otp-secondary-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy || resending}
                        onClick={() => void handleResendOtp()}
                      >
                        <RefreshCw size={14} />
                        {resending ? 'Resending...' : 'Resend Code'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy || resending}
                        onClick={() => switchAuthTab('signin')}
                      >
                        <ArrowLeft size={14} />
                        Back to Log In
                      </button>
                    </div>
                  </>
                )
              ) : (
                <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
                  <Cloud size={16} />
                  {busy
                    ? 'Connecting...'
                    : authTab === 'signin'
                      ? 'Log In'
                      : 'Create Cloud Sync Account'}
                </button>
              )}
            </form>

            <div
              style={{
                borderTop: '1px solid var(--border)',
                paddingTop: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowConfig((prev) => !prev)}
              >
                <Settings size={14} />
                {configured
                  ? 'Supabase Connected — Edit Runtime Credentials'
                  : 'Configure Supabase URL & Anon Key'}
              </button>

              {showConfig && (
                <div className="sidebar-card">
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                    Supabase Runtime Override (Optional)
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    On Vercel/Netlify, set <code>VITE_SUPABASE_URL</code> &amp;{' '}
                    <code>VITE_SUPABASE_ANON_KEY</code>. You can also connect directly here:
                  </div>
                  <div>
                    <label className="field-label" htmlFor="sb-url">
                      Supabase Project URL
                    </label>
                    <input
                      id="sb-url"
                      type="url"
                      className="input"
                      placeholder="https://your-project.supabase.co"
                      value={supabaseUrl}
                      onChange={(e) => setSupabaseUrl(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="sb-key">
                      Supabase Anon Public Key
                    </label>
                    <input
                      id="sb-key"
                      type="password"
                      className="input"
                      placeholder="eyJhbGciOi..."
                      value={supabaseAnonKey}
                      onChange={(e) => setSupabaseAnonKey(e.target.value)}
                    />
                  </div>
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleResetConfig}
                    >
                      Clear Keys
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleSaveConfig}
                    >
                      Save Credentials
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        <div
          style={{
            borderTop: '1px solid var(--border)',
            paddingTop: 12,
            textAlign: 'center',
            fontSize: 11.5,
            color: 'var(--text-muted)',
          }}
        >
          Developed by Rabbi Akanda
        </div>
      </div>
    </div>
  );
}
