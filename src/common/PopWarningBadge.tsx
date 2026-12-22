import { COLOR_WARNING_FG, COLOR_WARNING_BG, COLOR_WARNING_TEXT, FONT_SANS } from '../styles/constants';
import { isLowPower, LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { HelpTip } from './HelpTip';

interface PopWarningBadgeProps {
  is3v3?: boolean;
  nNormal?: number;
  nObese?: number;
  samplesKept?: string[];
  compact?: boolean;
  /**
   * Offer the explanation behind a (?) beside the badge (default), so it can
   * be read by keyboard and on a touch screen. A host that already states it
   * in view, or whose row is itself a control (the QC sizes table: a press on
   * the row opens the track), passes false and keeps only the hover title.
   */
  explain?: boolean;
}

export function PopWarningBadge({ is3v3, nNormal, nObese, samplesKept, compact = false, explain = true }: PopWarningBadgeProps) {
  // Warn only when a group is genuinely under-powered: fewer than 3 replicates on
  // one side (e.g. the macaque 2v3 case where a sample was dropped). Balanced or
  // larger bulk designs (7v8, 3v4, …) are normal and must NOT trigger this badge.
  // Single-sourced via isLowPower so QC KPI, sidebar badge, and this badge agree.
  if (is3v3 || !isLowPower({ nNormal, nObese })) return null;

  // The badge states the counts, case first like the arm pills it sits beside
  // (ArmPills), and names the condition; the one sentence that
  // explains it (qcFlags.ts) is the same wherever low power is marked.
  const text = `⚠ n = ${nObese} vs ${nNormal} · low power`;
  const kept = samplesKept?.length ? ` Samples kept: ${samplesKept.join(', ')}.` : '';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      <span
        role="status"
        aria-live="polite"
        title={`${LOW_POWER_EXPLANATION}${kept}`}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          fontSize: 11, fontFamily: FONT_SANS,
          padding: '1px 6px', borderRadius: 4,
          background: COLOR_WARNING_BG,
          border: `1px solid ${COLOR_WARNING_FG}`,
          color: COLOR_WARNING_TEXT,
          whiteSpace: 'nowrap', flexShrink: 0,
        }}
      >
        {compact ? '⚠' : text}
      </span>
      {explain && !compact && (
        <HelpTip label="About low power" width={300}>
          {LOW_POWER_EXPLANATION}{kept}
        </HelpTip>
      )}
    </span>
  );
}
