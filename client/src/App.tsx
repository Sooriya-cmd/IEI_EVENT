import React, { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { OperationBlackoutBackground } from './components/OperationBlackoutBackground';
import { BoardPage } from './pages/BoardPage';
import { JoinPage } from './pages/JoinPage';
import { TeamMissionHub } from './pages/TeamMissionHub';
import type { SafeTeamSnapshot } from './types';
import { soundManager } from './utils/sound';

const TOKEN_KEY = 'ob_team_token';
const REDUCE_MOTION_KEY = 'ob_reduce_motion';

export const App: React.FC = () => {
  const path = window.location.pathname;
  const [muted, setMuted] = useState(() => soundManager.isMuted());
  const [reduceMotion, setReduceMotion] = useState(() => {
    if (localStorage.getItem(REDUCE_MOTION_KEY) === '1') return true;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  });

  const [eventName, setEventName] = useState('Operation Blackout');
  const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_KEY) || '');
  const [snapshot, setSnapshot] = useState<SafeTeamSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [booting, setBooting] = useState(path === '/' || path === '');

  const toggleMute = () => {
    const next = !muted;
    soundManager.setMuted(next);
    setMuted(next);
  };

  const toggleReduceMotion = () => {
    const next = !reduceMotion;
    setReduceMotion(next);
    localStorage.setItem(REDUCE_MOTION_KEY, next ? '1' : '0');
  };

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  }, [reduceMotion]);

  // Team route boot + socket sync
  useEffect(() => {
    if (path.startsWith('/board')) return;

    fetch('/api/public/info')
      .then((r) => r.json())
      .then((d) => {
        if (d.eventName) setEventName(d.eventName);
      })
      .catch(() => {});

    if (!token) {
      setBooting(false);
      return;
    }

    let socket: Socket | null = null;
    let cancelled = false;

    const loadSnapshot = async () => {
      try {
        const res = await fetch('/api/team/snapshot', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          localStorage.removeItem(TOKEN_KEY);
          if (!cancelled) {
            setToken('');
            setSnapshot(null);
          }
          return;
        }
        const snap: SafeTeamSnapshot = await res.json();
        if (!cancelled) {
          setServerOffsetMs(snap.serverTime - Date.now());
          setSnapshot((prev) => (!prev || snap.revision >= prev.revision ? snap : prev));
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    };

    loadSnapshot();

    socket = io({ auth: { role: 'team', token } });
    socket.on('connect', () => {
      setConnected(true);
      loadSnapshot();
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('team:update', (snap: SafeTeamSnapshot) => {
      setServerOffsetMs(snap.serverTime - Date.now());
      setSnapshot((prev) => (!prev || snap.revision >= prev.revision ? snap : prev));
    });
    socket.on('team:removed', () => {
      localStorage.removeItem(TOKEN_KEY);
      if (!cancelled) {
        setToken('');
        setSnapshot(null);
      }
    });

    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [path, token]);

  return (
    <div className="min-h-screen bg-base text-ink-primary relative">
      <OperationBlackoutBackground reduceMotion={reduceMotion} zIndex={0} />

      {path.startsWith('/board') ? (
        <BoardPage reduceMotion={reduceMotion} onToggleReduceMotion={toggleReduceMotion} />
      ) : booting ? (
        <div className="relative z-10 min-h-screen flex items-center justify-center text-signal-secondary font-display text-sm tracking-widest uppercase">
          ESTABLISHING ENCRYPTED LINK...
        </div>
      ) : snapshot && token ? (
        <TeamMissionHub
          snapshot={snapshot}
          token={token}
          connected={connected}
          serverOffsetMs={serverOffsetMs}
          muted={muted}
          onToggleMute={toggleMute}
          reduceMotion={reduceMotion}
          onToggleReduceMotion={toggleReduceMotion}
          onSnapshotUpdate={(snap) => {
            setServerOffsetMs(snap.serverTime - Date.now());
            setSnapshot(snap);
          }}
          onLeaveTeam={() => {
            localStorage.removeItem(TOKEN_KEY);
            setToken('');
            setSnapshot(null);
          }}
        />
      ) : (
        <JoinPage
          eventName={eventName}
          reduceMotion={reduceMotion}
          onJoined={(newToken, snap) => {
            localStorage.setItem(TOKEN_KEY, newToken);
            setToken(newToken);
            setServerOffsetMs(snap.serverTime - Date.now());
            setSnapshot(snap);
          }}
        />
      )}
    </div>
  );
};
