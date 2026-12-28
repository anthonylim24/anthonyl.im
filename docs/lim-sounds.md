# Lim's sounds

Read before changing `frontend/src/chat/sound.ts`, `scene/foley.ts`, `world/toyVoice.ts` or the audio it plays. Lim's character: [`PRODUCT.md`](../PRODUCT.md).

## Direction

Lim is a Pixar-soft jelly in a sorbet studio, so everything sounds **small, wet, round and close**: gelatin, rubber, wood and glass toys on a soft floor, recorded a hand's width away. Never arcade bleeps, never cartoon-library slapstick, never a notification.

- **One room.** Dry, close-mic, mono. The stage pans; no baked reverb or stereo.
- **Soft attacks.** Nothing harsh above about 8 kHz. A sound that can repeat many times a minute (babble, bonk, thud) is the quietest and shortest.
- **Lim is an instrument.** Voice cues follow Lim's size: tiny Lim squeaks, big Lim rumbles.
- **Nothing repeats exactly.** Frequent cues have several takes, never the same one twice running, each nudged a little in pitch.
- **A toy sounds like what it is.** A basketball bounces like one and a drum drums; nothing on stage borrows Lim's squeak.
- **Music is in tune.** Melodies are one recorded note per instrument, tuned to A4 = 440 Hz and played at different speeds.

## The set

Takes are how many files ship. Voice cues follow Lim's size. How loud and how varied each cue is lives in `sound.ts`.

| Cue | When | Sound | Takes |
|---|---|---|---|
| `boing` | jumps, resizes, mushroom | wet gelatin bounce, rising | 3, voice |
| `squeak` | pokes, startles | tiny rubbery squeak | 3, voice |
| `blip` | syllables while a reply streams | tiny gibberish syllable | 6, voice |
| `munch` | chewing, unless the food is crisp | squishy wet squelch | 3, voice |
| `gulp` | swallowing, lava lamp | round cartoon swallow | 2, voice |
| `burp` | after a big meal | small polite burp | 2, voice |
| `yawn` | getting sleepy | small creature's yawn | 1, voice |
| `snore` | asleep | soft purring snore | 2, voice |
| `thud` | landings | plump wet splat | 3 |
| `pop` | arrivals, bursting, confetti | wet bubble pop | 3 |
| `bonk` | Lim hitting a wall, wooden toys | hollow soft wooden knock | 3 |
| `clink` | glass toys | a tap on a small glass | 3 |
| `whoosh` | spins, flings, kite, rocket | a silk scarf through the air | 3 |
| `chime` | sound on, a score, ta-da | four rising glass bells | 1 |
| `sparkle` | reveals, tricks, love | tiny glass glitter | 2 |
| `squawk` | rubber chicken | squeezed rubber chicken | 2 |
| `toot` | whoopee cushion | short whoopee cushion | 2 |
| `beep` | robot | warm toy robot boop, played at three pitches | 2 |
| `hum` | spinning top | wooden top whirring down | 1 |
| `fizz` | fuse, sparkler | gentle sparkler fizz | 1 |
| `bubble` | bubble wand | one soap bubble popping, scattered by `bubbles()` | 3 |
| `rain` | umbrella | light rain on an umbrella | 1 |
| `kick`, `hat` | dancing | soft felt kick, egg shaker | 1 each |
| `kalimba` | dance melody and bass, jack-in-the-box, musical toys | one warm plucked note, A4 | 1 |
| `musicbox` | music box | one music box note, A5 | 1 |

### Toys

| Cue | Whose | Sound | Takes |
|---|---|---|---|
| `basketball` | basketball | hollow bounce on a gym floor | 3 |
| `leather` | soccer ball and other stitched balls | tight leather thump | 3 |
| `beachball` | beach ball | hollow, airy vinyl | 3 |
| `rubber` | gumball, star, rubber chicken, anything bouncy, the ball pit | bouncy ball on wood | 2 |
| `balloon`, `balloonrub` | balloon: tapped or bumped, held | a flick on tight latex, a twisting squeak | 3, 2 |
| `duck` | rubber duck, tapped or squeezed | squeaky quack | 3 |
| `drum`, `drumrim` | drum: the middle, the edge | bongo open tone, finger slap | 3, 2 |
| `plush` | teddy, pillow, heart, anything soft | plump fabric | 3 |
| `metal` | rocket, crown, magnet, robot, the goal | hollow tin | 3 |
| `ice` | ice cube, anything cold | ice into a glass | 3 |
| `plastic` | sunglasses, bubble wand, anything plain | light plastic clack | 3 |
| `paper` | party hat, kite, umbrella, lantern | a crinkle | 3 |
| `clay` | cactus, cups and pots; lower, stone | terracotta tonk | 2 |
| `fruit`, `crunch` | apple, chili, watermelon; bites of crisp food | juicy thock, crisp bite | 3, 3 |
| `dough` | jelly bean, donut, cupcake, ice cream, mushroom | doughy slap | 2 |
| `rim`, `swish` | the hoop knocked; a score in either | springy rim, a net | 3, 2 |
| `ghost`, `meow`, `woof`, `roar`, `honk` | ghost; an invented cat, dog, dinosaur or car, tapped | tiny voices and a toy horn | 2 each |
| `strum`, `piano`, `bell`, `horn` | an invented guitar, piano, bell or trumpet, tapped | one strum or note | 2, 1, 1, 2 |

