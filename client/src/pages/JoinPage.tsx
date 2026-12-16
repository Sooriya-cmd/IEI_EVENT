import React, { useState } from 'react';
import { ShieldAlert, Terminal, KeyRound, ArrowRight } from 'lucide-react';
import { TypedText } from '../components/TypedText';
import type { SafeTeamSnapshot } from '../types';

interface JoinPageProps {
  eventName: string;
  reduceMotion: boolean;
  onJoined: (token: string, snapshot: SafeTeamSnapshot) => void;
}

export const JoinPage: React.FC<JoinPageProps> = ({ eventName, reduceMotion, onJoined }) => {
  const [playerName, setPlayerName] = useState('');
  const [eventCode, setEventCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/team/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teamName: playerName.trim(),
          eventCode: eventCode.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Unable to join operation');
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

        <div className="bg-void/90 border border-ink-muted/25 p-4 mb-6 text-sm font-sans text-ink-secondary leading-relaxed">
          <div className="flex items-center gap-2 font-mono text-signal-secondary text-xs mb-2">
            <Terminal className="w-4 h-4" strokeWidth={1.5} />
            <span>Intercepted transmission</span>
          </div>
          <TypedText
            text="Technopolis is under cyber-attack. You are operating solo as an incident-response analyst. Breach each security layer, assemble the master code, and restore the grid."
            reduceMotion={reduceMotion}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="player-name" className="block text-xs font-medium text-ink-secondary mb-2">
              Player callsign
            </label>
            <input
              id="player-name"
              type="text"
              required
              minLength={2}
              maxLength={32}
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Unique callsign"
              className="w-full px-3 py-2 bg-void border border-ink-muted/30 focus:border-signal-primary text-ink-primary placeholder:text-ink-muted text-sm"
            />
          </div>

          <div>
            <label htmlFor="event-code" className="block text-xs font-medium text-ink-secondary mb-2">
              Event access code
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
              <input
                id="event-code"
                type="text"
                required
                value={eventCode}
                onChange={(e) => setEventCode(e.target.value)}
                placeholder="Organizer access code"
                className="w-full pl-9 pr-3 py-2 bg-void border border-ink-muted/30 focus:border-signal-primary text-ink-primary placeholder:text-ink-muted text-sm uppercase"
              />
            </div>
          </div>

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
            <span>{loading ? 'Authenticating' : 'Begin operation'}</span>
            <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-ink-muted/20 flex items-center justify-between text-xs text-ink-muted">
          <span>Individual competition mode</span>
          <a href="/board" className="text-signal-secondary hover:text-signal-primary transition-colors">
            Live leaderboard →
          </a>
        </div>
      </div>
    </main>
  );
};
