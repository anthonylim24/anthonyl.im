# Lim's sounds

Read before changing `frontend/src/chat/sound.ts` or the audio it plays. Lim's character: [`PRODUCT.md`](../PRODUCT.md).

## Direction

Lim is a Pixar-soft jelly in a sorbet studio, so everything sounds **small, wet, round and close**: gelatin, rubber, wood and glass toys on a soft floor, recorded a hand's width away. Never arcade bleeps, never cartoon-library slapstick, never a notification.

- **One room.** Dry, close-mic, mono. The stage pans; no baked reverb or stereo.
- **Soft attacks.** Nothing harsh above about 8 kHz. A sound that can repeat many times a minute (babble, bonk, thud) is the quietest and shortest.
- **Lim is an instrument.** Voice cues follow Lim's size: tiny Lim squeaks, big Lim rumbles.
- **Nothing repeats exactly.** Frequent cues have several takes, never the same one twice running, each nudged a little in pitch.
- **Music is in tune.** Melodies are one recorded note per instrument, tuned to A4 = 440 Hz and played at different speeds.

## The set

Takes are how many files ship. Voice cues follow Lim's size. How loud and how varied each cue is lives in `sound.ts`.

| Cue | When | Sound | Takes |
|---|---|---|---|
| `boing` | jumps, resizes, mushroom | wet gelatin bounce, rising | 3, voice |
| `squeak` | pokes, startles | tiny rubbery squeak | 3, voice |
| `blip` | syllables while a reply streams | tiny gibberish syllable | 6, voice |
| `munch` | chewing | squishy wet squelch | 3, voice |
| `gulp` | swallowing, lava lamp | round cartoon swallow | 2, voice |
| `burp` | after a big meal | small polite burp | 2, voice |
| `yawn` | getting sleepy | small creature's yawn | 1, voice |
| `snore` | asleep | soft purring snore | 2, voice |
| `thud` | landings | plump wet splat | 3 |
| `pop` | arrivals, bursting, confetti | wet bubble pop | 3 |
| `bonk` | toys and Lim colliding | hollow soft wooden knock | 3 |
| `clink` | toys knocked together | a tap on a small glass | 3 |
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

## Where the files live

Cloudflare R2 bucket `lim-sounds`, served at `https://lim-sounds.anthonyl.im/v1/<cue>-<take>.mp3`: 56 mono MP3s, about 560 kB, cached for a year, readable from any origin. They load the first time a sound is wanted while sound is on, so a visitor who leaves it off downloads none.

## Changing a sound

1. Generate takes with the prompts below: ElevenLabs flow [Lim jelly sound set v1](https://elevenlabs.io/app/flows/SoxPLXBnyoCKBKPSd8tY), model `eleven_text_to_sound_v3`, prompt influence 0.5 to 0.8.
2. Download each kept take as `<generation id>.mp3`, list its id under the cue in [`frontend/art/lim_sounds.py`](../frontend/art/lim_sounds.py), and run the script. It trims, filters, tunes and levels every take, and prints what it measured.
3. Listen to the result. The first set was chosen from measurements and spectrograms, so a take that merely measures well is worth replacing.
4. Upload the **whole** set to a new folder (`v2/`) with `Content-Type: audio/mpeg` and `Cache-Control: public, max-age=31536000, immutable`. Never overwrite a file: browsers keep the old one for a year.
5. Point `BASE` in `sound.ts` at the folder and update `TAKES`.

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
