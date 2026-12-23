import { STATUS_LABELS } from '../lib/format';

const STYLES = {
  submitted: 'bg-emerald-100 text-emerald-700',
  late: 'bg-amber-100 text-amber-700',
  missing: 'bg-red-100 text-red-700',
  excused: 'bg-sky-100 text-sky-700',
};

/* Teslim durumu rozeti: submitted | late | missing | excused (docs/api.md myStatus / status) */
export default function StatusBadge({ status }) {
  return (
    <span className={`badge ${STYLES[status] || 'bg-slate-100 text-slate-600'}`} data-testid="status-badge">
      {STATUS_LABELS[status] || status}
    </span>
  );
}
