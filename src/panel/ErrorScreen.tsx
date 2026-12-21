import { Component, type ReactNode } from "react";

/** Instead of an empty page when something in the panel breaks. */
export class ErrorScreen extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="p-screen" role="alert">
        <p>Något gick fel. Dina knappar och mallar finns kvar.</p>
        <button type="button" className="p-retry" onClick={() => window.location.reload()}>
          Ladda om
        </button>
      </div>
    );
  }
}
