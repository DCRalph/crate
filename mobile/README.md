# Crate for iOS, iPadOS and Apple TV

The native app for a Crate server. Expo (SDK 57), expo-router, tRPC with TanStack Query, Zustand. It lives in the server's repo so it can share the API's types and a few plain modules with it.

## What it does

- **Several servers.** Pair with as many as you like and switch between them (Settings, Servers). Each has its own token, key and downloads.
- **Its own connection.** Not Subsonic. The app pairs with an account once (`POST /api/app/pair`) and gets a token of its own, which is an app password on the server: listed under Music apps, with when and where it was last used, and revocable by itself. Everything after that is the server's typed API with that token.
- **Playback.** One track runs into the next with no gap, or fades into it (crossfade, in Settings). Volume can be evened out, from how loud the server's analysis measured each track to be. The server converts what the phone can't play, or anything above the quality chosen, to AAC in an M4A file, and keeps it for next time. Wi-Fi, mobile data and downloads each have a quality of their own, from the file as it is down to Data saver (96 kbps); out of the box Wi-Fi is not transcoded, mobile data is Normal (192) and downloads High (256). On Wi-Fi a track downloaded at a lower quality than that streams instead, unless Settings says otherwise; its download plays when the server can't be reached.
- **Played tracks are kept.** The last 50 tracks played (Settings has 10 to 250, or none) stay on the phone, sealed, so they play again at once and offline. They are in the system's cache folder, which iOS clears when room runs short.
- **The queue.** Press and hold a track to play it next, add it to the queue or to a playlist. Shuffle and repeat are on Now playing, where a held row can be taken out. The queue is saved, so the app opens where it was left, and shared through the server, so another device (or a Subsonic client) offers to carry on from it.
- **Decks.** The sign on the deck opens the consoles of your other devices, as on the website: control them, bring their music here, or send this phone's there. They can do the same to the phone while the app is open or playing. A volume set from another device is on top of the phone's own, and the sheet offers to put it back. Link, on a deck, makes the phone its remote: everything played on the phone then plays there, until Unlink. "Share the queue between devices" in Settings turns all of it off.
- **Playlists.** Make one, add to it, rename it, reorder it, delete it. The server decides who may: a playlist's owner or an admin, and never one that follows a folder on disk.
- **Downloads.** Press Download on a playlist and it is fetched to the phone and plays with no connection, several tracks at once, carrying on with the app in the background. Settings choose the quality, whether mobile data may be used, and whether a download follows its playlist as it changes on the server. After the quality changes, Settings offers to download again what is already on the phone; each track plays as it was until its new copy arrives. The Downloads page shows how a run of downloads is getting on (tracks, size, speed, time left and each track on its way) and can download everything again, which brings the server's latest analysis too. What the server's analysis knows of a track always comes with it: beats, sections, tempo, key, gain, and its waveforms, the one it is sought on and the bass, mids and highs that Mix draws. A track downloaded before the app kept one of these is given it the next time the app can reach the server on a connection downloads may use.
- **Lock screen and car.** The track, its cover, and Play, Next and Previous show wherever the system puts them: the lock screen, Control Centre, headphones, a car's Now Playing screen. Linked to another device, they show and work that one. iOS only gives the lock screen to an app that is playing sound, so the phone plays silence meanwhile: other sound on the phone stops, as it does for music. Ten minutes after the other device is paused the phone lets go, to save its battery; Play still works from the lock screen after that.
- **CarPlay.** A build made with `CARPLAY=1 bunx expo prebuild -p ios` is a CarPlay audio app (`modules/car`): Home, Playlists, Albums and Downloads as the car's own lists, and the system's Now Playing with Up Next. Downloaded playlists play with no connection. A car can open the app with nothing up on the phone; the car's scene then starts the app itself. A build for a phone signs only once Apple has granted the CarPlay audio entitlement, which it does on request.
- **Sealed audio.** Downloaded tracks, and streamed ones by default, come from the server encrypted for this one phone and are stored exactly as they arrive. See below.
- **The Wallbox look.** The same machine as the website (`src/lib/theme.ts`). The library is behind the dark glass window, edge to edge, with the tabs and the deck floating over it in Liquid Glass. Light comes from behind the covers in their own colours, square as they are and fading out over a long way; an album, a playlist or Now playing also takes its cover's strongest colour. What is playing has the amber ring. Home's rows are lettered and their tiles coded ("B3"). An album with no art gets the record label the server draws. The settings are on the enamel cabinet, which Settings hold to day or night or let follow the phone; they also change the band from coral to one of four other colours.
- **Automix.** A switch in Settings, Playback mixes each track into the next as the website does, from the same plans: matched in tempo by moving both, with their pitch kept, basslines swapped on a phrase. The phone does the mixing itself, so it goes on with the screen locked. Next mixes out within a few bars instead of cutting, and skips at once if pressed again; shuffle leans towards tracks that mix well. Each track is fetched whole before it plays. A downloaded track's analysis is on the phone with it, so downloads mix with no connection; tracks that are only kept from being played follow each other without a mix then.
- **Now playing.** It covers the screen, and its Close key puts it away. Four ways, switched at the top and remembered. Detailed has the cover, the track's name and album, the heart, the waveform, the keys and the queue; Minimal the cover, the name, the waveform and three keys. Visual is the website's visualisers, following the track and its sound. Both have a key for full screen, where everything but the picture goes away until the screen is touched, the screen stays awake while music plays, and an iPhone can be turned on its side. Mix shows both decks on one ruler of beats as the website does, in bass, mids and highs drawn as they will be heard, with both tracks whole in a strip under them (but for a small phone), and the mixer as Automix works it, with what it does next and in how many beats. The next track's deck says how long until it comes in. Drag either deck to move through the music, or use the waveform above the keys.
- **Track lists.** The playing row opens to show its waveform, which a finger moves through. Most played (from Home) lists the tracks played most over 30 days, 90 days or all time, with their counts. Search finds albums and tracks as you type.
- **iPad.** From 700 points wide the app is the whole cabinet, and it changes as the iPad turns or its window is resized; anything narrower is laid out as on a phone.
  - The rail goes round the library, with every playlist in its folders. Under 1000 points it is signs and covers. The page is in its window of glass, with the queue, the track that is on or the mix in a column beside it, which can be put away. The console is along the foot.
  - Now playing's Detailed has the queue beside the track. Mix has a mixer to use: touch a knob or a fader and it is yours, ringed in ivory, while Automix works the rest, and the waveform ahead is drawn as you have it. Hand back returns them all, and a deck's own go back when its next track is put on.
  - Rest a finger on a track, an album or a playlist to pick it up, then drop it anywhere in the queue or on a playlist in the rail. Rows of the queue are moved the same way, and a playlist's tracks by their grips on its Edit page.
  - With a keyboard, hold ⌘ for the shortcuts, which the menu bar has too. Space plays and pauses, and a tile's code and Enter plays it ("B3").
