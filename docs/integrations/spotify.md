# Spotify

With Spotify connected, the voice assistant can play any artist, album, playlist or song on the family's speakers: "Hej Konrad, spela The Beatles i köket", "spela lugn musik till middagen", "nästa låt". It searches Spotify and starts the music on the room's speaker through Spotify Connect, so it works with speakers, TVs and computers that Spotify can play on. Sonos speakers are the exception: Spotify doesn't let apps start music on them, so in a Sonos room the assistant plays the Sonos favorite closest to what you asked.

It needs **Spotify Premium**: Spotify only lets apps start music for Premium accounts. Kinwall asks only to see your speakers and control what plays; it can't change your playlists or your account.

## Set it up

1. Go to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), sign in with the family's Spotify account and choose **Create app**.
2. Give it a name and a short description, add the redirect URI that **Settings → Calendars → Spotify** shows (for example `https://your-kinwall.example/api/spotify/callback`), tick **Web API** and save.
3. Put the app's **Client ID** and **Client secret** on the server as `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` (keep the secret as a secret; see [Configuration](../self-hosting/configuration.md)).
4. On a grown-up's phone, open **Settings → Calendars → Spotify** and tap **Connect Spotify**. Sign in and allow Kinwall.

The settings show the speakers Spotify sees right now. A speaker shows up once it has played something from Spotify; if one is missing, play a song on it from the Spotify app once.

## Rooms

Say the room the way you would at home: "köket" finds a speaker called "Kök + 1". Without a room, the music goes to the speaker that's playing. Volume and the Sonos favorites stay with [Sonos](sonos.md). To let the assistant play an artist or playlist on Sonos, save it as a favorite in the Sonos app (the heart).

## Disconnecting

**Disconnect Spotify** in the same place forgets the sign-in. To remove Kinwall's access completely, remove the app under **Manage apps** in your Spotify account too.
