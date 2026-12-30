/** Format a numeric value as Indian rupee currency. */
export function formatCurrency(value: number, maximumFractionDigits = 2): string {
	return `₹${new Intl.NumberFormat("en-IN", {
		maximumFractionDigits,
	}).format(value)}`;
}

/** Format a date-only value without shifting it across time zones. */
export function formatDate(value: string): string {
	const [year, month, day] = value.split("-").map(Number);

	return new Intl.DateTimeFormat("en-GB", {
		day: "2-digit",
		month: "short",
		year: "numeric",
	}).format(new Date(year, month - 1, day));
}

/** Convert an enum-style status into a human-readable label. */
export function formatStatus(status: string): string {
	return status
		.split("_")
		.map((part) => part.charAt(0) + part.slice(1).toLowerCase())
		.join(" ");
}
