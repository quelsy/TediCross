import {
	AttachmentBuilder,
	FileBuilder,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	MessageFlags,
	SectionBuilder,
	TextDisplayBuilder,
	ThumbnailBuilder
} from "discord.js";
import { telegramFetch } from "../telegramAgent";

const avatarCache = new Map<string, { avatar: Buffer | null; expiresAt: number }>();
const avatarFilename = "telegram-sender-avatar.jpg";
const avatarCacheTtlMs = 30 * 60 * 1000;
const avatarWarnings = new Set<string>();

function warnAvatar(ctx: any, key: string, message: string) {
	if (avatarWarnings.has(key)) return;
	avatarWarnings.add(key);
	ctx.TediCross.logger?.warn?.(`[avatar] ${message}`);
}

function cacheAvatar(cacheKey: string, avatar: Buffer | null) {
	avatarCache.set(cacheKey, { avatar, expiresAt: Date.now() + avatarCacheTtlMs });
	if (avatarCache.size > 256) avatarCache.delete(avatarCache.keys().next().value!);
}

async function fetchPublicAvatar(
	ctx: any,
	cacheKey: string,
	username: string | undefined
): Promise<{ avatar?: Buffer; definitive: boolean }> {
	if (!username) return { definitive: true };

	let pageResponse: any;
	try {
		pageResponse = await telegramFetch(`https://t.me/${encodeURIComponent(username)}`, {
			signal: AbortSignal.timeout(20000)
		});
	} catch (err: any) {
		warnAvatar(ctx, cacheKey, `could not load t.me profile for @${username}: ${err?.message ?? err}`);
		return { definitive: false };
	}

	if (!pageResponse.ok) {
		return { definitive: pageResponse.status === 404 };
	}

	const html = await pageResponse.text();
	const match =
		html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) ??
		html.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i);
	const imageUrl = match?.[1]?.replace(/&amp;/g, "&");
	if (!imageUrl || /telegram\.org\/img\//i.test(imageUrl)) {
		return { definitive: true };
	}

	try {
		const imageResponse = await telegramFetch(imageUrl, { signal: AbortSignal.timeout(20000) });
		if (!imageResponse.ok) return { definitive: false };
		const bytes = Buffer.from(await imageResponse.arrayBuffer());
		if (bytes.length === 0 || bytes.length > 1_000_000) return { definitive: true };
		return { avatar: bytes, definitive: true };
	} catch (err: any) {
		warnAvatar(ctx, cacheKey, `could not download t.me avatar for @${username}: ${err?.message ?? err}`);
		return { definitive: false };
	}
}

export async function getSenderAvatar(ctx: any, message: any): Promise<Buffer | undefined> {
	const userId = message.from?.id;
	const senderChatId = message.sender_chat?.id;
	const username = message.from?.username ?? message.sender_chat?.username;
	const cacheKey = senderChatId ? `chat:${senderChatId}` : userId ? `user:${userId}` : undefined;
	if (!cacheKey) return undefined;

	const cached = avatarCache.get(cacheKey);
	if (cached && cached.expiresAt > Date.now()) return cached.avatar ?? undefined;
	avatarCache.delete(cacheKey);

	let avatar: Buffer | undefined;
	let fileId: string | undefined;
	let definitiveNoPhoto = false;
	let transientError = false;

	try {
		if (senderChatId) {
			const chat = await ctx.telegram.getChat(senderChatId);
			fileId = chat.photo?.big_file_id;
		} else if (userId) {
			const profile = await ctx.telegram.getUserProfilePhotos(userId, 0, 1);
			fileId = profile.photos[0]?.at(-1)?.file_id;
			if (!fileId) definitiveNoPhoto = true;
		}
	} catch (err: any) {
		const errorText = String(err?.message ?? err);
		if (/user not found|chat not found/i.test(errorText)) {
			definitiveNoPhoto = true;
		} else {
			transientError = true;
			warnAvatar(ctx, cacheKey, `could not load profile photo for ${cacheKey}: ${errorText}`);
		}
	}

	if (fileId) {
		try {
			const fileUrl = await ctx.telegram.getFileLink(fileId);
			const response = await telegramFetch(fileUrl, { signal: AbortSignal.timeout(20000) });
			if (response.ok) {
				const bytes = Buffer.from(await response.arrayBuffer());
				if (bytes.length > 0 && bytes.length <= 1_000_000) avatar = bytes;
			}
			if (!avatar) transientError = true;
		} catch (err: any) {
			transientError = true;
			warnAvatar(ctx, cacheKey, `could not download avatar for ${cacheKey}: ${err?.message ?? err}`);
		}
	}

	if (!avatar) {
		const publicAvatar = await fetchPublicAvatar(ctx, cacheKey, username);
		if (publicAvatar.avatar) {
			avatar = publicAvatar.avatar;
		} else if (publicAvatar.definitive) {
			definitiveNoPhoto = true;
		} else {
			transientError = true;
		}
	}

	if (avatar) {
		cacheAvatar(cacheKey, avatar);
		return avatar;
	}

	if (definitiveNoPhoto && !transientError) {
		cacheAvatar(cacheKey, null);
	}

	return undefined;
}

