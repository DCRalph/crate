# Crate

A self-hosted music server: a web app and admin console, plus a Subsonic API so existing music apps work with it. Next.js, tRPC, Drizzle, better-auth, Tailwind 4, shadcn. "Crate" is a working name, set in `src/lib/site.ts`.

```sh
bun install
cp .env.example .env.local       # set BETTER_AUTH_SECRET
bun db:up                        # Postgres in Docker, port 5439
bun db:migrate
bun create-admin you "Your Name" # prints a password once
bun dev
```

Sign in, add a library under Admin > Libraries (a folder path on the server), and it scans straight away. `ffmpeg` is needed for converting tracks and measuring their waveforms. It is found on the PATH or in `/opt/homebrew/bin`, `/usr/local/bin` or `/usr/bin`, so a server started from a desktop app with a short PATH still finds it; set `FFMPEG_PATH` for anywhere else. Admin's Overview and Libraries say when there is none.

## What it does

- **Access control.** A library is a root folder. Users reach a library only when an admin grants it, with downloads as a separate permission, and can be given a streaming bitrate cap. Admins reach everything. Accounts are made by admins; there is no sign-up.
- **App passwords.** Subsonic apps never see the account password. Each app gets its own generated password from Account, shown once, revocable on its own, with when and where it was last used.
- **Admin overview.** The Admin key opens a status sheet: whether ffmpeg is there (and the fix when it isn't), the scan or analysis running now with a Stop key, each library's last scan and what is still to analyse with a key that does it, and, for today, plays, who listened and who is listening now (anyone whose latest stream would still be playing), with the last few changes linking to Activity.
- **Logs.** Admin > Activity has three: sign-ins and every change (who, what, from where), every Subsonic and media request, and every play.
- **Playlist folders.** Playlists sit in a tree. Folders hold folders and playlists; a playlist is always a leaf. Subsonic apps, which have no folders, see a playlist's folders in its name ("Mixes / 2025 / Summer").
- **Who can listen.** A playlist or folder is for its owner only, everyone on the server, or chosen people. Anything without a setting of its own follows the folder it is in, and at the top level only its owner listens. Sharing is for listening: only the owner and admins edit, and people still only see and hear tracks from libraries they reach. Every change is in the activity log, including a move into or out of a folder (or of where a folder rule puts what it makes) that changes who listens. Subsonic apps see a playlist everyone can listen to as public.
- **Folder playlists.** A rule follows a folder in a library and makes the playlists and folders that match it: a folder that holds folders becomes a folder, a folder that holds tracks becomes a playlist. Or the whole folder can be one playlist. What a rule makes is rebuilt after every scan and is read-only; anyone can make their own copy of a playlist to edit. The rule says who can listen to what it makes, and its owner can give any folder or playlist in it a setting of its own, which outlasts rescans and rebuilds. A rebuild never changes who can listen to a playlist that was already there, even when its folder on disk gains or loses its subfolders. Rules are set up on each library's page in Admin.
- **Playlist files.** A `.m3u` or `.m3u8` file inside a followed folder sets that folder's playlist: its tracks and their order. Several files in one folder each become a playlist.
- **Artists.** A joint credit ("A, B feat. C", "A/B", "A x B") is split into its artists, using a file's own multi-value tags when it has them. "A & B" is split only when one of the two also appears alone, so duos stay whole. Tracks keep showing the full credit. Files with no tags take artist and title from an "Artist - Title" file name. Spellings of one name that differ only in case, accents, punctuation, spacing, "&"/"and" or a leading "The" ("Fred again..", "Fred Again", "fred again...") are one artist, and their albums one album, shown everywhere under the spelling the most tracks use.
- **Tracks.** One table of every track, with search, sorting and filters. Any track or playlist has Get info.
- **Versions and copies.** Tracks by the same first artist whose titles come to the same song, once a leading track number and labels that keep the song (Extended Mix, Radio Edit, Clean, Dirty, Instrumental, Intro) are taken off, are versions of one song. A remix, VIP, bootleg, flip or dub is a song of its own. A track with others says how many beside its title ("3 versions"), which opens them with their label, format, bit rate, length and the folder each sits in; Get info lists them too, with the folders that hold the song. The same version within two seconds of length is a copy, and Duplicates on the Tracks page lists every set of copies for tidying up. Nothing is deleted: the files on disk decide.
- **Search as you type.** The closest artist, albums, tracks and playlists come up under the search box, with how many of each there are. The arrows choose, `Enter` plays, `Shift Enter` (or See everything) opens the results page, which counts every kind and lists all of one (up to 2,000) on request.
- **Find in a list.** A track list longer than 20 rows (a playlist, Liked, an album, an artist) has a find field at its head that keeps the rows whose title, artist or album hold every word typed. Rows keep their numbers, so typing one still plays what is printed.
- **Any format in the browser.** The browser says what it can play; anything else (AIFF, for one) is converted on the way out, to FLAC at Original quality so nothing is lost, or to AAC (or Opus) at a chosen quality. A file that fails as it is gets retried as a conversion.
- **Playlist covers** are generated: a grainy gradient coloured from the playlist's own album art. Its owner can pick another generated one, the art of an album in the playlist, or upload a picture.
- **Looking tracks up online**, when `LOOKUP_ONLINE=true`. After each scan, tracks are searched for by artist and title on Apple Music (when it has a key: `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID` and the whole `.p8` file in base64 in `APPLE_MUSIC_PRIVATE_KEY` (`base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n'`), from a MusicKit key on developer.apple.com, and `APPLE_MUSIC_STOREFRONT`, `us` unless set) and then Deezer, which needs no key. A track counts as found only when the artist is one of its own, the title is the same song with the same version (a VIP, dub, bootleg, flip or edit never takes the original's details) and the length is within three seconds, so unreleased tracks find nothing. Get info shows the release, label, release date and genre it was found with, and admins can say Not this track. An album with no art of its own shows the cover of the release its tracks were found on, when that release has the album's name. Nothing is written to the files, and each track is searched once, again only when its tags change.
- **Albums without art** get a cover drawn for them: a record whose label is in a colour of its own and carries the album's first letter. It is the same every time, on the website, in the iOS app and in Subsonic apps, and its tracks and artists show it too.
- **Playlists page.** A folder tree or a grid of covers, with any playlist pinned to the top of your own list.
- **Most played.** Everyone's top 50 tracks over the last 30 days, 90 days or all time, worked out from their own plays each time it is opened, so it is never stale. It is a page on the rail and opens from the top of Playlists, and Subsonic apps see the last 90 days as a read-only playlist.
- **Playback settings.** The web player can be told to convert down to a chosen quality and format, and to even out volume from ReplayGain tags. An admin's limit on a user always wins.
- **Browse.** Genres drawn as record labels, biggest first, and decades as plates, each with how many albums it holds and a code like Home's. A tile opens Albums with that genre or decade set, and plays every track in it from its key or its code. Spellings of a genre that differ only in case, hyphens or spaces ("Hip-Hop", "hip hop") are one genre, and a decade goes by each album's year.
- **Filters on Albums.** A genre picker and a row of decade keys beside the sort, kept in the address like the sort, with Play and Shuffle for everything they leave.
- **Home.** The playlists you pinned, the albums you last played, what is newest, and what you play most, each row lettered so any tile can be played by its code ("B3").
- **Now playing.** The console's cover, its key or `V` opens the track that is playing over the glass, in one of two ways that it remembers. Detailed has the cover, the waveform large, everything known about the file and your plays, and what is up next. Minimal is the cover on its own blurred art, with keys that step back when the pointer is still; `F` takes it to full screen.
- **Your playlists always in reach.** The rail down the side holds the pages, your pinned playlists and your whole playlist tree, with folders that open in place.
- **The console.** Each track is drawn as its waveform, measured from the audio when it is scanned, and that is what you seek on. Analyse tracks, on a library's page in Admin (or Analyse all on Libraries), measures any track still without one, failed ones too, without a rescan. Scans and analyses run on the server, so the page can be closed and opened again to see how far they are; Stop ends one after the files it is on, and a stopped scan removes nothing. How the analysis went (none possible without ffmpeg, or how many files couldn't be read) shows under the library's last scan. A file whose tags or audio stall for minutes on a network share is skipped, so one bad read can't hold up the scan. Every track row also shows its waveform small, which a click or tap plays from that point, and how often you have played it; the columns give way to the title as the list narrows. Tracks follow each other with no gap, or over a crossfade if you set one. Shuffle, repeat, a queue you can reorder, a sleep timer, and keyboard shortcuts (press `?` for the list).
- **BPM and key.** Every track shows its tempo and key (as a Camelot code, "8A") on the Tracks page, where both sort and filter, and in Get info. The key comes from the file's tags or its name ("Pulse X 6A 135"). The tempo is measured from the audio by a beat grid model when one is set up (`GRID_MODEL_DIR`, a folder holding `grid.onnx` and `grid.json`), during the scan's analysis, and comes from the BPM tag otherwise. Turning the model on makes Analyse tracks measure the tracks analysed before it. A full rescan reads the new tags of files scanned before this.
- **Mixes with this.** In any track's menu: the tracks in a key beside its key on the Camelot wheel (the same, one either way, or its relative major or minor) and within 6% of its tempo, half and double time included, closest tempo first, with the track itself on top so the list plays from it.
- **True quality.** The analysis also listens for what each file really holds, and Get info says so under Quality: a FLAC or WAV made from an MP3 (nothing above the frequency an MP3 of that bitrate is cut off at, about 16 kHz at 128 kbps), a hi-res file resampled from 44.1 or 48 kHz or padded from 16 bits, or an MP3 or AAC re-encoded at a higher bitrate than it was first made at. Tracks analysed before this are read again by the next scan or Analyse tracks. An admin can analyse one track again from its Get info (Analyse again on Sound), which reads its waveform, quality and tempo afresh; a file that can't be read keeps what it had.
- **Smart playlists.** A new playlist can be smart: filled from rules a track must all meet, set on the playlist's page of its own. A tempo range, keys (any of some, or every key that mixes with one), genres, years, added in the last so many days, never played or not played lately, liked, under a folder, and file types, then an order (shuffled, tempo, newest, title or most played) and at most how many. Plays and likes are the owner's, and the rules are worked out in the owner's libraries. It is filled again when its rules are saved, after every scan and analysis, and each time it is opened, so a track played drops out of "never played" at once; a shuffled one keeps its order until a save or a scan deals it again. Its page says the rules in a line ("124 to 130 BPM, 8A and neighbours, never played") and shows each track's tempo and key. Its tracks aren't added, removed or moved by hand, here or from Subsonic apps, which see it as read-only; Make a copy keeps them as they are.
- **The queue beside the page.** On a wide screen the queue key or `Q` docks the queue as a column of print down the right of the glass, and the browser remembers it; narrower screens open it in a sheet. When a queue saved on another device (the iOS app) is newer than the one here and differs from it, Carry on at the top of the column takes it on: its tracks, the track it was on and how far in.
- **Selecting.** Click, Shift-click or Ctrl/Cmd-click tracks, then queue them or add them to a playlist together. A right-click on a track, an album or a playlist brings up its menu.
- **On a phone's home screen.** The website can be added to the home screen and opens full screen, in the cabinet's colours, with what is playing and its keys on the lock screen, in Control Center and on headphones.
- **Shuffle** sits beside Play on every album, playlist, artist, Liked and Most played.
- **An iOS app** of its own, in [`mobile/`](mobile/README.md). It pairs with a server (several, if you have them) over the server's own API, not Subsonic, and shows under Music apps like any other device. Every track row has a … key (or a long press) for the queue, a playlist and its album. Playlists can be downloaded to the phone, and audio it downloads arrives encrypted for that one phone. What it streams and downloads is converted by the server to AAC at the quality chosen for Wi-Fi, mobile data and downloads, which the server keeps, so a track converted once is sent at once the next time. It plays without gaps or with a crossfade, and its queue is shared with your other devices through the server.
- **Subsonic API** at `/rest`, version 1.16.1 with the OpenSubsonic `formPost`, `apiKeyAuthentication` and `transcodeOffset` extensions.

## How it is put together

Two APIs sit on one core, so access rules and logging apply to both without being written twice.

- `src/server/access.ts`: `scopeFor(user)` works out which libraries a user reaches. Every library query takes that scope.
- `src/server/library/queries.ts`: every read of the library. `versions.ts` tells versions of a song and copies of a recording apart by their titles, worked out on each read. `scanner.ts` keeps the database in line with the folders (new and changed files only, unless asked for a full rescan). `cover.ts` resizes and caches cover art under `DATA_DIR`, and draws a record label (`label-cover.ts`) for albums that have none. The label's letter is drawn from outlines taken out of the font by `scripts/label-glyphs.ts`, so no font is needed on the server.
- `src/server/subsonic/`: the Subsonic API. `handle.ts` signs the caller in and writes the access log, `handlers.ts` has one function per method, `shapes.ts` is how rows look to clients, `respond.ts` renders JSON or XML.
- `src/server/api/`: the tRPC API the website uses. `routers/admin/` is admin-only, enforced in `trpc.ts`, not by hiding the menu.
- `src/server/list/` and `src/components/data-table/`: the two halves of every admin table. The table sends its search, sort, filters and page; `buildListQuery` turns them into a query using a column map that is also the allowlist.
- `src/server/playlists/`: playlist writes shared by both APIs, the folders playlists sit in (`folders.ts`), and the folder rules (`plan-tree.ts` is the pure part, `folder-rules.ts` applies it). Who can listen is worked out in one place, `resolve-audience.ts`, from the tree that `loadAudiences` in `queries.ts` reads in two queries; `listPlaylists` uses it, so every way in agrees. Reads that work it out share one `snapshot`, and changes to it wait for rebuilds under way (`lockAudiences` in `folder-rules.ts`), which compare it before and after. `audience.ts` reads and saves the settings.
- `src/server/media/`: file streaming with range requests, and transcoding through ffmpeg. `transcode-cache.ts` keeps the conversions the iOS app asks for (AAC in M4A, which ffmpeg can only finish as a whole file) under `DATA_DIR/transcodes`, up to `TRANSCODE_CACHE_MB` (4 GB unless set), least recently used out first.
- `src/server/db/app-schema.ts`: the app's tables. `schema.ts` is better-auth's, written by hand to match the plugins in `src/lib/auth.ts`; change them together, then `bun db:generate`.
- `src/app/(app)`: the signed-in pages. Each `page.tsx` is a server wrapper around a client view that fetches through tRPC. Anything that can be edited has a page of its own, built from the parts in `src/components/shell/form.tsx`. `src/components/player` is the play queue (a Zustand store) and the bar that holds the one audio element.

## Design

The look is called Wallbox: the app as a jukebox, built as one machine. An enamel cabinet holds a rail of pages down its side, a glass window that every page is shown behind, and a console along the bottom. One rule decides every surface: glass shows, print lists, keys act. `design-previews/style-guide.html` is the original style guide for the parts (strips, plates, lamps, keys).

- **Three grounds.** The cabinet is seafoam enamel by day and petrol green by night. Glass and the console are dark at any hour, so covers and lamps read the same by day and by night. Print (cards, tables, menus, dialogs) is ivory with ink in both.
- **Materials** are utilities in `src/app/globals.css`, all of them still paint: `enamel` (grain, lit from above), `glass-window` and `glass-bevel`, `glass-inset` (the console's little windows), `console`, `key` (a key with travel and a chrome lip), `lamp`, `plate`, and `glow`, a cover lit from underneath in its own colour, read from the picture as it loads (`src/components/library/cover.tsx`). `glow-lit` is what is playing: an amber ring. Amber means live and nothing else.
- **Tokens** are in `src/app/globals.css` under the shadcn names, so components carry no colours of their own. `.print` re-declares them in ivory and ink for everything inside it, `.night` does the same for the console, and `.glass` for the window.
- **Selection codes.** A list's rows are numbered; on a page with several rows of tiles each row has a letter and each tile a code ("B3"). Typing one and `Enter` plays it, and what is typed shows just above the console while it is being typed (`src/components/player/selection.ts`).
- **Day and night** follow the device unless someone picks one from the menu under their name. The choice is kept in the browser, and a script in `<head>` applies it before the first paint (`src/components/shell/theme.tsx`).
- **Type** is Jost, with Big Shoulders for numbers and titles (`t-num`, `t-display`, `font-title`; `t-label` is capitals for strips and keys).
- **Motion** plays once and stops (`animate-rise`, `animate-pop`, `animate-roll`, `animate-arrive`), nothing loops, and all of it yields to reduced motion. Going from page to page, the new page rises into place inside its own scroller, so it stays inside the glass, while the rail and console hold still. It is plain CSS (`page-enter`), not a view transition, so it is the same in Safari as in Chrome.

Keyboard: `/` jumps to search (arrows and `Enter` pick from the results under it), `Space` plays and pauses, and typing a row's number (or a tile's code) then `Enter` plays it.

## Reaching it on your network

Sign-in works at the public address (`BETTER_AUTH_URL`) and, with nothing to configure, over the local network: by IP address (`http://192.168.1.20:3000`), by `.local` name, and over Tailscale. For any other name, list it in `ALLOWED_HOSTS`.

- The address is worked out per request (`src/lib/auth.ts`). Requests from any other origin are refused.
- A browser stays signed in for a year from the last time it was used.
- Session cookies are marked Secure when a request came over https and not otherwise (`src/app/api/auth/[...all]/route.ts`). A Secure cookie would never be stored by a browser on plain http, and sign-in would silently do nothing.
- Account shows the server address you are using at that moment, so the address you copy into a music app works from where you are.
- A reverse proxy should pass on `Host` and `X-Forwarded-Proto`. Caddy and Traefik do. nginx needs `proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;`.
- `bun dev` can be opened from another device on the network, or over a VPN: every private address is allowed (`allowedDevOrigins` in `next.config.ts`).

## Security notes

- Run it behind a reverse proxy that terminates TLS and sets `X-Forwarded-For`. Logged addresses come from the last entry of that header.
- Subsonic's token login needs the server to know the password, so app passwords are stored encrypted with a key derived from `BETTER_AUTH_SECRET` (and hashed, for API key lookups). Changing the secret invalidates them all.
- Subsonic clients put credentials in the URL. The access log never stores query strings; make sure the proxy's log doesn't either.
- Admin actions aren't available over the Subsonic API at all.
- Repeated failed app sign-ins from one address and username are throttled (10 in 5 minutes) and recorded in the activity log.

## Not built yet

Groups, share links, two-factor and passkeys, importing users and playlists from Navidrome, lyrics, identifying untagged files by their audio, a file watcher (scans are by hand or on `SCAN_INTERVAL_MINUTES`) and a Dockerfile. The iOS app has no search, no artists page, no browsable CarPlay app and no Android build yet, and the website picks up the queue the app shares between devices but does not save its own.

## Checks

```sh
bun test         # pure logic: XML, ranges, transcode decisions, folder trees
bun typecheck
bun lint
```
