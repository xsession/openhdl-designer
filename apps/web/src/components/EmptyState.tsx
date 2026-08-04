export function EmptyState({ text }: { text: string }) {
  return (
    <div className="empty">
      <strong>Nothing to display</strong>
      <span>{text}</span>
    </div>
  );
}
