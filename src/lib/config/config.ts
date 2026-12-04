/** The settings file wins; the Mac app passes its own token as DZHURA_BOT_TOKEN. */
function botToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN || process.env.DZHURA_BOT_TOKEN;
  if (!token)
    throw new Error(
      "Missing the bot token: set TELEGRAM_BOT_TOKEN (see .env.example) or add the bot in the Mac app (DZHURA_BOT_TOKEN)",
    );
  return token;
}

function ownerIdFromEnv(): number | undefined {
  const value = process.env.TELEGRAM_OWNER_ID;
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value))
    throw new Error(
      "TELEGRAM_OWNER_ID must be your Telegram user id, a positive whole number (or leave it empty to pair with /start <code>)",
    );
  return Number(value);
}

export const config = {
  botToken: botToken(),
  /** Unset: the owner is the one who sends the pairing code (see src/lib/telegram/bind-owner.ts). */
  ownerId: ownerIdFromEnv(),
  /** my.telegram.org app credentials for the local Bot API server (`npm start -- --local`). */
  telegramApiId: process.env.TELEGRAM_API_ID,
  telegramApiHash: process.env.TELEGRAM_API_HASH,
  /** Google OAuth client for uploading karaoke to YouTube; without it nothing is uploaded. */
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  /** The playlist every uploaded karaoke goes into. */
  youtubePlaylistId: process.env.YOUTUBE_PLAYLIST_ID,
  /** Bunny Stream library for karaoke videos; independent of YouTube: with both set up, videos go to both. */
  bunnyLibraryId: process.env.BUNNY_STREAM_LIBRARY_ID,
  bunnyApiKey: process.env.BUNNY_STREAM_API_KEY,
  /** Bunny account API key: the bot makes and updates the karaoke page with it. */
  bunnyAccountKey: process.env.BUNNY_API_KEY,
  /** Genius API token: who sings a song, to colour each singer's lines in karaoke duets; without it the title's names are used. */
  geniusToken: process.env.GENIUS_CLIENT_ACCESS_TOKEN,
};
