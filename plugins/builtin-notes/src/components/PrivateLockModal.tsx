import React, { useEffect, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import { Eye, EyeOff, KeyRound, Lock, LockOpen, ShieldCheck, X } from "lucide-react";
import { notesStore } from "../store";
import { useNotesI18n } from "../i18n";

export type PrivateLockModalMode =
  | "setup"
  | "verify-create"
  | "verify-enable"
  | "verify-remove"
  | "change";

export interface PrivateLockModalProps {
  open: boolean;
  mode: PrivateLockModalMode;
  layoutMode?: LayoutMode;
  noteTitle?: string;
  onClose: () => void;
  onSuccess: () => void;
}

export const PrivateLockModal: React.FC<PrivateLockModalProps> = ({
  open,
  mode,
  layoutMode = "desktop",
  noteTitle,
  onClose,
  onSuccess,
}) => {
  const isMobile = layoutMode === "mobile";
  const { t } = useNotesI18n();
  const [oldPassword, setOldPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [hint, setHint] = useState("");
  const [showOld, setShowOld] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const existingHint = open ? notesStore.getVaultHint() : undefined;

  useEffect(() => {
    if (!open) return;
    setOldPassword("");
    setPassword("");
    setConfirmPassword("");
    setHint(mode === "change" ? notesStore.getVaultHint() ?? "" : "");
    setShowOld(false);
    setShowPassword(false);
    setShowConfirm(false);
    setError(null);
    setSubmitting(false);
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !submitting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const isVerifyMode =
    mode === "verify-create" ||
    mode === "verify-enable" ||
    mode === "verify-remove";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (mode === "setup") {
      if (password.length < 4) {
        setError(t("lockModal.errMinLen"));
        return;
      }
      if (password !== confirmPassword) {
        setError(t("lockModal.errMismatch"));
        return;
      }
      setSubmitting(true);
      try {
        await notesStore.setVaultPassword(password, hint.trim() || undefined);
        onSuccess();
      } catch {
        setError(t("lockModal.errSetupFailed"));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (isVerifyMode) {
      if (!password) {
        setError(t("lockModal.errEnterPassword"));
        return;
      }
      setSubmitting(true);
      try {
        const ok = await notesStore.verifyVaultPassword(password);
        if (!ok) {
          setError(t("lockModal.errWrongPassword"));
          return;
        }
        onSuccess();
      } catch {
        setError(t("lockModal.errVerifyFailed"));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // mode === "change"
    if (!oldPassword) {
      setError(t("lockModal.errEnterCurrent"));
      return;
    }
    if (password.length < 4) {
      setError(t("lockModal.errNewMinLen"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("lockModal.errNewMismatch"));
      return;
    }
    setSubmitting(true);
    try {
      const ok = await notesStore.changeVaultPassword(
        oldPassword,
        password,
        hint.trim() || undefined
      );
      if (!ok) {
        setError(t("lockModal.errWrongCurrent"));
        return;
      }
      onSuccess();
    } catch {
      setError(t("lockModal.errChangeFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    mode === "setup"
      ? t("lockModal.titleSetup")
      : mode === "verify-create"
        ? t("lockModal.titleVerifyCreate")
        : mode === "verify-enable"
          ? t("lockModal.titleVerifyEnable")
          : mode === "verify-remove"
            ? t("lockModal.titleVerifyRemoveReal")
            : t("lockModal.titleChange");

  const description =
    mode === "setup"
      ? noteTitle
        ? t("lockModal.descSetupWithNote", { title: noteTitle })
        : t("lockModal.descSetup")
      : mode === "verify-create"
        ? t("lockModal.descVerifyCreate")
        : mode === "verify-enable"
          ? t("lockModal.descVerifyEnable", {
              title: noteTitle || t("common.currentNote"),
            })
          : mode === "verify-remove"
            ? t("lockModal.descVerifyRemoveReal", {
                title: noteTitle || t("common.currentNote"),
              })
            : t("lockModal.descChange");

  const submitLabel =
    mode === "setup"
      ? t("lockModal.submitSetup")
      : mode === "verify-create"
        ? t("lockModal.submitVerifyCreate")
        : mode === "verify-enable"
          ? t("lockModal.submitVerifyEnable")
          : mode === "verify-remove"
            ? t("lockModal.submitVerifyRemoveReal")
            : t("lockModal.submitChange");

  const HeaderIcon =
    mode === "setup" || mode === "verify-create"
      ? ShieldCheck
      : mode === "verify-enable"
        ? Lock
        : mode === "verify-remove"
          ? LockOpen
          : KeyRound;

  const isRemoveMode = mode === "verify-remove";
  const headerIconClass = isRemoveMode
    ? "bg-light-error-container/60 dark:bg-dark-error-container/40 text-light-error dark:text-dark-error"
    : "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary";
  const submitButtonClass = isRemoveMode
    ? "bg-light-error hover:opacity-90 text-white"
    : "bg-office-blue hover:bg-light-primary text-white";

  const inputBaseClass = isMobile
    ? "w-full h-10 pl-3.5 pr-10 rounded-xl bg-light-surface-container/60 dark:bg-dark-surface-container/70 border border-light-outline-variant dark:border-dark-outline-variant text-[14.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors duration-150"
    : "w-full h-9 pl-3 pr-9 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors duration-150";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="private-lock-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-50 flex justify-center bg-black/40 backdrop-blur-[2px] ${
        isMobile ? "items-end p-0" : "items-center p-4"
      }`}
    >
      <div
        style={
          isMobile
            ? { paddingBottom: "max(10px, env(safe-area-inset-bottom, 0px))" }
            : undefined
        }
        className={`w-full ${
          isMobile
            ? "max-w-[500px] max-h-[90dvh] rounded-t-[22px] border-t overflow-y-auto"
            : "max-w-[400px] rounded-lg border overflow-hidden"
        } bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant shadow-[0_18px_48px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.55)] animate-fade-slide`}
      >
        {isMobile && (
          <div className="pt-2.5 pb-0.5 flex justify-center">
            <span
              aria-hidden="true"
              className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
            />
          </div>
        )}
        {/* Header */}
        <div className="px-5 pt-5 pb-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`w-9 h-9 rounded-md shrink-0 flex items-center justify-center ${headerIconClass}`}>
              <HeaderIcon className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="private-lock-modal-title"
                className="font-headline text-title-sm font-semibold text-light-on-surface dark:text-dark-on-surface"
              >
                {title}
              </h2>
              <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t("lockModal.closeAria")}
            className="w-7 h-7 rounded-sm shrink-0 flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="px-5 pt-2 pb-5 flex flex-col gap-3.5">
          {mode === "change" && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("lockModal.currentPassword")}
                </label>
                {existingHint && (
                  <span className="text-[11px] text-light-outline dark:text-dark-outline truncate max-w-[200px]">
                    {t("lockModal.hintPrefix", { hint: existingHint })}
                  </span>
                )}
              </div>
              <div className="relative flex items-center">
                <input
                  autoFocus
                  type={showOld ? "text" : "password"}
                  value={oldPassword}
                  disabled={submitting}
                  onChange={(e) => {
                    setOldPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={t("lockModal.currentPlaceholder")}
                  autoComplete="current-password"
                  className={inputBaseClass}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowOld((v) => !v)}
                  aria-label={showOld ? t("lockModal.hidePassword") : t("lockModal.showPassword")}
                  className="absolute right-2 w-6 h-6 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                >
                  {showOld ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}

          {/* Primary Password Input */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                {isVerifyMode ? t("lockModal.vaultPassword") : t("lockModal.newPassword")}
              </label>
              {isVerifyMode && existingHint && (
                <span className="text-[11px] text-light-outline dark:text-dark-outline truncate max-w-[210px]">
                  {t("lockModal.hintPrefix", { hint: existingHint })}
                </span>
              )}
              {!isVerifyMode && (
                <span className="text-[11px] text-light-outline dark:text-dark-outline">
                  {t("lockModal.minCharsHint")}
                </span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                autoFocus={mode !== "change"}
                type={showPassword ? "text" : "password"}
                value={password}
                disabled={submitting}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={
                  isVerifyMode
                    ? t("lockModal.enterVaultPlaceholder")
                    : t("lockModal.setPasswordPlaceholder")
                }
                autoComplete={isVerifyMode ? "current-password" : "new-password"}
                className={inputBaseClass}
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
          </div>

          {/* Confirm Password & Hint (setup / change) */}
          {!isVerifyMode && (
            <>
              <div className="flex flex-col gap-1">
                <label className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                  {mode === "change"
                    ? t("lockModal.confirmNewPassword")
                    : t("lockModal.confirmPassword")}
                </label>
                <div className="relative flex items-center">
                  <input
                    type={showConfirm ? "text" : "password"}
                    value={confirmPassword}
                    disabled={submitting}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={t("lockModal.confirmPlaceholder")}
                    autoComplete="new-password"
                    className={inputBaseClass}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? t("lockModal.hidePassword") : t("lockModal.showPassword")}
                    className="absolute right-2 w-6 h-6 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  >
                    {showConfirm ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                  {mode === "change" ? t("lockModal.newHintLabel") : t("lockModal.hintLabel")}
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={hint}
                  disabled={submitting}
                  onChange={(e) => setHint(e.target.value)}
                  placeholder={t("lockModal.hintPlaceholder")}
                  className="w-full h-9 px-3 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors duration-150"
                />
              </div>
            </>
          )}

          {/* Inline Error */}
          {error && (
            <div
              role="alert"
              className="px-3 py-2 rounded-sm bg-light-error-container/60 dark:bg-dark-error-container/35 border border-light-error/30 dark:border-dark-error/35 text-body-sm text-light-on-error-container dark:text-dark-on-error-container flex items-center gap-2"
            >
              <Lock className="w-3.5 h-3.5 shrink-0 text-light-error dark:text-dark-error" />
              <span>{error}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className={`${
                isMobile ? "flex-1 h-10 rounded-xl text-[14px]" : "h-8 rounded-sm text-label-lg"
              } px-3.5 bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-150 disabled:opacity-50`}
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`${
                isMobile ? "flex-1 h-10 rounded-xl text-[14px]" : "h-8 rounded-sm text-label-lg"
              } px-4 font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 disabled:opacity-55 ${submitButtonClass}`}
            >
              <span>{submitting ? t("common.processing") : submitLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