- **Apple TV.** The same app with fewer pages, for playing music from the sofa: Home, Albums, Playlists, Most played, Search and a short page of settings, in the iPad's cabinet. Everything is worked with the remote.
  - Now playing has the same four layouts. Detailed has the queue beside the track; over Minimal and the visualisers the keys fade once the remote is put down, or at once with Full screen, where left and right go through the visualisers and Back brings the keys back; Mix shows the mixer at work, and turns Automix on or calls a mix off, but its knobs are only to be watched.
  - Left and Right on a waveform move through the track, ten seconds a press or on and on while held. Play/Pause on the remote works on every page.
  - Settings have the streaming quality, how many played tracks are kept, Automix, crossfade, volume and appearance. Downloads, editing playlists and the rack of decks are left to the phone, which sees the TV as one of its decks.

## How audio is sealed

The server and the phone each have an X25519 key pair. When the phone pairs it reads the server's public key (`GET /api/app/hello`), makes its own pair, and both sides derive the same AES-256 key without it ever being sent. The phone keeps that key in the keychain.

`GET /api/app/sealed/:id` then sends a track as AES-256-GCM in chunks (`src/lib/sealed-format.ts` in the server's source, shared by both). The phone saves the bytes as they are. To play a track it opens the sealed file into its cache folder, plays that, and removes it when the queue has moved on.

So a downloaded track on the phone's disk is never playable audio, and a sealed track is unreadable on the way even over plain http. What this does not do: the opened copy exists as an ordinary file for as long as it is playing, and with "Encrypt streamed tracks" off a streamed track is only as private as the connection.

## Running it

```sh
cd mobile
bun install
bunx expo prebuild -p ios        # writes ios/, which is not committed
cd ios && pod install && cd ..
bunx expo run:ios                 # or build in Xcode, then `bun start`
```

The simulator reaches a server on the same Mac at `localhost:3000`.

To put it on a phone, with the phone plugged in or on the same network and unlocked:

```sh
TEAM_ID=XXXXXXXXXX ./scripts/install-ios.sh   # your Apple developer team
```

That copy carries its own JavaScript and runs without the bundler. iCloud for settings needs a profile with the iCloud capability, which Xcode makes when it is signed in to a paid developer account; put `ICLOUD=0` in front to build without it.

To send it to TestFlight, with Xcode signed in to the team:

```sh
TEAM_ID=XXXXXXXXXX ./scripts/testflight.sh
```

### Apple TV

`EXPO_TV=1` makes the TV app. It has to be there for every step, and `ios/` holds one of the two apps at a time, so clear it when changing over:

```sh
EXPO_TV=1 ICLOUD=0 bunx expo prebuild -p ios --clean
EXPO_TV=1 ICLOUD=0 bunx expo run:ios --device   # then pick an Apple TV
```

`EXPO_TV=1` in front of `./scripts/testflight.sh` sends the TV app to TestFlight. Its icon and Top Shelf picture are in `assets/tv/`, the icon in two layers.

React Native comes from `react-native-tvos` for all of them; on a phone it is React Native as it is.

## Layout

- `app/` the pages (expo-router), on a native stack. `(tabs)` holds the library's four pages; an album, a playlist and the settings are pushed over them, and the deck floats over all of it.
- `src/components/glass.tsx` Liquid Glass (a blur before iOS 26), for the tabs, the deck and the round button that closes a sheet.
- `src/components/screen.tsx` a page and the ground it is on (`useGround` in `src/lib/theme.ts`): glass for the library, the cabinet for the settings. It fills the system's own navigation bar, which has no ground: Back, the page's name and its keys float as islands of Liquid Glass that the system moves between pages.
- `modules/scroll-edge` and `src/components/scroll-edge.tsx` how a page goes out of focus as it scrolls up under those, or under Now playing's own bar. It is iOS 26's scroll edge effect, told which scroller is under which bar.
- `src/components/lit-cover.tsx` a cover with its light behind it, and the amber ring on what is playing.
- `src/components/light.tsx` the light itself: a cover's halo, a row of tiles' halos under all of them, and the pool of colour behind a page.
- `src/lib/layout.ts` how wide the window is and what goes in it. `app/_layout.tsx` puts the iPad's parts round the pages: `rail.tsx`, `side.tsx` and `console.tsx`, each in a `window.tsx` or on the cabinet.
- `src/lib/drag.ts` what is being carried and where it would land; `src/components/drag.tsx` picks it up and draws it under the finger.
- `src/components/mix-desk.tsx` what all of Mix's layouts show: `mix-view.tsx` on a phone, `mix-table.tsx` on an iPad and a TV, and the column beside an iPad's page (`side.tsx`).
- `src/lib/servers.ts` paired servers, pairing, and the keychain.
- `src/lib/sealed.ts` key agreement and opening sealed files.
- `src/lib/downloads.ts` what is downloaded, fetching it, how a run of downloads is getting on (`runOf`), and keeping it in step with the server.
- `src/lib/analysis.ts` the server's analysis of each downloaded track, kept beside its audio. `use-analysis.ts` in `src/components` reads it for the screens.
- `src/lib/recent.ts` the tracks played last, kept for a while. `sourceFor` in `player.ts` chooses between a download, one of these and the server.
- `app/settings/` the settings, and a page for each quality.
- `src/lib/settings.ts` the settings, on the phone and, if asked, in iCloud (`modules/cloud-settings`, the iCloud key-value store). Only settings go to iCloud, never music or sign-ins.
- `src/lib/player.ts` the queue and the two audio players behind it: the next track waits on the one that isn't sounding, which is how there is no gap and how a crossfade overlaps.
- `modules/mixer` two decks on one `AVAudioEngine`, each with a time stretch, a three-band EQ, a filter and a fader. Both run at the phone's own sample rate, whatever a file is in, and are never connected afresh, which would end the app while the other plays. The time stretch is kept on even at a track's own speed, as the bass drops out for a moment each time it goes on or off. iOS and the server's ffmpeg leave out a different amount of the start of about a third of MP3s, 12 or 25 ms, so a deck counts in the server's time (`Lead.swift`) and the beats it was sent are where it hears them. It plays instead of the two audio players while Automix is on, and works a whole mix from a script given to it beforehand (`src/lib/mix-script.ts`), as JavaScript sleeps with the screen locked. `src/lib/mixer.ts` is JavaScript's side of it.
- `src/components/*.dom.tsx` pages inside Now playing, drawn with the website's own canvas code (Expo DOM components): the visualisers, and Mix's waveforms. The app tells them where the music is, and gives the visualisers its sound.
- `src/lib/decks.ts` this phone's place on the rack of decks, what is on the others, and following the one it is linked to.
- `src/lib/lock-screen.ts` the lock screen while linked to another device.
- `modules/remote-controls` Next and Previous from the lock screen and a car, where the audio library does the rest, and all of the lock screen while linked.
- `modules/halo` and `src/lib/halo.ts` what covers are lit with: the native side blurs a cover out past its edges into one small picture and finds its strongest colour, once, so that nothing is blurred while a page scrolls.
- `modules/keys` and `src/lib/keys.ts` a keyboard: the native side has the menus and says which key it was, JavaScript does what it is for. `plugins/with-keys.js` joins it to the app delegate.
- `modules/car` and `src/lib/car.ts` CarPlay: the native side builds the templates, JavaScript fills them and plays what is chosen.
- `patches/` a fix to expo-audio, which added another set of play/pause handlers each track, so a car's Play key toggled several times a press; and one to react-native-screens, which swapped what is on the bar all at once, so that a playlist's name arrives the way the system animates it. Those to expo-file-system and expo-network keep downloads on Wi-Fi when Settings says so: a download can be held to it, also once it is under way, and a VPN no longer hides which connection the phone is on. Expo sends expo-file-system already built, which a patch to its source does nothing to, so `package.json` has it built here (`autolinking`). The one to expo-gl has it build for tvOS, and only there, without its camera; and has it stop drawing once the app is away rather than as it goes, or JavaScript, and the queue with it, could hang until the app was back.
- `plugins/with-scene-lifecycle.js` goes when the app moves to Expo SDK 58.

For the TV:

- `tv/` its pages (expo-router), in place of `app/`. `tv/_layout.tsx` lays all of it out in 1200 by 675 points and draws it 1.6 times bigger, so that an iPad's parts are the right size from a sofa.
- `*.tv.ts` and `*.tv.tsx` are taken instead of the file of the same name on a TV (`metro.config.js`): track lists, waveforms, text fields and pages are other parts there. `src/components/tv/` has what only a TV has.
- `src/components/press.tsx` anything that can be pressed. On a TV it is what the remote moves between, framed in ivory while the remote is on it. A `TVFocusGuideView` round a row lets the remote find it from further along; on a phone it is a plain view.
- `src/components/tv/lit.tsx` a TV has no web view, so the visualisers draw through Expo's GL, which is the website's WebGL 2 but for a few extensions: `../src/lib/visualisers/studio.ts` is the same on both. It starts at an HD screen's worth of pixels and gives up some of them if the TV can't keep up. A simulator draws GL in software, so a scene takes seconds to appear there.
- `src/lib/canvas.ts` what is drawn with a canvas's 2D context (Phrase, and Mix's waveforms) goes on this stand-in for a `<canvas>` over Skia. Only the TV app has Skia and Expo's GL in it (`react-native.config.js`, and the patch above).
- `modules/sharpness` text, icons and borders drawn with the pixels they are seen at, not stretched to them.