function chunkText(text: string, maxLength: number): string[] {
	const chunks: string[] = [];
	for (let offset = 0; offset < text.length; offset += maxLength) {
		chunks.push(text.slice(offset, offset + maxLength));
	}
	return chunks;
}

/** Build a Components V2 message for Telegram-originated bridge messages. */
export async function createComponentsV2Message(ctx: any, prepared: any, includeMedia = true) {
	const content = prepared.text || "\u200b";
	const header = prepared.header || (prepared.grouped ? "" : `**${prepared.senderName}**`);
	const avatar = header ? await getSenderAvatar(ctx, ctx.tediCross.message) : undefined;
	const components: Array<SectionBuilder | TextDisplayBuilder | MediaGalleryBuilder | FileBuilder> = [];

	if (header) {
		const firstChunkLength = Math.max(1, 4000 - header.length - 1);
		const [first = "", ...remaining] = chunkText(content, firstChunkLength);
		if (avatar) {
			const section = new SectionBuilder().addTextDisplayComponents(
				new TextDisplayBuilder().setContent(`${header}${first ? `\n${first}` : ""}`)
			);
			section.setThumbnailAccessory(
				new ThumbnailBuilder()
					.setURL(`attachment://${avatarFilename}`)
					.setDescription(`${prepared.senderName}'s avatar`)
			);
			components.push(section);
		} else {
			components.push(new TextDisplayBuilder().setContent(`${header}${first ? `\n${first}` : ""}`));
		}
		components.push(...remaining.map(chunk => new TextDisplayBuilder().setContent(chunk)));
	} else {
		components.push(...chunkText(content, 4000).map(chunk => new TextDisplayBuilder().setContent(chunk)));
	}

	const files: AttachmentBuilder[] = [];
	if (includeMedia) {
		const mediaFiles: AttachmentBuilder[] = prepared.files?.length
			? prepared.files
			: prepared.file
				? [prepared.file]
				: [];
		files.push(...mediaFiles);
		const galleryFiles = mediaFiles.filter(file =>
			["photo", "video", "animation"].includes(file.description ?? "")
		);
		if (galleryFiles.length) {
			components.push(
				new MediaGalleryBuilder().addItems(
					...galleryFiles.map(file =>
						new MediaGalleryItemBuilder()
							.setURL(`attachment://${file.name}`)
							.setSpoiler(file.name?.startsWith("SPOILER_") ?? false)
					)
				)
			);
		}
		for (const file of mediaFiles.filter(item => !galleryFiles.includes(item))) {
			components.push(
				new FileBuilder()
					.setURL(`attachment://${file.name}`)
					.setSpoiler(file.name?.startsWith("SPOILER_") ?? false)
			);
		}
	}
	if (avatar) files.push(new AttachmentBuilder(avatar, { name: avatarFilename }));

	return {
		components,
		flags: [MessageFlags.IsComponentsV2],
		...(files.length ? { files } : {})
	};
}
