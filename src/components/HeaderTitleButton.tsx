/** The title in a page's header, which opens the settings of what it names. */
export function HeaderTitleButton({
  title,
  onClick,
}: {
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="block w-full cursor-pointer truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
      onClick={onClick}
    >
      {title}
    </button>
  );
}
