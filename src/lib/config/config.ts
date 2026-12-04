function required(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

export const config = {
  botToken: required("TELEGRAM_BOT_TOKEN"),
  ownerId: Number(required("TELEGRAM_OWNER_ID")),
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
