export default function RiskLegend({
  lowLabel = "Low",
  highLabel = "High",
}) {
  return (
    <div
      className="ds-legend-horizontal"
      role="img"
      aria-label={`Risk legend from ${lowLabel} to ${highLabel}`}
    >
      <span className="ds-legend-label">{lowLabel}</span>
      <span className="ds-legend-bar-horizontal" aria-hidden="true" />
      <span className="ds-legend-label">{highLabel}</span>
    </div>
  );
}
