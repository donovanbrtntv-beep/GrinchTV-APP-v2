import { Check, Loader2, Lock, RefreshCw, RotateCcw, Settings, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  type BlinkFluxConfig,
  type MoviezConfig,
  DEFAULT_BLINKFLUX_API_KEY,
  DEFAULT_BLINKFLUX_BASE_URL,
  DEFAULT_MOVIEZ_BASE_URL,
  DEFAULT_STREAM_BASE_URL,
  normalizeStreamBaseUrl,
  resetBlinkFluxConfig,
  resetMoviezConfig,
  resetStreamBaseUrl,
  saveBlinkFluxConfig,
  saveMoviezConfig,
  saveStreamBaseUrl,
} from '../lib/storage';
import {
  type DesktopUpdateStatus,
  fetchDesktopUpdateStatus,
  triggerDesktopUpdateCheck,
} from './UpdateBanner';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  streamBaseUrl: string;
  onChangeStreamBaseUrl: (nextUrl: string) => void;
  blinkFluxConfig: BlinkFluxConfig;
  onChangeBlinkFluxConfig: (next: BlinkFluxConfig) => void;
  moviezConfig: MoviezConfig;
  onChangeMoviezConfig: (next: MoviezConfig) => void;
}

const SETTINGS_UNLOCK_CODE = 'GrinchTV';

