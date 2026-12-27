# Sonos

Play, pause, skip and change the volume on your Sonos speakers from the family's screens, and start
the favorites you saved in the Sonos app (a radio station, a playlist). Once Sonos is connected, a
small music card shows the song that's playing with a big play/pause button: on the
[Family screen](../using/calendar.md#family-screen) under tonight's dinner, and on the Board in the
clock card. Tap the card for every room: play and pause, previous and next song, quieter and louder,
mute, group speakers, and your favorites. The sheet closes by itself 5 seconds after the last tap, so
it never closes while you're still using it.

**Group speakers**, on each room, picks the speakers that play the same music together: tick the ones
you want (or **All speakers**) and tap **Save**. They join the music the room is playing. To split them
up, open it again and untick the ones that should be on their own. A grouped room is named after one of its speakers, such as
"Kitchen + 1", with every speaker listed under the name, and its volume buttons change them all.

The quiet clock that a wall screen can show when nobody touches it also shows the song playing in each room with music on (see [Picture frame](../settings/this-display.md#picture-frame)).

Kinwall uses Sonos's cloud [Control API](https://docs.sonos.com/docs/control), so it works wherever
Kinwall runs, including Cloudflare Workers, without reaching your home network.

## What Kinwall can do with your Sonos

Sonos asks you to let Kinwall control playback. Kinwall then sees your rooms and what's playing, and
can play, pause, skip, change the volume, group speakers and start favorites. It can't change your Sonos settings,
music service accounts or speakers. Kinwall keeps the sign-in encrypted with the family's key and
keeps no listening history.

Every screen can play music: wall screens and kids' devices too. Connecting and disconnecting are for
a grown-up's device.

## Set up your own Sonos app (once)

Self-hosting, you make your own small Sonos app, free:

1. Sign in at [developer.sonos.com](https://developer.sonos.com) with a Sonos account (any account
   works; it doesn't have to own the speakers) and open **My Account → Integrations**.
2. **New Control Integration**. Give it a name your family recognizes ("Our Family Kinwall"), a
   short description, and your email.
3. Under **API Keys**, add a key. Copy its **Key** and **Secret**.
4. Under **Redirect URIs**, add `https://<your Kinwall address>/api/sonos/callback`, for example
   `https://kinwall.example/api/sonos/callback`. It must be https and match exactly. Settings → Calendars
   → Sonos shows the one to use. Leave the event callback empty. Save.
5. Give the server the key and the secret as `SONOS_CLIENT_ID` and `SONOS_CLIENT_SECRET`
   ([Configuration](../self-hosting/configuration.md)). On Cloudflare: **Workers & Pages → your
   Worker → Settings → Variables and Secrets → Add**, type **Secret**, then deploy again. With Docker,
   add them to the environment and restart.

## Connect

On a grown-up's phone or computer, open **Settings → Calendars → Sonos → Connect Sonos**, sign in with
the Sonos account your speakers belong to and allow Kinwall. You're back in Settings with the rooms
listed. The music card shows on the screens within a few seconds.

If Sonos stops accepting the sign-in (you removed Kinwall in the Sonos app, or changed your password),
the music card hides and Settings asks you to connect again.

**Disconnect Sonos** forgets the sign-in. To remove Kinwall's access at Sonos too, remove it in the
Sonos app, where your account lists the services and apps it is connected to.

## Any Spotify music on Sonos, from the wall screen

Sonos' cloud only lets apps play your Sonos favorites, and Spotify doesn't let apps start music on Sonos speakers. On the home network, though, a Sonos speaker plays any Spotify album, playlist or song. So a wall screen can run a small helper, [node-sonos-http-api](https://github.com/jishi/node-sonos-http-api) (free, open source), on its own computer, and the assistant uses it: "Hej Konrad, spela The Beatles i köket" finds the music on Spotify and the screen starts it on the kitchen speaker. An artist plays as Spotify's "This Is" playlist for them. Other screens, and phones away from home, still play the closest Sonos favorite.

What it needs:

- [Spotify connected](spotify.md) in Kinwall, and Spotify added as a service in the Sonos app.
- On the wall screen's computer: [Node.js](https://nodejs.org) 22, and the helper running at startup on `http://localhost:5005`. Put a `settings.json` beside it with `{ "ip": "127.0.0.1" }` so only that computer can use it. On Windows, `scripts/windows/installera-sonos-hjalpare.ps1` does all of this (a portable Node.js, no admin needed) and starts it at every sign-in.
- Chrome on that computer allowed to reach the local network: open the assistant's ⚙ settings and tap **Find speakers on the home network** once, then allow it when Chrome asks. The speakers it finds are listed.

How it went on the speaker, or that no helper answered, shows in the assistant's log (**What it has done**), so a grown-up can see why music didn't start.

The screen checks that the speaker really plays, not only that it took the music. If it stays silent for about six seconds, the assistant says the music didn't start. The usual reason is that the same Spotify account is playing somewhere else, such as a phone, since one account plays in one place at a time. Close Spotify there, or sign in to Spotify again in the Sonos app.

## A fireplace on the TV

The same wall screen can put a video on a TV's Chromecast: "Hej Konrad, tänd brasan på tv:n" plays a fireplace there (`ASSISTANT_FIREPLACE_URL` picks another video), and "släck brasan" stops it. Chromecasts are only reachable on the home network too, so it goes through a second small helper on the screen's computer, `scripts/windows/kinwall-cast.py`. It uses [catt](https://github.com/skorokithakis/catt) (free, open source) and answers only that computer, on `http://localhost:5006`.

What it needs:

- On the wall screen's computer: [Python](https://www.python.org) 3.10 or newer, `pip install catt`, and the helper running at startup (`pythonw kinwall-cast.py`). On Windows, `scripts/windows/installera-cast-hjalpare.ps1` (run from the same folder as `kinwall-cast.py`) installs Python for the user, works with Smart App Control, and starts it at every sign-in.
- A YouTube link opens in the TV's own YouTube app, on the account signed in there (with YouTube Premium, no ads). Other links play as a video file.
- The TV's Chromecast on the same network. When there are several, the assistant picks the one whose name matches the room ("vardagsrummet" finds "Vardagsrum TV"); with one, it uses that.
- If the fireplace card disappears or Konrad says the TV didn't answer, open `http://localhost:5006/devices` on the wall screen: it should list the TVs within a few seconds. The helper only reads the TVs' names from the network and connects to one TV while it starts or stops it.

### The fireplace button

A wall screen with the cast helper also shows a **Fireplace** card beside Music and Lights (on the
Board's clock and on the Family screen). Tap the 🔥 to light the fireplace on the TV, and ⏹ to put
it out. With more than one TV, the first tap asks which one; tap the card's name to pick another
later. Each screen remembers its own TV, and "Hej Konrad, sätt på brasan" without a room uses it
too. The card only shows on a wall screen whose helper answers, so phones never try to reach the
home network. After eight hours the card offers to light it again. If the fireplace burns without
the screen knowing (lit from a phone, or before the card came), tap the card's name: under the TVs,
**Put out the fireplace on …** always stops it. The list of TVs closes by itself 5 seconds after
the last tap.

## For developers

The [REST API](rest-api.md#sonos) has the same controls, and on the server `server/src/sonos.ts`
exports them as functions (`sonosRooms`, `findRoom`, `sonosControl`, `sonosVolume`, `sonosGroup`,
`sonosFavorites`, `sonosPlayFavorite`) for other server features such as a voice assistant.
`findRoom(env, 'the kitchen')` matches room names the way people say them.
