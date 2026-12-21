import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, LockOpen } from "lucide-react";
import { notesStore, type NoteRecord } from "../store";
import { useNotesI18n } from "../i18n";

export interface PrivateNoteGateProps {
  note: NoteRecord;
  hint?: string;
  onUnlock: (password: string) => Promise<boolean>;
}

export const PrivateNoteGate: React.FC<PrivateNoteGateProps> = ({
  note,
  hint,
  onUnlock,
}) => {
  const { t } = useNotesI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const effectiveHint = hint ?? notesStore.getVaultHint();

  // Clear password and re-focus cleanly when switching between locked notes
  useEffect(() => {
    setPassword("");
    setShowPassword(false);
    setError(null);
    setVerifying(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [note.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifying) return;
    if (!password) {
      setError(t("gate.errEmpty"));
      inputRef.current?.focus();
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const ok = await onUnlock(password);
      if (!ok) {
        setError(t("gate.errWrong"));
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    } catch {
      setError(t("gate.errFailed"));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex items-center justify-center px-6 py-10 overflow-y-auto bg-light-surface dark:bg-dark-surface">
      <div className="w-full max-w-[392px] rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 px-7 py-8 shadow-[0_4px_24px_rgba(15,23,42,0.04)] dark:shadow-[0_6px_28px_rgba(0,0,0,0.28)] flex flex-col items-center text-center">
        {/* Lock Badge */}
        <div className="w-12 h-12 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container border border-office-blue/15 dark:border-dark-primary/25 text-office-blue dark:text-dark-primary flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>

        {/* Note Title */}
        <h2
          title={note.title || t("common.untitledNote")}
          className="mt-4 max-w-full truncate font-headline text-title-md font-semibold text-light-on-surface dark:text-dark-on-surface"
        >
          {note.title || t("common.untitledNote")}
        </h2>

        {/* Calm Privacy Subtitle */}
        <p className="mt-1.5 text-body-sm leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {t("gate.subtitle")}
        </p>

        {/* Optional Password Hint Badge */}
        {effectiveHint && (
          <div className="mt-3 inline-flex items-center max-w-full px-2.5 py-1 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span className="truncate">{t("gate.hint", { hint: effectiveHint })}</span>
          </div>
        )}

        {/* Unlock Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-5 w-full flex flex-col gap-3 text-left"
        >
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              autoFocus
              type={showPassword ? "text" : "password"}
              value={password}
              disabled={verifying}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder={t("gate.placeholder")}
              aria-label={t("gate.passwordAria")}
              autoComplete="current-password"
              className="w-full h-9 pl-3 pr-9 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors duration-150"
            />
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t("lockModal.hidePassword") : t("lockModal.showPassword")}
              className="absolute right-2 w-6 h-6 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
            >
              {showPassword ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {error && (
            <p
              role="alert"
              className="text-[12px] text-light-error dark:text-dark-error px-0.5"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={verifying || !password}
            className="w-full h-9 rounded-sm bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 disabled:opacity-50"
          >
            <LockOpen className="w-3.5 h-3.5" />
            <span>{verifying ? t("gate.verifying") : t("gate.unlock")}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
