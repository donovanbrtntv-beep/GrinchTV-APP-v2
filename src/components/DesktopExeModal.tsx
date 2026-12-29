import { MonitorDown, Terminal, X } from 'lucide-react';
import { useEffect } from 'react';

interface DesktopExeModalProps {
  open: boolean;
  onClose: () => void;
}

export function DesktopExeModal({ open, onClose }: DesktopExeModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Application Windows portable"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl bg-[#0f130f] border border-[#1f271f] p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-[#182414] border border-[#65c429]/30 flex items-center justify-center text-[#65c429]">
              <MonitorDown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#f3f5f1]">
                Générer GrinchTV-App.exe
              </h2>
              <p className="text-xs text-[#9aa39a]">
                Packaging Electron natif inclus dans le projet
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-9 w-9 rounded-lg text-[#a3ada2] hover:bg-[#192119] hover:text-[#f3f5f1] flex items-center justify-center"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-[#c8d0c7] leading-relaxed">
          Cet environnement d&apos;aperçu fonctionne sur Linux et ne peut pas livrer un binaire Windows <code className="font-mono text-[#65c429]">.exe</code> directement dans le navigateur. En revanche, tous les fichiers pour compiler la véritable application portable Windows autonome (sans navigateur externe) sont déjà prêts dans le dépôt.
        </p>

        <div className="space-y-3 text-sm text-[#d7dfd6]">
          <div className="flex items-start gap-3">
            <Terminal className="h-4 w-4 text-[#65c429] mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Sur Windows (en un double-clic)</p>
              <p className="text-xs text-[#9aa39a] mt-0.5">
                Exportez ou téléchargez le projet, vérifiez que Node.js est installé, puis lancez <code className="font-mono text-[#d7dfd6]">build-windows-exe.bat</code>. Le fichier <code className="font-mono text-[#d7dfd6]">release/GrinchTV-App.exe</code> sera généré automatiquement.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <MonitorDown className="h-4 w-4 text-[#65c429] mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Via GitHub Actions (sans rien installer)</p>
              <p className="text-xs text-[#9aa39a] mt-0.5">
                Poussez le dépôt sur GitHub : le workflow <code className="font-mono text-[#d7dfd6]">.github/workflows/build-windows.yml</code> compile automatiquement <code className="font-mono text-[#d7dfd6]">GrinchTV-App.exe</code> dans l&apos;onglet Actions.
              </p>
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-[#1f271f] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#65c429] text-[#071104] text-sm font-medium hover:bg-[#74d338] transition-colors"
          >
            Compris
          </button>
        </div>
      </div>
    </div>
  );
}
