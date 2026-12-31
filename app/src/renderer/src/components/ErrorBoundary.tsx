import { Component, type ErrorInfo, type ReactNode } from 'react'

/** Keeps one broken view from blanking the whole window. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error): { error: Error } { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo): void { console.error('View crashed:', error, info.componentStack) }
  componentDidUpdate(prev: { resetKey?: string }): void { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }) }
  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="empty-state">
        <h3>This view hit a problem</h3>
        <p>Your design is safe. {this.state.error.message}</p>
        <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    )
  }
}
