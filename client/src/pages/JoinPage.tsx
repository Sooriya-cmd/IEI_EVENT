import React, { useState } from 'react';
import { ShieldAlert, Terminal, KeyRound, ArrowRight, Eye, EyeOff, UserPlus, LogIn } from 'lucide-react';
import { TypedText } from '../components/TypedText';
import type { SafeTeamSnapshot } from '../types';

interface JoinPageProps {
  eventName: string;
  reduceMotion: boolean;
  onJoined: (token: string, snapshot: SafeTeamSnapshot) => void;
}

type AuthMode = 'login' | 'signup';

export const JoinPage: React.FC<JoinPageProps> = ({ eventName, reduceMotion, onJoined }) => {
  const [mode, setMode] = useState<AuthMode>(() =>
    window.location.pathname.startsWith('/signup') ? 'signup' : 'login'
  );
  const [teamName, setTeamName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    const targetPath = nextMode === 'signup' ? '/signup' : '/login';
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'signup') {
      if (password.trim().length < 4) {
        setError('Password must be at least 4 characters.');
        return;
      }
      if (password.trim() !== confirmPassword.trim()) {
        setError('Password and Confirm Password do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = mode === 'signup' ? '/api/team/signup' : '/api/team/login';
      const payload =
        mode === 'signup'
          ? {
              teamName: teamName.trim(),
              password: password.trim(),
              confirmPassword: confirmPassword.trim()
            }
          : {
              teamName: teamName.trim(),
              password: password.trim()
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || (mode === 'signup' ? 'Unable to sign up' : 'Unable to log in'));
        return;
      }
      onJoined(data.teamToken, data.snapshot);
    } catch {
      setError('Network error reaching Mission Control');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="relative z-10 min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl tactical-panel tactical-panel-active p-6 sm:p-8">
        <div className="flex items-center justify-between border-b border-ink-muted/25 pb-4 mb-6">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-signal-primary" strokeWidth={1.5} />
            <span className="text-xs text-ink-secondary">
              SOC // Incident response
            </span>
          </div>
          <span className="inline-flex items-center gap-2 px-2 py-1 border border-ink-muted/25 bg-elevated text-xs text-signal-primary">
            <span className="w-1.5 h-1.5 bg-signal-primary" />
            Online
          </span>
        </div>

        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-wide uppercase text-ink-primary mb-4">
          {eventName}
        </h1>

        <div className="grid grid-cols-2 gap-2 mb-6">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`py-2 px-3 border text-xs font-display uppercase tracking-wider flex items-center justify-center gap-2 transition-colors ${
              mode === 'login'
                ? 'border-signal-primary bg-signal-primary/15 text-signal-primary font-semibold'
                : 'border-ink-muted/25 bg-void/70 text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Login</span>
          </button>
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`py-2 px-3 border text-xs font-display uppercase tracking-wider flex items-center justify-center gap-2 transition-colors ${
              mode === 'signup'
                ? 'border-signal-primary bg-signal-primary/15 text-signal-primary font-semibold'
                : 'border-ink-muted/25 bg-void/70 text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Sign Up</span>
          </button>
        </div>

        <div className="bg-void/90 border border-ink-muted/25 p-4 mb-6 text-sm font-sans text-ink-secondary leading-relaxed">
          <div className="flex items-center gap-2 font-mono text-signal-secondary text-xs mb-2">
            <Terminal className="w-4 h-4" strokeWidth={1.5} />
            <span>{mode === 'signup' ? 'Team registration' : 'Team authentication'}</span>
          </div>
          <TypedText
            text={
              mode === 'signup'
                ? 'Register your team name and choose a unique team password. Use these credentials to resume your session from any system.'
                : 'Log in with your team name and unique team password. Re-logging in on another system restores your saved score and progress.'
            }
            reduceMotion={reduceMotion}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="player-name" className="block text-xs font-medium text-ink-secondary mb-2">
              Team name
            </label>
            <input
              id="player-name"
              type="text"
              required
              minLength={2}
              maxLength={32}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Enter team name"
              className="w-full px-3 py-2 bg-void border border-ink-muted/30 focus:border-signal-primary text-ink-primary placeholder:text-ink-muted text-sm"
            />
          </div>

          <div>
            <label htmlFor="team-password" className="block text-xs font-medium text-ink-secondary mb-2">
              {mode === 'signup' ? 'Password' : 'Unique team password'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
              <input
                id="team-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'signup' ? 4 : 1}
                maxLength={64}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Create unique password (min 4 chars)' : 'Enter team password'}
                className="w-full pl-9 pr-10 py-2 bg-void border border-ink-muted/30 focus:border-signal-primary text-ink-primary placeholder:text-ink-muted text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary p-1 transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
              </button>
            </div>
          </div>

          {mode === 'signup' && (
            <div>
              <label htmlFor="team-confirm-password" className="block text-xs font-medium text-ink-secondary mb-2">
                Confirm password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
                <input
                  id="team-confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={4}
                  maxLength={64}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full pl-9 pr-10 py-2 bg-void border border-ink-muted/30 focus:border-signal-primary text-ink-primary placeholder:text-ink-muted text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary p-1 transition-colors"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="w-4 h-4" strokeWidth={1.5} />
                  ) : (
                    <Eye className="w-4 h-4" strokeWidth={1.5} />
                  )}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 border border-signal-danger/60 bg-signal-danger/10 text-signal-danger text-xs sm:text-sm">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn-chamfer w-full py-3 px-4 bg-signal-primary text-void font-display font-semibold text-sm tracking-wider uppercase hover:brightness-110 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            <span>
              {loading
                ? mode === 'signup'
                  ? 'Registering'
                  : 'Authenticating'
                : mode === 'signup'
                  ? 'Sign Up'
                  : 'Login'}
            </span>
            <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-ink-muted/20 flex items-center justify-between text-xs text-ink-muted">
          <button
            type="button"
            onClick={() => switchMode(mode === 'signup' ? 'login' : 'signup')}
            className="text-signal-secondary hover:text-signal-primary transition-colors"
          >
            {mode === 'signup' ? 'Already registered? Login →' : 'New team? Sign Up →'}
          </button>
          <a href="/board" className="text-signal-secondary hover:text-signal-primary transition-colors">
            Live leaderboard →
          </a>
        </div>
      </div>
    </main>
  );
};
