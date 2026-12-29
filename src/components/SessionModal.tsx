import { CheckCircle2, Cloud, Loader2, LogOut, RefreshCw, User, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  FIREBASE_AUTH_PROVIDERS_URL,
  isValidUsername,
  mapAuthErrorMessage,
  signInWithUsername,
  signOutSession,
  signUpWithUsername,
} from '../lib/firebase';
import type { SessionState, WatchedEpisodesMap, WatchHistoryItem, WatchlistItem } from '../types';

interface SessionModalProps {
  open: boolean;
  onClose: () => void;
  session: SessionState | null;
  syncing: boolean;
  watchlistCount: number;
  historyCount: number;
  tvFavoritesCount: number;
  localSeed: {
    watchlist: WatchlistItem[];
    history: WatchHistoryItem[];
    tvFavorites: string[];
    streamBaseUrl?: string;
    watchedEpisodes?: WatchedEpisodesMap;
  };
  onSyncNow: () => void;
}

export function SessionModal({
  open,
  onClose,
  session,
  syncing,
  watchlistCount,
  historyCount,
  tvFavoritesCount,
  localSeed,
  onSyncNow,
}: SessionModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setProviderDisabled(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setProviderDisabled(false);

    if (!isValidUsername(username)) {
      setError('Identifiant invalide : 2 à 32 caractères (lettres, chiffres, _ . -).');
      return;
    }
    if (password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'register') {
        await signUpWithUsername(username, password, localSeed);
      } else {
        await signInWithUsername(username, password);
      }
      setPassword('');
      onClose();
    } catch (err) {
      const mapped = mapAuthErrorMessage(err);
      if (mapped === 'AUTH_EMAIL_PASSWORD_DISABLED') {
        setProviderDisabled(true);
      } else {
        setError(mapped);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await signOutSession();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Session utilisateur"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#0c110c] border border-[#1f291f] shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[#1b241b] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#162514] border border-[#65c429]/40 flex items-center justify-center text-[#65c429]">
              <User className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#f3f5f1]">
                {session ? 'Ma session' : 'Session GrinchTV'}
              </h2>
              <p className="text-xs text-[#909c8f]">
                Synchronisée entre tous vos PC
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-8 w-8 rounded-lg bg-white/[0.06] text-[#c5cfc4] hover:text-white hover:bg-white/[0.12] flex items-center justify-center transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {session ? (
            <>
              <div className="rounded-xl bg-[#101810] border border-[#1f2d1e] p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-[#8e9b8d]">Connecté en tant que</p>
                  <p className="font-display text-lg font-bold text-[#f3f5f1] truncate">
                    {session.username}
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#65c429] shrink-0">
                  {syncing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Synchro...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Cloud actif</span>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-xl bg-[#111611] border border-[#1f271f] p-3">
                  <p className="text-lg font-bold text-[#f3f5f1] tabular-nums">{historyCount}</p>
                  <p className="text-[11px] text-[#909c8f]">Reprises</p>
                </div>
                <div className="rounded-xl bg-[#111611] border border-[#1f271f] p-3">
                  <p className="text-lg font-bold text-[#f3f5f1] tabular-nums">{watchlistCount}</p>
                  <p className="text-[11px] text-[#909c8f]">Ma liste</p>
                </div>
                <div className="rounded-xl bg-[#111611] border border-[#1f271f] p-3">
                  <p className="text-lg font-bold text-[#f3f5f1] tabular-nums">{tvFavoritesCount}</p>
                  <p className="text-[11px] text-[#909c8f]">Favoris TV</p>
                </div>
              </div>

              <p className="text-xs text-[#9aa39a] leading-relaxed">
                Votre historique, vos saisons/épisodes, minutes de reprise, favoris TV et « Ma liste » sont sauvegardés automatiquement sur cette session. Connectez-vous avec le même identifiant sur un autre PC pour tout retrouver.
              </p>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={syncing}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#182416] border border-[#2c4228] text-sm font-medium text-[#d7e8d4] hover:bg-[#1f301c] disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Actualiser</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#241313] border border-[#4a2222] text-sm font-medium text-[#f5b4b4] hover:bg-[#311818] disabled:opacity-50 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Déconnexion</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#111611] border border-[#1f271f]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'login'
                      ? 'bg-[#65c429] text-[#071104]'
                      : 'text-[#9aa39a] hover:text-white'
                  }`}
                >
                  Connexion
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'register'
                      ? 'bg-[#65c429] text-[#071104]'
                      : 'text-[#9aa39a] hover:text-white'
                  }`}
                >
                  Créer une session
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="session-username" className="block text-xs font-medium text-[#c5cfc4]">
                    Nom d’utilisateur
                  </label>
                  <input
                    id="session-username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ex: donovan"
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#121812] border border-[#243024] text-sm text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="session-password" className="block text-xs font-medium text-[#c5cfc4]">
                    Mot de passe
                  </label>
                  <input
                    id="session-password"
                    type="password"
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 caractères"
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#121812] border border-[#243024] text-sm text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                  />
                </div>

                {error && (
                  <div className="rounded-xl bg-[#d9383a]/12 border border-[#d9383a]/40 px-3.5 py-2.5 text-xs text-[#f7baba]">
                    {error}
                  </div>
                )}

                {providerDisabled && (
                  <div className="rounded-xl bg-[#27210f] border border-[#e3b341]/40 px-3.5 py-3 text-xs text-[#f5df9f] space-y-2 leading-relaxed">
                    <p className="font-semibold text-[#ffd873]">
                      Activation unique requise dans Firebase :
                    </p>
                    <p>
                      1. Ouvrez{' '}
                      <a
                        href={FIREBASE_AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-medium text-white"
                      >
                        Firebase Authentication
                      </a>
                      .<br />
                      2. Cliquez sur <strong>E-mail/Mot de passe</strong>.<br />
                      3. Activez-le puis cliquez sur <strong>Enregistrer</strong>.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] disabled:opacity-60 transition-colors"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Cloud className="h-4 w-4" />
                  )}
                  <span>
                    {mode === 'register'
                      ? 'Créer et synchroniser ma session'
                      : 'Se connecter'}
                  </span>
                </button>
              </form>

              <p className="text-[11px] text-[#7f8a7e] text-center leading-relaxed">
                {mode === 'register'
                  ? 'Votre liste, historique et favoris actuels seront importés dans la nouvelle session.'
                  : 'Reprenez vos films, séries et chaînes TV exactement où vous vous êtes arrêté sur n’importe quel PC.'}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