export function SettingsModal({
  open,
  onClose,
  streamBaseUrl,
  onChangeStreamBaseUrl,
  blinkFluxConfig,
  onChangeBlinkFluxConfig,
  moviezConfig,
  onChangeMoviezConfig,
}: SettingsModalProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState(streamBaseUrl);
  const [bfUrlInput, setBfUrlInput] = useState(blinkFluxConfig.baseUrl);
  const [bfKeyInput, setBfKeyInput] = useState(blinkFluxConfig.apiKey);
  const [mzUrlInput, setMzUrlInput] = useState(moviezConfig.baseUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<DesktopUpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Re-lock and reset fields every time the modal opens/closes
  useEffect(() => {
    if (!open) {
      setUnlocked(false);
      setPassword('');
      setAuthError(null);
      setUrlError(null);
      setSavedOk(false);
      setCheckingUpdate(false);
      return;
    }
    setUrlInput(streamBaseUrl);
    setBfUrlInput(blinkFluxConfig.baseUrl);
    setBfKeyInput(blinkFluxConfig.apiKey);
    setMzUrlInput(moviezConfig.baseUrl);
    void fetchDesktopUpdateStatus().then((st) => {
      if (st) setUpdateStatus(st);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, streamBaseUrl, blinkFluxConfig, moviezConfig, onClose]);

  if (!open) return null;

  const handleManualUpdateCheck = async () => {
    setCheckingUpdate(true);
    const initial = await triggerDesktopUpdateCheck();
    if (initial) setUpdateStatus(initial);
    window.dispatchEvent(new Event('grinchtv:update-check'));
    for (let i = 0; i < 12; i += 1) {
      await new Promise((r) => window.setTimeout(r, 600));
      const polled = await fetchDesktopUpdateStatus();
      if (!polled) break;
      setUpdateStatus(polled);
      if (polled.state !== 'checking' && polled.state !== 'idle') break;
    }
    setCheckingUpdate(false);
  };

  const handleUnlock = (e: FormEvent) => {
    e.preventDefault();
    if (password === SETTINGS_UNLOCK_CODE) {
      setUnlocked(true);
      setPassword('');
      setAuthError(null);
    } else {
      setAuthError('Mot de passe incorrect.');
    }
  };

  const handleSaveUrl = (e: FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    setSavedOk(false);
    const normalized = normalizeStreamBaseUrl(urlInput);
    if (!normalized) {
      setUrlError('URL Source 1 invalide. Utilisez une adresse commençant par https:// ou http://');
      return;
    }
    const normalizedBf = normalizeStreamBaseUrl(bfUrlInput);
    if (!normalizedBf || !bfKeyInput.trim()) {
      setUrlError('URL ou clé API BlinkFlux invalide.');
      return;
    }
    const normalizedMz = normalizeStreamBaseUrl(mzUrlInput);
    if (!normalizedMz) {
      setUrlError('URL Source 3 (Moviez) invalide.');
      return;
    }
    const saved = saveStreamBaseUrl(normalized);
    const savedBf = saveBlinkFluxConfig({ baseUrl: normalizedBf, apiKey: bfKeyInput.trim() });
    const savedMz = saveMoviezConfig({ baseUrl: normalizedMz });
    if (!saved || !savedBf || !savedMz) {
      setUrlError('Impossible d’enregistrer ces paramètres.');
      return;
    }
    setUrlInput(saved);
    setBfUrlInput(savedBf.baseUrl);
    setBfKeyInput(savedBf.apiKey);
    setMzUrlInput(savedMz.baseUrl);
    onChangeStreamBaseUrl(saved);
    onChangeBlinkFluxConfig(savedBf);
    onChangeMoviezConfig(savedMz);
    setSavedOk(true);
    window.setTimeout(() => setSavedOk(false), 2000);
  };

  const handleReset = () => {
    const def = resetStreamBaseUrl();
    const defBf = resetBlinkFluxConfig();
    const defMz = resetMoviezConfig();
    setUrlInput(def);
    setBfUrlInput(defBf.baseUrl);
    setBfKeyInput(defBf.apiKey);
    setMzUrlInput(defMz.baseUrl);
    setUrlError(null);
    onChangeStreamBaseUrl(def);
    onChangeBlinkFluxConfig(defBf);
    onChangeMoviezConfig(defMz);
    setSavedOk(true);
    window.setTimeout(() => setSavedOk(false), 2000);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Paramètres"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#0c110c] border border-[#1f291f] shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[#1b241b] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#162514] border border-[#65c429]/40 flex items-center justify-center text-[#65c429]">
              {unlocked ? <Settings className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#f3f5f1]">
                Paramètres
              </h2>
              <p className="text-xs text-[#909c8f]">
                {unlocked ? 'Source du lecteur vidéo' : 'Accès protégé par mot de passe'}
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

        <div className="p-6">
          {!unlocked ? (
            <form onSubmit={handleUnlock} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="settings-password"
                  className="block text-xs font-medium text-[#c5cfc4]"
                >
                  Mot de passe
                </label>
                <input
                  id="settings-password"
                  type="password"
                  autoFocus
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Entrez le mot de passe"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#121812] border border-[#243024] text-sm text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                />
              </div>

              {authError && (
                <div className="rounded-xl bg-[#d9383a]/12 border border-[#d9383a]/40 px-3.5 py-2.5 text-xs text-[#f7baba]">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors"
              >
                <Lock className="h-4 w-4" />
                <span>Déverrouiller</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSaveUrl} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="settings-stream-url"
                  className="block text-xs font-medium text-[#c5cfc4]"
                >
                  URL du lecteur (domaine de base)
                </label>
                <input
                  id="settings-stream-url"
                  type="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                    if (savedOk) setSavedOk(false);
                  }}
                  placeholder={DEFAULT_STREAM_BASE_URL}
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#121812] border border-[#243024] text-sm font-mono text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                />
                <p className="text-[11px] text-[#839082] leading-relaxed">
                  Modifiez cette adresse si HeiwaStream change de nom de domaine (`/embed/movie/...` et `/embed/tv/...`).
                </p>
              </div>

               <div className="space-y-2 pt-3 border-t border-[#1b241b]">
                <label
                  htmlFor="settings-bf-url"
                  className="block text-xs font-medium text-[#c5cfc4]"
                >
                  Source 2 · BlinkFlux MP4 (URL API &amp; Clé)
                </label>
                <input
                  id="settings-bf-url"
                  type="url"
                  value={bfUrlInput}
                  onChange={(e) => {
                    setBfUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                    if (savedOk) setSavedOk(false);
                  }}
                  placeholder={DEFAULT_BLINKFLUX_BASE_URL}
                  required
                  className="w-full px-3.5 py-2 rounded-xl bg-[#121812] border border-[#243024] text-xs font-mono text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                />
                <input
                  id="settings-bf-key"
                  type="text"
                  value={bfKeyInput}
                  onChange={(e) => {
                    setBfKeyInput(e.target.value);
                    if (urlError) setUrlError(null);
                    if (savedOk) setSavedOk(false);
                  }}
                  placeholder={DEFAULT_BLINKFLUX_API_KEY}
                  required
                  aria-label="Clé API BlinkFlux"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#121812] border border-[#243024] text-xs font-mono text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                />
              </div>

              <div className="space-y-2 pt-3 border-t border-[#1b241b]">
                <label
                  htmlFor="settings-mz-url"
                  className="block text-xs font-medium text-[#c5cfc4]"
                >
                  Source 3 · Moviez (URL de base)
                </label>
                <input
                  id="settings-mz-url"
                  type="url"
                  value={mzUrlInput}
                  onChange={(e) => {
                    setMzUrlInput(e.target.value);
                    if (urlError) setUrlError(null);
                    if (savedOk) setSavedOk(false);
                  }}
                  placeholder={DEFAULT_MOVIEZ_BASE_URL}
                  required
                  className="w-full px-3.5 py-2 rounded-xl bg-[#121812] border border-[#243024] text-xs font-mono text-[#f3f5f1] placeholder:text-[#6f7b6e] focus:outline-none focus:border-[#65c429]"
                />
                <p className="text-[11px] text-[#839082] leading-relaxed">
                  Modifiez cette adresse si Moviez change de domaine (ex: `https://api.moviez.ac`).
                </p>
              </div>

              {urlError && (
                <div className="rounded-xl bg-[#d9383a]/12 border border-[#d9383a]/40 px-3.5 py-2.5 text-xs text-[#f7baba]">
                  {urlError}
                </div>
              )}

              {savedOk && (
                <div className="rounded-xl bg-[#162814] border border-[#65c429]/45 px-3.5 py-2.5 text-xs text-[#8ff052] inline-flex items-center gap-2 w-full">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>Paramètres enregistrés avec succès.</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors"
                >
                  <Check className="h-4 w-4" />
                  <span>Enregistrer</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  title={`Réinitialiser sur ${DEFAULT_STREAM_BASE_URL}`}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#151c15] border border-[#273327] text-xs font-medium text-[#c5cfc4] hover:text-white hover:bg-[#1c261c] transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Défaut</span>
                </button>
              </div>

              {updateStatus && (
                <div className="pt-4 mt-4 border-t border-[#1b241b] space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#c5cfc4]">
                        Mises à jour automatiques
                      </p>
                      <p className="text-[11px] text-[#839082] tabular-nums">
                        Version installée :{' '}
                        <span className="font-mono text-[#d7dfd6]">
                          {updateStatus.currentTag}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        checkingUpdate ||
                        updateStatus.state === 'checking' ||
                        updateStatus.state === 'downloading' ||
                        updateStatus.state === 'applying'
                      }
                      onClick={() => void handleManualUpdateCheck()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#151c15] border border-[#273327] text-xs font-medium text-[#d7dfd6] hover:bg-[#1c261c] hover:text-white disabled:opacity-50 transition-colors shrink-0"
                    >
                      {checkingUpdate || updateStatus.state === 'checking' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#65c429]" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>Vérifier</span>
                    </button>
                  </div>

                  {updateStatus.state === 'up_to_date' && (
                    <p className="text-[11px] text-[#8fd95d]">
                      Vous utilisez la dernière version disponible.
                    </p>
                  )}
                  {(updateStatus.state === 'downloading' ||
                    updateStatus.state === 'applying') && (
                    <p className="text-[11px] text-[#8fd95d] tabular-nums">
                      {updateStatus.state === 'applying'
                        ? `Installation de ${updateStatus.latestTag || ''} et redémarrage...`
                        : `Téléchargement de ${updateStatus.latestTag || ''} (${updateStatus.progress}%)...`}
                    </p>
                  )}
                  {updateStatus.state === 'error' && updateStatus.error && (
                    <p className="text-[11px] text-[#f7baba]">{updateStatus.error}</p>
                  )}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
