export default function Loading() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="skeleton h-28 rounded-card" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="skeleton h-24 rounded-card" />
        <div className="skeleton h-24 rounded-card" />
        <div className="skeleton h-24 rounded-card" />
        <div className="skeleton h-24 rounded-card" />
      </div>
      <div className="skeleton h-64 rounded-card" />
    </div>
  );
}
