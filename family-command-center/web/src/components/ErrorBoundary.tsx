import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Icon } from './Icon.js';

interface Props {
  /** Changing this value (usually the route path) clears a previous error. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  message: string | null;
}

/**
 * Keeps one broken screen from taking down the whole shell. On a TV with no
 * keyboard there is no way to recover from a blank page, so the fallback always
 * offers a way back to the dashboard.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Screen failed to render', error, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (previous.resetKey !== this.props.resetKey && this.state.message) {
      this.setState({ message: null });
    }
  }

  render(): ReactNode {
    if (!this.state.message) return this.props.children;
    return (
      <div className="page">
        <div className="panel" style={{ maxWidth: 620 }}>
          <div className="panel__head">
            <span className="panel__icon" style={{ color: 'var(--amber)' }}>
              <Icon name="alert" size={18} />
            </span>
            <div className="panel__titles">
              <div className="panel__title">This screen hit a problem</div>
              <div className="panel__sub">The rest of the command center still works.</div>
            </div>
          </div>
          <div className="panel__body">
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
              {this.state.message}
            </p>
            <div className="row gap-8">
              <a className="btn btn--primary" href="/" data-focusable>
                <Icon name="home" size={15} /> Back to dashboard
              </a>
              <button className="btn" onClick={() => window.location.reload()} data-focusable>
                <Icon name="refresh" size={15} /> Reload
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
