# Sonos

Play, pause, skip and change the volume on your Sonos speakers from the family's screens, and start
the favorites you saved in the Sonos app (a radio station, a playlist). Once Sonos is connected, a
small music card shows the song that's playing with a big play/pause button: on the
[Family screen](../using/calendar.md#family-screen) under tonight's dinner, and on the Board in the
clock card. Tap the card for every room: play and pause, previous and next song, quieter and louder,
mute, and your favorites.

Kinwall uses Sonos's cloud [Control API](https://docs.sonos.com/docs/control), so it works wherever
Kinwall runs, including Cloudflare Workers, without reaching your home network.

## What Kinwall can do with your Sonos

Sonos asks you to let Kinwall control playback. Kinwall then sees your rooms and what's playing, and
can play, pause, skip, change the volume and start favorites. It can't change your Sonos settings,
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

## For developers

The [REST API](rest-api.md#sonos) has the same controls, and on the server `server/src/sonos.ts`
exports them as functions (`sonosRooms`, `findRoom`, `sonosControl`, `sonosVolume`,
`sonosFavorites`, `sonosPlayFavorite`) for other server features such as a voice assistant.
`findRoom(env, 'the kitchen')` matches room names the way people say them.