## How a toy finds its sound

1. **`world/toyVoice.ts` decides what a toy sounds like**, from its spec alone: a catalog name, else a word in the name ("electric guitar"), else its traits, else its shape. So a toy Lim invents, named in any language, still gets a fitting sound, and the model never picks one. Bigger toys play lower. A new catalog toy gets a row in `CATALOG`.
2. **`limScene.ts` reports what happened** and how hard: `bounce` (floor, walls), `collide`, `lim`, `strike` (a kick, header or shot), `tap`, `squeeze` (a hold or a hug), `chew`, `fixture`, `net`.
3. **`scene/foley.ts` decides whether it is heard.** Loudness follows impact. Rolling, resting and leaning on Lim are silent, one landing sounds once, and at most four knocks sound within an eighth of a second. A tap always sounds, and a tapped drum answers with a short fill that changes each time.

A toy's quirk (`scene/quirks.ts`) adds its own show on top: the robot's beeps, the music box's song.

## Where the files live

Cloudflare R2 bucket `lim-sounds`, served at `https://lim-sounds.anthonyl.im/v1/<cue>-<take>.mp3`: 126 mono MP3s, about 1 MB, cached for a year, readable from any origin. Lim's own 56 (about 560 kB) load the first time a sound is wanted while sound is on; a toy's load when a toy that needs them arrives (`sound.expect`). A visitor who leaves sound off downloads none.

## Changing a sound

