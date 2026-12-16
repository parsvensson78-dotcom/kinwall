# How does it work?

**Activities → How does it work?** holds picture explanations of how things work: interactive pages to
tap, drag and play with, each made for one age. A six-year-old gets a picture book with big buttons and
a few words; a twelve-year-old gets diagrams with sliders and real numbers; a grown-up gets the whole
story.

## Asking for a new one

- **By voice:** "Hej Konrad, hur funkar det att ett flygplan lyfter?" Konrad asks how old you are,
  then has it made. It opens on the screen you asked on.
- **By tapping:** **＋ New explanation**, write what you wonder about, and tap who it's for (their
  age comes from their birthday) or pick an age.

Claude draws the page, which takes a few minutes. Meanwhile it says "Being drawn now…"; you can leave
and come back, and it shows up in the list when it's done. If it didn't work, tap it to try again.

Asking for the same thing again, for about the same age, opens the one that's already there.

## Who can do what

Everyone, wall screens and kids' devices included, can look at them and ask for new ones. Only a
grown-up's device can delete one (**Delete this explanation**, at the bottom of the page).

## Safe by design

Each page runs in a locked sandbox: it can't see the rest of Kinwall, its sign-in or anything stored
on the device, and it can't send anything anywhere. Claude is told to keep it suitable for children,
with nothing scary, nothing to buy and no links.

## Cost and limits

New pages need an Anthropic API key on the server (`ANTHROPIC_API_KEY`, the same one the voice
assistant uses). Each costs roughly 0.3 to 0.6 US dollars with the default model, Claude Opus 5.5.
There are at most 5 new ones a day; the host can change that with `EXPLAINERS_PER_DAY`, and the model
with `EXPLAINER_MODEL` ([configuration](../self-hosting/configuration.md)).

The first three pages (why things fall down, Earth's gravity and a car engine) ship with the app,
all in Swedish. Claude gets one of them with every new question as an example of the look: the
picture-book one for children up to 9, the gravity one for older children and grown-ups. After
replacing one of those two pages, run `node scripts/explainer-examples.mjs` so the server sends the new one.
