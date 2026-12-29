import { Component } from "react";
import { AlertTriangle, PhoneCall, RotateCcw } from "lucide-react";

export function MapErrorFallback({ onRetry }) {
  return (
    <div className="ds-map-error-fallback" role="alert">
      <div className="ds-map-error-card">
        <AlertTriangle size={22} strokeWidth={2} className="ds-map-error-icon" aria-hidden="true" />
        <h2 className="ds-map-error-title">Map could not be displayed</h2>
        <p className="ds-map-error-copy">
          The map ran into an error, but shelters, alerts, AlertX AI, and emergency calling still work.
        </p>
        <div className="ds-map-error-actions">
          <a href="tel:112" className="ds-map-error-btn ds-map-error-btn--emergency">
            <PhoneCall size={15} strokeWidth={2.2} aria-hidden="true" />
            <span>Open dialer (112)</span>
          </a>
          {typeof onRetry === "function" && (
            <button
              type="button"
              className="ds-map-error-btn"
              onClick={onRetry}
            >
              <RotateCcw size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>Retry map</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default class MapErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
    this.handleRetry = this.handleRetry.bind(this);
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error("[MapErrorBoundary] Caught map error:", error);
    if (errorInfo?.componentStack) {
      console.error("[MapErrorBoundary] Component stack:", errorInfo.componentStack);
    }
  }

  handleRetry() {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  }

  render() {
    if (this.state.hasError) {
      return <MapErrorFallback onRetry={this.handleRetry} />;
    }
    return this.props.children;
  }
}