1. Generate takes with the prompts below: ElevenLabs flow [Lim jelly sound set v1](https://elevenlabs.io/app/flows/SoxPLXBnyoCKBKPSd8tY), model `eleven_text_to_sound_v3`, prompt influence 0.5 to 0.8.
2. Download each kept take as `<generation id>.mp3`, list its id under the cue in [`frontend/art/lim_sounds.py`](../frontend/art/lim_sounds.py), and run the script. It trims, filters, tunes and levels every take, and prints what it measured.
3. Listen to the result. The first set was chosen from measurements and spectrograms, so a take that merely measures well is worth replacing.
4. A cue with a **new name** may join the current folder. To change a sound that has shipped, upload the **whole** set to a new folder (`v2/`), either way with `Content-Type: audio/mpeg` and `Cache-Control: public, max-age=31536000, immutable`. Never overwrite a file: browsers keep the old one for a year.
5. Point `BASE` in `sound.ts` at the folder and update `CORE` or `TOYS`.

| Cue | Prompt |
|---|---|
| `boing` | Cartoon jelly bounce, springy "boi-oi-oing" wobble, rubbery mid-pitched spring with a wet squishy attack, playful, close-mic, dry |
| `squeak` | Single tiny cute rubbery squeak, wet finger on a soft gummy toy, short upward chirp, close-mic, dry |
| `blip` | Tiny cute creature babbling separate gibberish syllables, "ba, mi, do, nu, wa, pi", each very short with a clear silent gap between, soft round childlike voice, close-mic, dry |
| `munch` | One squishy wet squelch, squeezing a soft gummy candy, juicy and round, loud and close |
| `gulp` | Single round cartoon gulp, small creature swallowing something whole, soft watery glug, close-mic, dry |
| `burp` | Single tiny polite burp from a small cute creature, short, soft and bubbly, close-mic, dry |
| `yawn` | Small cute creature yawning once, sleepy rising then falling squeaky yawn, soft and airy, close-mic, dry |
| `snore` | One soft gentle snore breath of a tiny sleeping creature, quiet purring inhale, close-mic, dry |
| `thud` | Wet blob of slime dropped onto a table, single plump splat, loud and close |
| `pop` | Single juicy bubble pop, round wet mouth pop, crisp but soft, close-mic, dry |
| `bonk` | Single soft hollow knock of a small wooden toy block, rounded low tock, close-mic, dry, short |
| `clink` | One tap on a small drinking glass, single clear "ting" with a short pure ring |
| `whoosh` | Soft silk scarf whooshing through the air, smooth breathy swoosh that swells and fades, airy wind noise, no bass, no impact |
| `chime` | Four quick rising notes on small glass bells, warm happy major arpeggio, soft mallets, gentle ring out, dry studio |
| `sparkle` | Tiny magical glass sparkle, quick delicate twinkle of miniature chimes, soft and airy, short, dry |
| `squawk` | Rubber chicken toy squeezed once, short comical squawk, close-mic, dry |
| `toot` | Whoopee cushion pressed once, short soft rubbery raspberry, playful, close-mic, dry |
| `beep` | Single short friendly toy robot chirp, one warm rounded electronic boop, small speaker, dry |
| `hum` | Wooden spinning top humming on a table, soft steady whirr slowly dropping in pitch as it slows, close-mic, dry |
| `fizz` | Handheld sparkler fizzing, gentle fine crackling hiss, steady, close-mic, dry |
| `bubble` | A few small soap bubbles popping one after another, light wet little pops, close-mic, dry |
| `rain` | Steady continuous rain on an umbrella, dense gentle pitter patter, even level from start to end |
| `kick` | Single soft felt kick drum hit, warm round low thump, short, dry one-shot |
| `hat` | Single short egg shaker hit, soft crisp tick, dry one-shot |
| `kalimba` | Single kalimba note, A4 440 Hz, one warm pluck ringing out, clean pure tone, close-mic, dry one-shot |
| `musicbox` | Single music box note, A5, one delicate metal tine plucked and ringing out, clean pure tone, dry one-shot |
| `basketball` | One single basketball bounce on a hardwood gym floor, hollow rubbery "bomp" with a short pinging ring, loud and close, dry, no echo |
| `leather` | One soccer ball kicked once, tight leathery thump, single hit, loud and close, dry, no crowd |
| `beachball` | One inflatable plastic beach ball bouncing once, light hollow airy "poong", thin vinyl, loud and close, dry |
| `rubber` | One small solid rubber bouncy ball bouncing once on a wooden table, bright snappy "tok", loud and close, dry |
| `balloon` | Finger flick on a tightly inflated latex party balloon, bouncy resonant "boink" with a high ringing rubber tone, loud and close, dry one-shot |
| `balloonrub` | Balloon animal being twisted, one high-pitched squeaky "eeek" of latex, clear rising tone, loud and close, dry |
| `duck` | Rubber duck bath toy squeezed once, cute bright squeaky quack, loud and close, dry |
| `drum` | One single hand hit on the center of a bongo drum, warm round open tone, loud and close, dry one-shot |
| `drumrim` | One single sharp finger slap on the edge of a small high bongo drum, bright crisp pop, loud and close, dry one-shot |
| `rim` | Basketball hitting the metal rim of a hoop once, springy metallic clang with a short rattle, loud and close, dry |
| `swish` | Nothing but net: the nylon cords of a basketball net whip and rustle as the ball drops through, airy "swoosh-shhk", loud and close, dry |
| `plush` | Stuffed teddy bear dropped onto a couch, one plump fabric "fwump", loud and close, dry |
| `metal` | Small tin toy robot knocked once, light hollow metal "tink-clunk", loud and close, dry |
| `ice` | One ice cube dropped into an empty glass tumbler, single crisp icy clack, loud and close, dry |
| `plastic` | Small hollow plastic toy dropped on a table once, light plastic clack, loud and close, dry |
| `paper` | One quick crinkle of a sheet of crisp paper, short papery rustle, loud and close, dry |
| `clay` | One knock on a small terracotta flower pot, single dull ceramic "tonk", loud and close, dry |
| `fruit` | One fresh apple dropped onto a wooden table, single solid juicy "thock", loud and close, dry |
| `crunch` | One crisp bite into a fresh apple, single juicy crunch, loud and close, dry |
| `dough` | Ball of bread dough dropped onto a kitchen counter, one plump doughy slap, loud and close, dry |
| `ghost` | Tiny cute friendly ghost says one short "wooo", playful wobbly high voice, close-mic, dry |
| `strum` | One single strum of a small ukulele, bright happy C major chord, close-mic, dry one-shot |
| `piano` | Single piano note, A4 440 Hz, one clear key struck and ringing, close-mic, dry one-shot |
| `bell` | Small brass hand bell rung once, one clear bright "ding" ringing out, close-mic, dry |
| `horn` | Toy trumpet played once, one short cheerful "toot" note, brassy and small, close-mic, dry |
| `honk` | Toy car horn with a rubber bulb, "honk honk", small and funny, close-mic, dry |
| `meow` | Tiny kitten says one short cute "mew", close-mic, dry |
| `woof` | Tiny puppy barks once, one short cute "arf", close-mic, dry |
| `roar` | Tiny baby dinosaur toy roars once, short cute squeaky growl "rawr", close-mic, dry |
