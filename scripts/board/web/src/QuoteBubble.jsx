// A round speech bubble with quotation marks in it, for buttons that write to
// an agent: lucide's message-circle with its quote icon, filled, inside.
export function QuoteBubble({ className }) {
  const mark = 'v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z';
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719" />
      <g transform="translate(12 12) scale(0.5) translate(-12.5 -12)" fill="currentColor" stroke="none">
        <path d={`M16 3a2 2 0 0 0-2 2${mark}`} />
        <path d={`M5 3a2 2 0 0 0-2 2${mark}`} />
      </g>
    </svg>
  );
}
