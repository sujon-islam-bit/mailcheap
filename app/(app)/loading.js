export default function Loading() {
	return (
		<div className="animate-pulse space-y-4 p-6" aria-busy="true">
			<div className="h-8 w-56 rounded bg-muted" />
			<div className="h-4 w-80 max-w-full rounded bg-muted" />
			<div className="grid gap-4 sm:grid-cols-3">
				<div className="h-28 rounded-xl bg-muted" />
				<div className="h-28 rounded-xl bg-muted" />
				<div className="h-28 rounded-xl bg-muted" />
			</div>
			<div className="h-64 rounded-xl bg-muted" />
		</div>
	);
}
