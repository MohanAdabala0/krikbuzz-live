import { Component, type ReactNode } from 'react';

/** If a bug breaks the page, shows a way back instead of a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="broken" role="alert">
        <h1>Something went wrong on this page</h1>
        <p>The match is still going on. Your points and picks are safe.</p>
        <button type="button" onClick={() => location.reload()}>Load the page again</button>
      </main>
    );
  }
}
