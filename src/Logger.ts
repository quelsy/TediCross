import R from "ramda";
import moment from "moment";
import util from "util";

const dummy = R.always(undefined);
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type DiscordLogTag = "INFO" | "WARN" | "ERR";

const webhookColors: Record<DiscordLogTag, number> = {
	INFO: 0x3498db,
	WARN: 0xf1c40f,
	ERR: 0xe74c3c
};

class DiscordWebhookSink {
	private _queue: Array<{ tag: DiscordLogTag; text: string }> = [];
	private _draining = false;
	private _lastErrorAt = 0;

	constructor(private readonly _url: string) {}

	push(tag: DiscordLogTag, text: string) {
		const clean = text.replace(/\x1b\[[0-9;]*m/g, "").trim();
		if (!clean) return;
		if (this._queue.length >= 200) this._queue.shift();
		this._queue.push({ tag, text: clean.slice(0, 3900) });
		void this._drain();
	}

	private async _drain() {
		if (this._draining) return;
		this._draining = true;
		while (this._queue.length > 0) {
			const item = this._queue.shift()!;
			try {
				await this._send(item);
			} catch (err) {
				this._report(err);
			}
			await sleep(2100);
		}
		this._draining = false;
	}

	private async _send(item: { tag: DiscordLogTag; text: string }) {
		for (let attempt = 0; attempt < 3; attempt++) {
			const response = await fetch(`${this._url}?wait=true`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					username: "TediCross",
					embeds: [
						{
							title: `${item.tag} · tedicross`,
							description: item.text,
							color: webhookColors[item.tag],
							timestamp: new Date().toISOString()
						}
					]
				}),
				signal: AbortSignal.timeout(15000)
			});

			if (response.status === 429) {
				const data = (await response.json().catch(() => ({}))) as { retry_after?: number };
				await sleep(Math.ceil((data.retry_after ?? 1) * 1000) + 100);
				continue;
			}

			if (!response.ok) {
				throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
			}

			return;
		}

		throw new Error("Discord log webhook rate limit was not released");
	}

	private _report(err: unknown) {
		if (Date.now() - this._lastErrorAt < 60000) return;
		this._lastErrorAt = Date.now();
		// eslint-disable-next-line no-console
		console.error(`[TediCross] Discord log webhook failed: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Logger utility which works just like the ordinary 'console' but prefixes any message with a timestamp and type of message */
// eslint-disable-next-line no-console
export class Logger extends console.Console {
	private _debugEnabled: boolean;
	private _webhookSink?: DiscordWebhookSink;

	/**
	 * Creates a new logger
	 *
	 * @param debug Whether to print debug messages
	 * @param logWebhookUrl Optional Discord webhook URL receiving INFO, WARN and ERR messages
	 */
	constructor(debug: boolean, logWebhookUrl?: string) {
		super(process.stdout, process.stderr);

		this._debugEnabled = debug;
		this._webhookSink = logWebhookUrl?.trim() ? new DiscordWebhookSink(logWebhookUrl.trim()) : undefined;

		// Wrap the output methods
		this.log = this._wrapper(this.log, "LOG");
		this.info = this._wrapper(this.info, "INFO");
		this.error = this._wrapper(this.error, "ERR");
		this.warn = this._wrapper(this.warn, "WARN");
		this.debug = this._debugEnabled ? this._wrapper(this.debug, "DEBUG") : dummy;
	}

	/**
	 * Wraps the console print methods so they print a bit more info
	 *
	 * @param method	The console method to wrap
	 * @param tag	Tag to prefix all calls to this method with
	 *
	 * @returns A function which works just like the given method, but also prints extra data
	 */
	// eslint-disable-next-line no-unused-vars, class-methods-use-this
	_wrapper(method: (...args: any[]) => void, tag: string) {
		return (...args: any[]) => {
			// Create the stamp
			const stamp = `${Logger.timestamp} [${tag}]`;
			// Put the stamp as the first argument, preserving the inspection of whatever the first argument is
			const result = method(stamp, ...args);
			if (this._webhookSink && (tag === "INFO" || tag === "WARN" || tag === "ERR")) {
				try {
					this._webhookSink.push(tag, util.format(...args));
				} catch {
					// Logging must never break message delivery
				}
			}
			return result;
		};
	}

	/** The current timestamp on string format */
	static get timestamp() {
		return moment().format("YYYY-MM-DD HH:mm:ss");
	}
}
