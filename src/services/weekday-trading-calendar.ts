import type { TradingCalendar } from "./price-resolver.js";

/**
 * Weekend-only calendar for initial application wiring; it does not account
 * for exchange holidays and should be replaced when authoritative holiday data
 * is integrated.
 */
export class WeekdayTradingCalendar implements TradingCalendar {
    isTradingDay(date: string): boolean {
        const dayOfWeek = this.parseDate(date).getUTCDay();
        return dayOfWeek !== 0 && dayOfWeek !== 6;
    }

    previousTradingDay(date: string): string {
        const previous = this.parseDate(date);
        previous.setUTCDate(previous.getUTCDate() - 1);

        while (!this.isTradingDay(this.formatDate(previous))) {
            previous.setUTCDate(previous.getUTCDate() - 1);
        }

        return this.formatDate(previous);
    }

    latestTradingDayOnOrBefore(date: string): string {
        const latest = this.parseDate(date);

        while (!this.isTradingDay(this.formatDate(latest))) {
            latest.setUTCDate(latest.getUTCDate() - 1);
        }

        return this.formatDate(latest);
    }

    private parseDate(date: string): Date {
        const timestamp = Date.parse(`${date}T00:00:00.000Z`);

        if (
            !Number.isFinite(timestamp) ||
            new Date(timestamp).toISOString().slice(0, 10) !== date
        ) {
            throw new Error(`Invalid trading date: ${date}`);
        }

        return new Date(timestamp);
    }

    private formatDate(date: Date): string {
        return date.toISOString().slice(0, 10);
    }
}
