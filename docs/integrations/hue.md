# Philips Hue

Turn your Philips Hue lights on and off, dim them and start your Hue scenes from the family's
screens, or ask the [voice assistant](../using/assistant.md#lights): "Hej Konrad, tänd i köket",
"släck allt". Once Hue is connected, a small **Lights** card says which rooms have the lights on: on
the [Family screen](../using/calendar.md#family-screen) under tonight's dinner, and on the Board in
the clock card. Tap it for every room: a big on/off button, dimmer and brighter, the room's scenes,
and **Turn all on** / **Turn all off** at the top. Like the music sheet, it closes by itself 5
seconds after the last tap.

The quiet clock that a wall screen can show when nobody touches it also lists the rooms with their lights on (see [Picture frame](../settings/this-display.md#picture-frame)).

Kinwall uses the Hue Remote API ([developers.meethue.com](https://developers.meethue.com))
(through Hue's cloud), so it works wherever Kinwall runs, including Cloudflare Workers, without
reaching your home network. Your Hue Bridge needs to be signed in to a Hue account (it is when you
use Hue's app away from home).

## What Kinwall can do with your Hue

Hue asks you to let Kinwall control your bridge. Kinwall then sees your rooms, zones and scenes,
and turns lights on and off, sets their brightness and starts scenes. It doesn't change your rooms,
scenes, automations or settings, and the rooms and scenes come from the Hue app: rename a room
there and Kinwall shows the new name.

Every screen can use the lights: wall screens and kids' devices too. Connecting and disconnecting are
for a grown-up's device.

## Set up your own Hue app (once)

Self-hosting, you make your own small Hue app, free:

1. Sign in (or create a free account) at [developers.meethue.com](https://developers.meethue.com).
2. Open your account's **Remote Hue API appids** and **Add new Hue Remote API app**.
3. Give it a name your family recognizes ("Our Family Kinwall"), a short description, and as
   **Callback URL** `https://<your Kinwall address>/api/hue/callback`, for example
   `https://kinwall.example/api/hue/callback`. Settings → Calendars → Philips Hue shows the one to use.
   Accept the terms and submit.
4. Copy the app's **ClientId** and **ClientSecret**.
5. Give the server those as `HUE_CLIENT_ID` and `HUE_CLIENT_SECRET`
   ([Configuration](../self-hosting/configuration.md)). On Cloudflare: **Workers & Pages → your
   Worker → Settings → Variables and Secrets → Add**, type **Secret**, then deploy again. With Docker,
   add them to the environment and restart.

## Connect

On a grown-up's phone or computer, open **Settings → Calendars → Philips Hue → Connect Hue**, sign in
with the Hue account your bridge belongs to and allow Kinwall. Kinwall then registers itself on the
bridge through Hue's cloud (no need to press the bridge's button), and you're back in Settings with
the rooms listed. The Lights card shows on the screens within half a minute.

If Hue stops accepting the sign-in (you removed Kinwall's access, or changed your password), the
Lights card hides and Settings asks you to connect again. If Kinwall was only removed from the
bridge in the Hue app, it registers again by itself.

**Disconnect Hue** forgets the sign-in. To remove Kinwall's access at Hue too, remove it from your Hue
account's connected apps, and from the bridge in the Hue app.

## For developers

The [REST API](rest-api.md#philips-hue) has the same controls, and on the server `server/src/hue.ts`
exports them as functions (`hueStatus`, `hueSetGroup`, `hueRecallScene`, `pickGroup`, `pickScene`).
`pickGroup(groups, 'i köket')` matches room names the way people say them, and "alla" or "hela
huset" finds every light.
