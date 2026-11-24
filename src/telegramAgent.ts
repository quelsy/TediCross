import https from "https";
import { HttpsProxyAgent } from "https-proxy-agent";
import { Agent, ProxyAgent, fetch as undiciFetch } from "undici";

const proxyUrl = process.env.TEDICROSS_TELEGRAM_PROXY?.trim();

export const telegramAgent = proxyUrl
	? new HttpsProxyAgent(proxyUrl)
	: new https.Agent({ keepAlive: true, maxSockets: 2, timeout: 65000 });

const telegramDispatcher = proxyUrl
	? new ProxyAgent(proxyUrl)
	: new Agent({
			connections: 2,
			keepAliveTimeout: 60000,
			keepAliveMaxTimeout: 60000,
			connect: { timeout: 15000 }
		});

export function telegramFetch(input: string | URL, init: any = {}) {
	return undiciFetch(input, { ...init, dispatcher: telegramDispatcher });
}
