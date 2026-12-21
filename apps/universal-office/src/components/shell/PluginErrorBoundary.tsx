import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { useT, type I18nKey } from "@/i18n";

interface Props {
  pluginId: string;
  children: React.ReactNode;
}

interface InnerProps extends Props {
  t: (key: I18nKey, vars?: Record<string, string | number>) => string;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

class PluginErrorBoundaryInner extends React.Component<InnerProps, State> {
  constructor(props: InnerProps) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || "",
    };
  }

  componentDidUpdate(prevProps: InnerProps): void {
    if (prevProps.pluginId !== this.props.pluginId && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  render() {
    if (this.state.hasError) {
      const { t, pluginId } = this.props;
      const message = this.state.errorMessage || t("app.unknownRenderError");
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 bg-light-background dark:bg-dark-background text-center gap-3">
          <div className="w-10 h-10 rounded bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            {t("app.errorBoundaryTitle")}
          </h2>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md">
            {t("app.errorBoundaryDesc", { pluginId, message })}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: "" })}
            className="h-8 px-3 rounded-sm bg-office-blue text-white text-label-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t("app.reloadPlugin")}</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function PluginErrorBoundary({ pluginId, children }: Props) {
  const { t } = useT();
  return (
    <PluginErrorBoundaryInner pluginId={pluginId} t={t}>
      {children}
    </PluginErrorBoundaryInner>
  );
}
