import { createHash } from "crypto";
import { Guild } from "discord.js";

const maxEmojiBytes = 256 * 1024;
const loggedProblems = new Set<string>();

export interface TempEmojiUse {
	mention: string;
	dispose: () => Promise<void>;
}

export function avatarHash(avatar: Buffer): string {
	return createHash("sha256").update(avatar).digest("hex").slice(0, 12);
}

function warnOnce(logger: any, key: string, message: string) {
	if (loggedProblems.has(key)) return;
	loggedProblems.add(key);
	logger?.warn?.(message);
}

/**
 * Creates a throwaway guild emoji named `tmp_<avatar-hash>` for one message.
 * Discord allows duplicate emoji names, so every message gets its own emoji
 * and the caller deletes it right after the message is sent.
 */
export async function getTempAvatarEmoji(
	guild: Guild | null | undefined,
	avatar: Buffer | undefined,
	logger?: any
): Promise<TempEmojiUse | undefined> {
	if (!guild || !avatar || avatar.length === 0) return undefined;

	const self = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
	const canCreateExpressions = ((self?.permissions.bitfield ?? 0n) & (1n << 43n)) !== 0n;
	if (!canCreateExpressions) {
		warnOnce(
			logger,
			`${guild.id}:permission`,
			"Temporary avatar emojis are enabled, but the bot lacks Create Expressions permission"
		);
		return undefined;
	}

	if (avatar.length > maxEmojiBytes) {
		warnOnce(
			logger,
			`${guild.id}:size`,
			`Temporary avatar emoji skipped: avatar is ${avatar.length} bytes (Discord limit is ${maxEmojiBytes})`
		);
		return undefined;
	}

	const name = `tmp_${avatarHash(avatar)}`;
	try {
		const emoji = await guild.emojis.create({
			attachment: avatar,
			name,
			reason: "TediCross: temporary sender avatar"
		});
		return {
			mention: `<:${emoji.name ?? name}:${emoji.id}>`,
			dispose: async () => {
				try {
					await emoji.delete("TediCross: temporary sender avatar used");
				} catch (err: any) {
					warnOnce(
						logger,
						`${guild.id}:delete`,
						`Could not delete temporary avatar emoji ${name}: ${err?.message ?? err}`
					);
				}
			}
		};
	} catch (err: any) {
		warnOnce(
			logger,
			`${guild.id}:create`,
			`Could not create temporary avatar emoji ${name}: ${err?.message ?? err}`
		);
		return undefined;
	}
}
