import React from 'react';
import { Logger } from '../../shared/logger.js';
import { buildDiagnosticInfo } from '../popup/error-helper.js';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      copied: false
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      error: error instanceof Error ? error : new Error(String(error || 'Unexpected UI error'))
    };
  }

  componentDidCatch(error) {
    Logger.error(`PHERO ${this.props.surface || 'ui'} error boundary caught exception`, error);
  }

  handleCopyDiagnostics = async () => {
    const err = this.state.error;
    const diagText = buildDiagnosticInfo({
      providerId: this.props.providerId || null,
      error: {
        code: 'ui_render_error',
        title: err?.name || 'Error',
        message: err?.message || 'Unexpected rendering error'
      }
    });
    try {
      await navigator.clipboard?.writeText(diagText);
      this.setState({ copied: true });
      setTimeout(() => this.setState({ copied: false }), 2000);
    } catch { /* ignore */ }
  };

  handleReset = () => {
    this.setState({ hasError: false, error: null, copied: false });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const surfaceLabel = this.props.surface === 'pill' ? 'floating button' : 'popup';
    const message = this.state.error?.message || 'An unexpected interface error occurred.';

    return (
      <div
        role="alert"
        style={{
          backgroundColor: '#09090B',
          color: '#F4F4F6',
          border: '1px solid rgba(244, 63, 94, 0.4)',
          borderRadius: '12px',
          padding: '12px',
          fontSize: '12px',
          lineHeight: '1.4',
          maxWidth: '320px',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
        }}
      >
        <div style={{ fontWeight: 600, color: '#FECDD3', marginBottom: '4px' }}>
          PHERO {surfaceLabel} encountered an error
        </div>
        <div style={{ color: '#A1A1AA', fontSize: '11px', marginBottom: '10px', wordBreak: 'break-word' }}>
          {message}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={this.handleCopyDiagnostics}
            style={{
              backgroundColor: '#18181B',
              color: '#F4F4F6',
              border: '1px solid #36363A',
              borderRadius: '6px',
              padding: '4px 8px',
              fontSize: '11px',
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            {this.state.copied ? 'Diagnostic info copied' : 'Copy diagnostic info'}
          </button>
          <button
            type="button"
            onClick={this.handleReset}
            style={{
              backgroundColor: 'transparent',
              color: '#A1A1AA',
              border: '1px solid #232326',
              borderRadius: '6px',
              padding: '4px 8px',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }
}
