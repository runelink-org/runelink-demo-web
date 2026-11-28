// A dot with a line cut out of it, so the background shows through the line
export function DoNotDisturbIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      <path
        fillRule="evenodd"
        d="M12 1a11 11 0 1 0 0 22a11 11 0 1 0 0-22ZM7 10h10a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4Z"
      />
    </svg>
  );
}
