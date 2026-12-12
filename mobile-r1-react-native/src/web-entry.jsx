import React from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App.js';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            flex: 1,
            background: '#0B0C10',
            color: '#F8FAFC',
            padding: 20,
            fontFamily: 'monospace',
          }}
        >
          <h3 style={{ color: '#FF4D00', marginTop: 0 }}>JARVIS R1 RECOVERED FROM ERROR</h3>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: '#FFB800' }}>
            {String(this.state.error?.message || this.state.error)}
          </pre>
          <button
            onClick={() => this.setState({ error: null })}
            style={{
              background: '#FF4D00',
              color: '#0B0C10',
              border: 'none',
              padding: '10px 18px',
              borderRadius: 10,
              fontWeight: 900,
              marginTop: 12,
            }}
          >
            RELOAD UI
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
