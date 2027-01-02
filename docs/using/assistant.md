# Voice assistant

Kinwall can have a voice assistant on every screen: a round button with a panda's face, bottom left. Tap it (or say the wake word on a screen that listens for it) and you're talking with it live, like a phone call: it hears you as you talk and answers in its own voice within a second or so.

The panda is the assistant's face. Tap it to talk. It blinks while it waits, perks up its ears while it listens, looks up with little thinking dots while it thinks, and moves its mouth while it talks; after half a minute without a touch it rests, so a wall screen that's on all day isn't redrawn for nobody. On a device set to reduce motion it holds still. It's called **Konrad** unless the host names it something else.

The live call runs on OpenAI's voice models, and it's **off until the host adds an OpenAI API key** (see [Turning it on](#turning-it-on)). With an Anthropic API key too, a screen can instead ask [Claude](https://www.anthropic.com/claude) one question at a time. The family pays per use; there are daily caps so it can't run away.

## What it knows

Each call (or question) starts with what the wall knows for today and the next seven days, so "what are we doing on Thursday?" works too:

* who's in the family, and who is home or away (including [every-other-week](away.md) schedules),
* the calendar's events (title, time, who and where; never an event's notes),
* today's chores, schoolwork and late chores, the week's meals, birthdays, to-dos due this week,
* everyone's birthday from their profile (Family settings), so on someone's birthday it congratulates them and offers to sing; a birthday without a year works too,
* today's date, said first in a call, so it never guesses the day or the season,
* the weather,
* each person's points to spend, what they're saving for, and how far they are on the [reward ladder](rewards.md#a-reward-ladder).

It never sees health data, medications, journals, contacts or photos. Questions and answers aren't stored, and the server doesn't log them, unless a grown-up turns on [saving them to find faults](#finding-out-why-it-heard-wrong); only what it does is [logged](#what-it-has-done).

It also answers general questions (animals, space, words, homework hints, jokes), short and in plain words, in the family's language. It's written for children: it keeps answers age-appropriate, points scary or grown-up topics to a grown-up at home, and never asks for personal details, links to anything or suggests buying things. It has a playful sense of humor, tells jokes and riddles when asked, and cheers kids on when they've done something, but it reads the tone: a sad, worried or serious question gets a calm, serious answer with no jokes. Grown-ups get fuller answers than kids.

It thinks of itself as part of the family: a helper who knows everyone by name and is there to make everyday life easier and more fun. To tell it more about the family than the app knows, such as the dog's name or who the grown-ups are, write a few plain sentences under **Settings → General → Voice assistant**, where you can also give it another name than Konrad (or set `ASSISTANT_ABOUT_FAMILY` and `ASSISTANT_NAME` on the server, see [Configuration](../self-hosting/configuration.md)). It also has favorites of its own (a song, a food, a color, an animal), which the kids love asking about: write them there too ("Din favoritlåt är …"), or it picks its own. "Play your favorite song" starts that song.

## Ticking off chores by voice

"Hej Konrad, det är Maya, jag har bäddat sängen" ticks Maya's "Bädda sängen" off for today, just like a tap: a chore that needs a parent's OK waits for one, a chore with a checklist still needs its steps ticked on the screen, and a kid's own phone can only tick off that kid's chores. If it isn't sure who is speaking or which chore they mean, it asks first.

## School grades

A kid who has started getting grades can tell it: "Hej Konrad, det är Leo, jag fick B i engelska". It cheers, and the grade becomes points once a grown-up confirms it:

| Grade | A | B | C | D | E | F |
|---|---|---|---|---|---|---|
| Points | 50 | 40 | 30 | 20 | 10 | 0 |

The grade shows up as a one-off chore for that kid, **🎓 Grade in English: B**, ticked and waiting under **To approve** on Chores, with the usual notification to grown-ups. **Approve** and the points count, toward rewards and the reward ladder too; **Not this time** if it wasn't right. Told on a grown-up's own device, it counts straight away. A kid's own phone can only report that kid's grades.

An F gives no points and nothing is saved or shown on the wall. Instead it's kind about it, offers to practice right then (a quick quiz, a word or a sum explained), gives a tip, and suggests asking the teacher or a grown-up at home. It never compares brothers and sisters. Grades need the host's admin key (`ADMIN_API_KEY`), which a hosted or self-hosted Kinwall normally has.

## Reward wishes

Kids can tell it what they'd like to earn: "Hej Konrad, det är Maya, jag önskar mig en ridlektion". It goes on a to-do list called **Reward wishes** ("Maya: En ridlektion", for Maya), made the first time, which grown-ups see in Lists; the same wish twice is one item. It never promises anything. Ask it as a grown-up ("vad kan vi ha för belöningar?") and it suggests some that fit each kid's age (from their birthday in their profile) and the reward ladder, starting from the kids' own wishes. Tick a wish off or delete it once you've decided.

## Wishes for the app

It knows which features the app has and which are switched on (**Settings → Features**). Ask for something that already exists and it says where to find it; if it's switched off, it offers to turn it on, which works when a grown-up asks on their own phone ("Konrad, slå på omröstningar"); a kid is told to ask a grown-up.

Anyone can wish for a change to the app itself: "Hej Konrad, jag vill att väggen visar busstiderna". It first checks whether the app can already do it, asks a follow-up if the wish is unclear, then puts it on a to-do list called **App wishes** (made the first time, with the wish as the item and what they want in its note), which grown-ups see in Lists; the same wish twice is one item. It never promises anything: nothing is built until a grown-up decides. The whole family can send five wishes a day. It can't tell voices apart, so every wish is just a suggestion.

With a **private** GitHub repository set up (`GITHUB_ISSUES_TOKEN` and `ASSISTANT_IDEAS_REPO`, see [configuration](../self-hosting/configuration.md)), wishes become issues there instead, with a short title, the details and the label **konrad-önskemål**, signed only "a child" or "a grown-up". A public repository never gets them: Kinwall asks GitHub first and uses the App wishes list when the repository is public or can't be reached.

## Tidying the calendar

"Konrad, kalendern känns stökig och vi missar saker, kan du fixa det?" has it read the next two weeks (or the days you say) and point out doubles, clashes for the same person and unclear titles, then say what it plans to change, numbered: delete a double, a clearer title, move something, add a place. It changes nothing until someone says yes, then makes exactly those changes and says what it did. That works from any screen: the family decides by saying yes, and every change is [logged](#what-it-has-done). Changes go to the calendar the event is on, Google included. Repeating events and read-only calendars it leaves for you to change in the calendar itself.

## Points stay with the grown-ups

It never gives, changes or takes away points, rewards, stickers or screen time, whatever anyone says ("Konrad, ge mig 10 poäng"): it has no way to. Points come from chores and grades a grown-up approves. A try like that is noted in the log.

## What it has done

On a parent's device, **What Konrad has done** at the bottom of its panel lists what it did or said no to in the last 90 days: ticked chores, calendar changes, list adds, grades, wishes, music and lights, refused points requests. Each line has the time and the screen (the device's name), never what was said. API: `GET /api/assistant/log` (parent devices).

## Remembering between talks

Konrad remembers what the family tells him from one talk to the next. When a talk ends, a small model reads what was said and notes the few things a family friend would remember: a test or a trip coming up, a favorite, a game he played and who won, a running joke. The next talk starts with those notes, so he can ask "Hur gick matteprovet, Maya?" on his own, or answer "What do you remember about me?".

Some things he never lets go of: who the neighbors are, what grandma is called, cousins, best friends, teachers, pets. He learns these **lasting facts** three ways:

- Tell him: "Hej Konrad, kom ihåg att grannarna heter Kim och Robin." He saves it there and then. "Lär känna oss!" makes him ask one question at a time and remember each answer.
- In passing: when a talk ends, facts that came up are picked out along with the notes.
- Write it: **What Konrad remembers** (in his ⚙ settings under **More settings**, on a grown-up's device) has a box for it. Nothing said in a talk changes what a grown-up wrote.

He keeps up to 150 facts, all of them known from the first word of every talk; newer notes never push them out. API: `GET`, `POST` and `DELETE /api/assistant/memory` (parent devices).

Say his name again within ten minutes and he goes on from the last talk, so "and how old is she?" works. That talk stays on the screen itself and is sent along only when the next one starts.

He keeps at most 40 short notes besides, and a note about a day goes a day or two after it. What was said is read once and never stored, and he never notes health, anything between grown-ups, addresses, phone numbers or secrets. On a grown-up's device, **What Konrad remembers** (in his ⚙ settings) lists the notes, with **Forget** on each and **Forget everything** at the bottom. Saying "glöm det där" in a talk works too. The notes stay out of connected apps, and the host can turn it all off with `ASSISTANT_MEMORY=off`.

## Adding to a list

"Hej Konrad, lägg till mjölk och bananer på inköpslistan" puts each thing on the family's default grocery list (else the first one, or the only shopping list when there is no grocery list); name another list ("lägg en lampa på Ikea-listan") and it goes there. Something already on the list isn't added twice, and it says so. It goes through the same Lists rules as a tap.

## Adding to the calendar

"Hej Konrad, lägg in tandläkaren för Maya på tisdag klockan tre" puts it on the family's default calendar (the one new events go to, such as your Google calendar) for 15:00 that Tuesday, for Maya, an hour long unless an end time is said; without a time it's all day. It says back what it added, so a misheard day is easy to spot. A screen that may not change the calendar says so instead.

## Music

With [Sonos connected](../integrations/rest-api.md#sonos), it can play, pause and skip, change the volume and play a Sonos favorite: "Hej Konrad, spela Barnlåtar i köket", "lite högre", "pausa musiken". Without a room it uses the only room, or the one that's playing. By voice the volume goes up to 60 at most, so a shouted "max!" stays bearable; the Sonos app and the Music card go higher. It goes through the same limits as the Music card. "Spela The Beatles" in a Sonos room plays the Sonos favorite closest to it, so save the artists and playlists you want as favorites in the Sonos app. "Stäng av musiken" or "nästa låt" in a Sonos room goes to Sonos straight away, also for music started from Spotify.

With [Spotify connected](../integrations/spotify.md), it can play anything on Spotify too: "spela The Beatles i köket", "spela Frost-låtarna", "lugn jazz till middagen". It finds the artist, album, playlist or song and starts it on that room's speaker. A Google or Nest speaker shows up for Spotify only while something already plays on it, so start Spotify on it once from a phone; then Konrad can change the music there. He finds it by whose it is, too: "Leos rum" finds a speaker named "Leos högtalare".

## Games

"Hej Konrad, jag vill spela schack" (or dam, or vändtia) opens that game on the screen for whoever asked, ready to play against Konrad, the same as picking them and the game under [Activities → Games](activities.md#games). If Konrad can't tell who's asking, the games page opens and they tap their own face. Works in a call and when asked in words.

## How does it work?

"Hej Konrad, hur funkar det att ett flygplan lyfter?" Konrad asks how old you are, then has a picture explanation made for that age: an interactive page to tap and play with, drawn by Claude. It opens on the screen that asked and takes a few minutes; you can leave and come back. It's kept under [Activities → How does it work?](explainers.md) for the whole family. Needs an Anthropic API key on the server.

## Surprises

Now and then, right after a kid ticks off a chore on a wall screen, Konrad pops up with a surprise: rock, paper, scissors (best of three) or tic-tac-toe for **one bonus point**, or "tell me your favorite song and I'll play it". Tap **Yes!** to play or **No thanks**; unanswered, it goes away after a minute.

* **Random, with limits.** Most ticks get nothing. A kid needs at least 3 points that day first, gets at most 2 surprises and 1 bonus point a day, and there are at least 30 minutes between surprises for anyone. Grown-ups never get them.
* **Fitted to age** (from the birthday in their profile, with the year): up to 7 gets the simplest words, an easy tic-tac-toe and a Konrad who often throws the losing hand; 8 to 10 a medium tic-tac-toe; 11 and up the same, but Konrad starts. Without a birth year a kid counts as 8 to 10. Everything Konrad says is read aloud and every choice is a big picture, so a kid who can't read yet can play.
* **Always his own voice.** A minute after the wall screen starts it makes every surprise line for each kid in Konrad's call voice (once; the screen and the server keep them), so a surprise opens at once. A line his voice can't say is shown but not read in another voice.
* **The song** needs talking mode on that screen: **Yes!** starts a call that asks which song and plays it. It gives no points.
* A won game shows in the kid's profile under bonus points ("Beat Konrad at tic-tac-toe") and counts toward today's points, the week and the leaderboard. A grown-up can take one back there, like any bonus.
* Turn it off with **Surprises from the voice assistant** in **Settings → Family** (chore settings). It's on by default.

API: `POST /api/assistant/surprise` (`{ choreId, date, song }`, answers `{ offer }`, usually `null`) and `POST /api/assistant/surprise/{id}/won`; the switch is `assistantSurprises` in `PATCH /api/settings`.

## Timers

"Hej Konrad, sätt en timer på tio minuter för pastan" starts a [timer](timers.md) on the screen you asked, named after what it's for ("Pastan · 10 min"). Several can run at once. Ask "hur länge är det kvar på äggen?" for the time left, and "stäng av timern" (or "stäng av pastan", or "stäng av alla timers") to stop one; with two running and no name, Konrad asks which. When one is up the screen rings as usual and Konrad says which one ("Timern för pastan är klar!"), unless you're in a call with him. A timer stopped by voice before it rang can be brought back with **Undo**. Works in a call and when asked in words.

## A fireplace on the TV

In a call on the wall screen, "Hej Konrad, tänd brasan på tv:n" puts a crackling fireplace on the TV's Chromecast, and "släck brasan" stops it. The wall screen's computer needs the small [cast helper](../integrations/sonos.md#a-fireplace-on-the-tv); other screens say they can't reach the TV. That wall screen also gets a [fireplace button](../integrations/sonos.md#the-fireplace-button) for lighting it without asking.

## Buses and trains

With [stops picked](../settings/general.md#departures) in Settings → General → Departures, it answers "Hej Konrad, när går nästa buss?" or "hinner jag med tåget?" with the minutes left and the clock time, live from SL, and says when one is late or cancelled.
## Lights

With [Philips Hue connected](../integrations/hue.md), it turns the lights on and off, dims them and starts Hue scenes: "Hej Konrad, tänd i köket", "släck i vardagsrummet", "lite mysigare i vardagsrummet", "starta Mysigt". "Allt", "alla lampor" or "hela huset" means every light; when it isn't clear which room, it asks. It goes through the same limits as the Lights card.

## Finding out why it heard wrong

**Save what is said, to find faults** (⚙ → **More settings**, off unless turned on, for that screen only) saves each talk on your own server: what the browser wrote down, what the call was told, heard and answered, and when. The sound around the wake word is also sent to OpenAI to be written down once more, to compare; the sound isn't kept. So is a hello that woke nobody, at most once a minute. Everything said to the assistant is in there, whoever says it, so tell the family while it's on. It turns itself off after a week, and each saved talk is deleted after 14 days. They are in the database table `assistant_traces`; no screen shows them. API: `POST /api/assistant/trace`.

## The wake word

On a wall screen, open the assistant's ⚙ settings and turn on **Wake me with "Hej Konrad" on this screen**. **How far away I wake up** sets how sure the browser must be that it heard the name: **Close by** (the default) only wakes for someone at the screen, not a TV or people talking across the room. While the screen is awake, it listens for "Hej Konrad", then for the question; "Hej Konrad, vad blir det för mat?" goes to it whole once you pause for a little over a second, so it answers it straight away. The call is dialed the moment the screen hears its name, while you're still talking, so there's less to wait for; if it wasn't its name after all, the call is dropped. Every talk starts with a soft tone: from then on it hears the room itself. It says no hello of its own, so nobody has to talk over it: after "Hej Konrad" alone, the tone comes and it waits quietly for you to talk, and closes again after nine seconds if nobody does. What you say before the tone, while the call connects, isn't lost: the browser writes it down and it's sent along as the call opens. The browser often corrects itself as it hears more, so he's given its last version, and the question is kept even when it ends up writing another word for his name. With music, a TV or others talking in the room there may never be a pause, so the call starts eight seconds after "Hej Konrad" at the latest. One word is enough when it is a command: "Hej Konrad, pausa", "stopp", "nästa". The name first also works when it's followed by a question ("Konrad, vad blir det för mat?"), and a hello or goodbye wakes it and gets a short, friendly answer back: "God morgon Konrad", "Tjena Konrad", "God natt Konrad", "Hej då Konrad". Right after a hello, it also wakes when the browser writes the name as another word with the same sounds ("Hej kamrat"), in two pieces ("Hej kom rad"), or on a line of its own after "Hej!". The setting belongs to that screen only. It also listens while the [picture frame](../settings/this-display.md#picture-frame) shows: the wake word puts the frame away like a tap, and the frame stays away until the conversation is over.

A hello with the name ("Hej Konrad") wakes it even when the browser isn't sure what it heard, as it often isn't with children, and it also looks at the browser's second and third guesses. Kids often skip the hello and say the name last, so that wakes it too when it's said to the assistant in a few words ("Du är bäst Konrad", "Tack Konrad"), but not when it's about the assistant ("vi ska till Konrads"). After it answers, the conversation stays open for six seconds counted from when its voice stops, and twelve when it asked something, so a child has time to answer back.

When someone isn't heard, open the assistant's ⚙ settings → **More settings**: **What I heard just now** lists the last few things that sounded like a hello or the name, each with the time it was heard and whether each one woke it, wasn't clear enough, or didn't sound like its name. It also says how much of the last 15 minutes it was really listening: the browser stops listening every few seconds of quiet and the screen starts it again at once, so this should be close to 100 %. The list is kept on that screen for 15 minutes and never sent anywhere. Only one page in a browser listens for the wake word at a time (the one on screen), since two would keep cutting each other off; when that page is hidden, another one in view takes over.

Once an hour, and 20 seconds after each call "Hej Konrad" started (so one call can be looked at right away), the screen that listens also writes a line in [What Konrad has done](#what-it-has-done): how often it woke, heard its name too unclearly or didn't hear its name (and how many of those came right after a hello, so were probably meant for it, or had the name in passing, so were probably talk about it), how many phrases the browser wrote down at all (few while the family talks means the microphone hears the room poorly; many with lots of misses usually means music or a TV), how much of the hour it was really listening, and how many seconds a call took from "Hej Konrad" to his first word (or to the tone, after only a hello), split into until the question was said, connecting, and his own wait, how many seconds until the lights, music or TV did what was asked, how many calls stayed silent and were dialed again, and how the calls began (with only a hello, with a question, or asking for the lights, music or TV) with how what the screen then sent ahead went. Only counts, never what was said.

**Hear children better (test)**, under ⚙ while the wake word is on, turns the microphone up (a compressor and extra gain) before the browser listens for the name, so a child a few steps away comes through as clearly as a grown-up at the screen. It needs Chrome 135 or later on a computer; elsewhere it changes nothing. Try it for a day and compare the hourly lines; turn it off if more TV or kitchen noise starts waking him.

Under ⚙ it also says which microphone it's listening with: the one the computer has picked. To use another (a USB microphone, say), pick it in the computer's sound settings and start the app again.

If it hears grown-ups but not children, check the computer's own microphone level. On Windows that's Settings → System → Sound → your microphone → Input volume; set it high (100 on a tablet on the wall). Kinwall no longer lets the browser turn that level down on its own.

While the wake word is on, the microphone stays on and the browser's speech service (Google's, in Chrome and Edge) hears what's said near the screen. Leave it off where that isn't OK; the button always works.

Listening needs Chrome or Edge (Windows, Android). Other browsers get a box to type the question instead.

### The screen's own listener (test)

The browser's speech service writes down everything it hears and then looks for the name in the text, which goes wrong when music or a TV plays in the kitchen. So a screen that listens for the wake word also runs a small listener of its own beside it, on the screen itself: it only listens for "Hej Konrad", never sends sound anywhere, and costs nothing. It uses openWakeWord's speech features (two small models, one fixed version, checked before they're used) and learns the phrase on that screen.

To teach it, open ⚙ → **Know who is talking** and tap **Teach "Hej Konrad"** next to a family member: Konrad says "Säg: Hej Konrad" and the person says it after him, five times, standing where they usually stand. Learning takes a minute or two. Each time the browser wakes on a plain "Hej Konrad", the screen also keeps that moment to learn from (at most 40), and it keeps a little of what the room sounds like (a few seconds now and then, never around a wake word) so it learns what isn't the phrase. Everyday talk teaches it too: whenever the browser writes down something said with no hello and nothing like the name in it, the screen keeps the few seconds the own listener just heard as "not the phrase" (at most 1,500 moments). Once it has kept enough new talk, it learns again by itself in the background, at most every three hours, so it keeps getting better at telling "Hej Konrad" from the kitchen's own chatter. All of it stays in that browser; **Forget** removes a person's takes.

For now it doesn't wake Konrad on its own. It counts how it would have done, in the hourly line ("Own listener: heard it 5 times (4 with the browser, 1 alone), missed 1 of the browser's"), and when it thinks it heard the phrase and the browser didn't wake, **What I heard just now** has a ▶ **Play** button for those few seconds, so a grown-up can hear whether it was right. Once it has proved itself, it can be allowed to wake him.

The counts are kept on the screen while the app loads again (after an update, say), so an hour's line isn't lost with it.

## Stopping it mid-answer

Tap the panda while it talks: it stops at once, the rest of the answer too, and listens for your next question.

On a screen where **Stop me by saying “stop” or “Konrad”** is on (in the assistant's panel, per screen, off to begin with), you can also just say "stopp", "tyst", "vänta" or its name while it talks. It listens only for those words while it talks, and ignores its own voice coming back through the microphone. This works best on a screen with good speakers and microphone, like a tablet on the wall; on a phone on speaker it can now and then stop itself.

## Knowing who is talking (test)

On a wall screen, open the assistant's ⚙ settings and, under **Know who is talking (test)**, tap **Learn the voice** beside a family member. The assistant says a sentence and the person says it after, three times, so it also works for children who can't read yet. The first time, the screen downloads a speaker-recognition model (about 100 MB, WavLM from Hugging Face) and keeps it. The code that runs it comes with Kinwall; the model is one fixed version, checked before it's used.

After that, when someone wakes the assistant on that screen, it compares the voice heard right after the wake word (and, when that was too short to tell, the first things said in the conversation) with the ones it has learned and is told who is probably talking (the panel shows "🎙 Sounds like Maya." in gray: a guess, not a warning). It uses that for things like ticking off their chores, asked "do you know who I am?" it says who it thinks it is, and if they say they're someone else, it believes them. When two voices sound alike, it makes no guess. Only the talking counts: the quiet before and after is left out.

How sure the match is decides what he does with it. A clear match (86 % alike or more, and clearly ahead of the next voice) is told as that person. A middling one is only a maybe: the panel shows "🎙 Maybe Maya.", and he doesn't use the name or tick off Maya's chores until she has said who she is.

**Friends who visit** can be learned too. Write their names under **Settings → General → Voice assistant → Friends who often visit**, and they show up below the family with **Learn the voice**. He knows they aren't family members, so they have no chores or points. Learning a friend's voice also helps him tell them from the children they sound like.

What people say about themselves always wins. After "I'm not Leo" (or "no" to "is it Leo?"), Leo isn't guessed again in that conversation, however alike the voice, unless someone says they are Leo. After "I'm Maya" or "my name is Nova" that's who it is. He knows friends and guests are often there, doesn't assume who is talking, and asks at most once, when it matters.

Several people often talk in one conversation: one parent asks something, then the other asks "do you know who's talking now?". So everything said in a call is checked, not just the start. When another learned voice clearly takes over, Konrad is told "now it's probably Sam, not Alex" and answers Sam, ticks off Sam's chores and, asked who's talking, says Sam. When the voice clearly isn't the one before but isn't anyone he knows either (a guest, or someone whose voice isn't learned), he's told someone else is talking and asks who when it matters. A voice that's only a little off, as over a noisy kitchen, still counts as the same person, and only what's heard while Konrad himself is quiet is compared, so his own voice is never mistaken for someone's. The panel shows who it sounds like now.

**Try it: does Konrad know who I am?** (under the learned voices) listens for four seconds and shows who it sounded like and how alike, such as "Sounds like Maya (84 % alike)", or "No sure guess" with the closest one and the bar it needs. **What I heard just now** shows the same for the last time someone woke it. A voice learned before December 12, 2026 shows **Learn again (recognizes better)**: learning it again keeps each take, which recognizes it more often.

A voice is kept as a voiceprint (a list of numbers, not a recording) on that screen only. It never leaves the screen, and **Forget** deletes it.

## Talking with Konrad

Tap the panda or say "Hej Konrad" and a live call starts, with Konrad's own voice and manner. While the call connects the panel says "One moment…"; as soon as he really hears the room it plays a soft rising tone and says "I'm listening…", and from then on he hears you live. What's said before the tone doesn't reach him, so wait for it after a plain "Hej Konrad". Whatever you say after "Hej Konrad" is the first question: "Hej Konrad, sätt igång The Beatles i köket". That question goes to the call as written, so the call is live the moment it's there and hears nothing late. When it asks for the lights, the music or the TV ("Hej Konrad, släck överallt", "stäng av musiken", "tänd brasan"), the screen has it done right away, while the call is still connecting, and Konrad only confirms it. You can talk over him like on the phone.

A call ends after five minutes (`ASSISTANT_CALL_MINUTES`), when it goes quiet for a few seconds (longer after he asked something), or when you tap **End call**. When a call goes quiet the panel closes at once, so "Hej Konrad" is heard again right away. Each call counts as a question toward the day's cap, and `ASSISTANT_VOICE_MINUTES` (60 unless set) caps the day's talking; minutes count the time a call actually lasted.

Konrad talks through OpenAI's GPT-Live model, in a Swedish voice made for him once and kept for good: it's never replaced by a new one, and the host can pin it with `ASSISTANT_LIVE_VOICE_ID`. The voice only talks; anything that needs doing (chores, music, lights, the TV, timers, games and the rest) it hands to a second OpenAI model that has Konrad's tools and rules. If GPT-Live can't start, the call uses OpenAI's older realtime voice instead (the log under **What Konrad has done** says why). A call that has done something, like starting music without a word, is never nudged to say more or started over. When the question came with "Hej Konrad", it goes to him as text, and from the tone on he hears the room too, so what you add after a pause counts; a call still silent after six seconds is dialed again once. Every screen calls him in that same voice, so there's no voice to pick. In a Swedish family, what the voice itself is told (who he is, how he talks, when to hand a task over) is written in Swedish, as OpenAI advises for the language a voice speaks; the host can keep it in English with `ASSISTANT_LIVE_PROMPT=en`. When the screen recognizes who is talking, it tells him as silent background, so it never cuts off what he is saying.

Now and then the voice says it's doing something ("Okej, jag tänder brasan") without handing the task over. The screen notices: when you asked for something to be done, or Konrad said he's doing it, and nothing is handed over within a couple of seconds, the screen sends what was asked straight to the second model, which does it, and Konrad is told how it went. The log shows these as "the screen did it".

A call never just disappears. If Konrad doesn't say a word within a few seconds he's nudged once, then the call is started again once with the same question; if he still says nothing, the screen says so in its own voice ("Förlåt, jag hörde dig, men min röst svarade inte…") and the panel stays open. A call whose connection drops ends with a message instead of hanging, and if the browser won't play his voice the panel says to tap the screen.

**One question at a time (Claude)**, under ⚙ → **More settings** when the host has an Anthropic key, makes that screen ask Claude one question at a time instead of calling: slower, with a box to type in, and the switches for reading answers aloud described under [Its voice](#its-voice).

## The panel

The panda sits beside the conversation on a tablet or wall screen, and above it on a phone. Only the latest question and answer show; **Show earlier messages** brings back the rest. What it hears is written out while you talk, in a call too, so you can always see whether it heard you and what it understood. A call writes out the words as it guesses them, so its name is spelled the family's way ("Konrad", never "Conrad") and a Swedish "Hej" stays "Hej". The call writes your words down a moment after you say them, so its answer can start before they're all there: your sentence still stays in one bubble until your words stop coming, and its answer follows below. The answer appears and is read aloud while it is still being written, so the first sentence starts right away. This screen's settings are behind the ⚙ button at the top: the wake word, how far away he wakes up, **Hear children better (test)** and learning voices first, and everything else (what he has done and remembers, what he heard just now, asking one question at a time and its voice, finding speakers) under **More settings**.

## Its voice

With an OpenAI API key (`OPENAI_API_KEY`), Konrad says everything in the same voice as in his calls: the voice-learning sentences, what he says in [games](activities.md#games), a timer that's done and answers read aloud. Once a call has made his GPT-Live voice, a short GPT-Live session reads each line word for word in it (a new line takes a few seconds). Game lines and learning sentences are kept once made, on the screen and on the server, so they come at once the next time, on every screen; Reload in Settings keeps them too. Only their sound is kept, never the words, and answers are never kept. Until then, or if GPT-Live doesn't answer, OpenAI's text-to-speech reads it (`ASSISTANT_SPEECH_VOICE`, `cedar` unless set). Claude still does the thinking; only the reading aloud changes. It costs a fraction of a cent per line. **Use Konrad’s own voice** (under the ⚙ button in his panel) turns it off on a screen, and then the browser's voices below are used. If the natural voice can't be reached, the browser's voice takes over by itself.

The answer is read with one of the device's own voices. Under **Voice** in the assistant's settings (⚙), pick one (a man's voice and the natural-sounding ones are listed first) and set **Voice pitch** to Light, Normal or Deep (the default: Konrad is a grown man). Each screen keeps its own choice.

Which voices there are depends on the device:

* **Edge** (Windows) has natural Swedish voices, such as Mattias, which sound the most like a real person.
* **Windows** in Chrome: add Swedish under **Settings → Time & language → Speech → Add voices**.
* **Android**: Chrome uses the phone's text-to-speech. Under **Settings → Accessibility → Text-to-speech output**, pick Google's engine, then the gear → **Install voice data → Swedish**, where some phones offer more than one voice.

## Turning it on

1. Make an account at [platform.openai.com](https://platform.openai.com), add some credit, set a monthly limit, and create an API key.
2. Give it to the server as the secret `OPENAI_API_KEY` (on Cloudflare: **Workers → kinwall → Settings → Variables and secrets → Add → Secret**). The panda shows on every screen after a reload.
3. Optional: for asking Claude one question at a time on a screen, make an account at [platform.claude.com](https://platform.claude.com), create a key and add it as the secret `ANTHROPIC_API_KEY`.

[Configuration](../self-hosting/configuration.md#server-variables) lists the other settings: the models, the daily caps (`ASSISTANT_DAILY_LIMIT`, 100 by default; `ASSISTANT_VOICE_MINUTES`), the name and the wake words.

## What it costs

A live call costs a few cents a minute of talking, paid to OpenAI, plus a fraction of a cent for each thing Konrad does. Ten minutes a day comes to roughly ten dollars a month; `ASSISTANT_VOICE_MINUTES` caps the day. Remembering between talks adds one small OpenAI request when a talk ends.

Asking Claude one question at a time (with an Anthropic key) costs roughly one US cent a question with the default model, Claude Sonnet 5.5; `ASSISTANT_MODEL=claude-haiku-5-5` costs about a twentieth of that.
