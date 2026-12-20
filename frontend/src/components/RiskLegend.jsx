export default function RiskLegend({
  lowLabel = "Low",
  highLabel = "High",
}) {
  return (
    <div className="ds-legend-pill" aria-label="Risk severity legend">
      <span>{lowLabel}</span>
      <span className="ds-legend-bar" aria-hidden="true" />
      <span>{highLabel}</span>
    </div>
  );
}
