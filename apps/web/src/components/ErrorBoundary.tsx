import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui/Button";
import { ErrorState } from "./ui/Feedback";

interface Props {
  children: ReactNode;
  /** Rendered instead of the children after a render error. Defaults to a plain full-screen message. */
  fallback?: ReactNode | ((reset: () => void) => ReactNode);
  /** When this value changes (e.g. the route), the boundary clears its error and tries again. */
  resetKey?: unknown;
  /** The default fallback's explanation (what still works). */
  body?: string;
}

interface State {
  error: Error | null;
  resetKey: unknown;
}

/**
 * One render throw (bad map data, an unexpected payload) must not blank the whole control room.
 * Logs only the message, never props/state (they can hold names, phones, coordinates).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    console.error("UI error:", error.message);
  }

  private reset = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    const { fallback } = this.props;
    if (typeof fallback === "function") return fallback(this.reset);
    if (fallback !== undefined) return fallback;
    return (
      <div role="alert" className="flex h-full min-h-dvh flex-col items-center justify-center bg-bg">
        <ErrorState
          title="Something went wrong on this screen."
          body={this.props.body ?? "Try again, or reload the page."}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={this.reset}>
                Try again
              </Button>
              <Button onClick={() => window.location.reload()}>Reload</Button>
            </div>
          }
        />
      </div>
    );
  }
}
