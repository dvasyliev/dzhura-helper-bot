# Bunny Stream upload for karaoke (optional)

The bot uploads each finished karaoke to a [Bunny Stream](https://bunny.net/stream/) video library, into the collection «Karaoke», and the library card's buttons open its play page: full screen, pause and seek, no sign-in, reachable only by its link. Videos there are not checked for music rights the way YouTube checks them. When the [YouTube upload](youtube-upload.md) is set up too, each video goes to both, and the cards open Bunny.

Cost (bunny.net/pricing/stream, November 2026): $0.01 per GB stored a month, $0.005 per GB watched, encoding free, at least $1 a month, paid from a prepaid balance. A hundred karaoke videos stay within the $1. The 14-day trial needs no card; top up the balance before it ends, or the account is turned off.

## 1. Account and library

1. Sign up at [bunny.net](https://bunny.net) and top up the balance.
2. **Delivery → Stream → Create Your first Video Library**. Any name, for example `Karaoke`.
3. Pick one storage region near you: every extra region keeps another paid copy, and a region can't be removed later.
4. **Add Video Library**.

## 2. Keys

In the library, open **API** and copy two values into `.env`:

```
BUNNY_STREAM_LIBRARY_ID=<Video Library ID>
BUNNY_STREAM_API_KEY=<API Key>
```

For the page of all karaoke (optional), also copy the account key: **Account settings → API → API Key**:

```
BUNNY_API_KEY=<account API Key>
```

With it the bot makes a storage zone and a CDN zone with a random name (`karaoke-<random>.b-cdn.net`), and after each upload rebuilds the page there: every song with its cover, search by name, and a button per version that opens the player full screen. Only those who have the link find it. This key opens the whole Bunny account: keep it to yourself.

Restart the bot (`npm start`).

## 3. Videos made before

`npm run karaoke:upload` uploads every version not on Bunny or YouTube yet (only some songs: `npm run karaoke:upload -- "<folder in data/karaoke>"`; again, replacing the earlier copies: `npm run karaoke:upload -- --again "<folder>"`) and prints its link, then updates the page and prints its address. Restart the bot so the cards show the new links. The uploads are kept in `data/bunny.json`, the page's zones in `data/bunny-site.json`.

`npm run karaoke:remake` uploads each video it makes again to Bunny by itself, replacing the earlier copy, and updates the page.
