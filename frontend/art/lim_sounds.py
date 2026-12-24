"""
Masters Lim's raw ElevenLabs takes into the files the chat plays (docs/lim-sounds.md).

    python3 art/lim_sounds.py <raw dir> <out dir>

The raw dir holds `<generation id>.mp3`, downloaded from the ElevenLabs flow named in the doc. Needs
numpy, scipy, soundfile and ffmpeg. Every file comes out mono, starting on its first sound, faded at
the end, and level with the others, so `sound.ts` alone decides how loud a cue is.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfiltfilt

SR = 44100
PEAK = 10 ** (-2 / 20)
LOUD = 10 ** (-17 / 20)

# cue: takes, then the treatment. hp / lp: filters in Hz. speed: resample (pitch and pace together).
# cut: seconds of the take to keep. note: the pitch to tune the take to. drive: soft saturation, so a
# low note reaches a phone speaker. gate: where the tail ends, as a share of the loudest moment.
CUES = {
    'boing': dict(takes=['8zmVwgDBpug5tJm4wcFf', 'plPa6kFD8Qw0iUhRhPI8', '9cdSlE4KS0aq0b8N706t'], hp=90),
    'squeak': dict(takes=['soogckMMnIyFld3niWuT', 'Kw8ySYPegSIjzCdQEn4H', 'zUPqEi2b7W6z4vjs4WdO'], hp=300, lp=9000),
    # One take is a row of syllables; `split` cuts it up and `keep` is how many each take gives.
    'blip': dict(takes=['hmtwAi4huDTwnR6igYJG', 'QthOGJtKNvSqvKl8vPfl'], hp=120, split=True, keep=3),
    'munch': dict(takes=['pcR1xputrPN1q3LOW70y', 'wN85bSocDCFGFOAB5Llm', 'HpytXPgbzj9MsytJ8zve'], hp=200, lp=7000, gate=0.12),
    'gulp': dict(takes=['Y4JRCmxdylxJDJxtrnKn', 'Mnd5IWICLEa5pQh7KT45'], hp=90),
    'burp': dict(takes=['NxfjCDRXk2wiYCV3rlAf', 'OGGrZJRuHzFMway4889S'], hp=90, lp=6000),
    'yawn': dict(takes=['BGx4H70LNvu8KNyriIm9'], hp=150),
    'snore': dict(takes=['mSIM3EIJwkYynDvCU3ZX', 'BMIjpHy1nvCbIPvogr7P'], hp=60, lp=1100, speed=1.6, drive=2),
    'thud': dict(takes=['WGyuTDLCh16ApXXWCUFj', '9coShM0eKTNAzVP8WHcF', '9SKUoU2r2yBC061Bm2v9'], hp=60, lp=4500),
    'pop': dict(takes=['h18l6Iuhb1HRihFf59LL', 'sBUq92JwuxLDosw6ZcZf', 'LuWQY8ebmppRddgxY41j'], hp=120),
    'bonk': dict(takes=['FOrRVuysTNt5TIWwvD64', 'MCRlqrz1oyASostZUjyh', '88Pti2hlAk3JTqkNgJGI'], hp=90),
    'clink': dict(takes=['XyuST6bQdHH3E1RCoOrJ', 'Y66jZyR2WgnWEE7UCEsM', 'HgE9Uun3JIayzjiPFt0c'], hp=600, lp=9000, cut=(0, 0.45)),
    'whoosh': dict(takes=['sU6Q382GZXHkkAO98qgb', 'dJBUI5VB4ocuJKY2bZPc', 'MfxIf5la3UuFviCTTwWz'], hp=300, lp=5000, speed=1.5, gate=0.05),
    'chime': dict(takes=['GuqITq2UaQrcsKVlheLt'], hp=300),
    'sparkle': dict(takes=['Kwmu8YKgbF1qmvwZlgJs', 'NMzf4TOoPLbWW3wIAAnv'], hp=1000, lp=9500),
    'squawk': dict(takes=['hGBh0Mc5CtYJGP7rbPdq', 'zkMQHnXrbkxEBGbVf5cG'], hp=200, lp=8000),
    'toot': dict(takes=['kIhlmQTcR8yNYUVvWHQ3', 'fpiwn3SbSGkLafvger52'], hp=80, lp=7000),
    'beep': dict(takes=['gmhreEEGYO0W1sWyeiz0', 'TZkjBGZKN86wdX8cjXaI'], hp=200),
    'hum': dict(takes=['bN7vFuWVHj24WQQdscA7'], hp=90, cut=(0, 2.62)),
    'fizz': dict(takes=['bmWomyumpJDUVLT3SFAd'], hp=600, lp=10000),
    'bubble': dict(takes=['hifUWtRCzuK3FRYuuY4x', 'JNLuQvwWkXJQTXDPfO43', '0ztMJDaEBjkAc4KLOpSz'], hp=300),
    'rain': dict(takes=['UAP1Sb69ph1NybMHPRxU'], hp=150, lp=8000),
    'kick': dict(takes=['ps0LK2E2imurYLsECDdp'], speed=1.5, drive=3, lp=2500, cut=(0, 0.4)),
    'hat': dict(takes=['BfcbzQVfmbPhXUDvPcVw'], hp=2000, lp=11000),
    'kalimba': dict(takes=['49PySNCl0A4xoqnUz6BV'], hp=200, note=440),
    'musicbox': dict(takes=['mHhoq2mF1lmU2JIfYMcY'], hp=500, note=880),
}


def envelope(x, win=441, hop=110):
    return np.array([np.sqrt((x[i : i + win] ** 2).mean()) for i in range(0, max(1, len(x) - win), hop)]), hop


def pitch(x):
    """The strongest partial, to a fraction of a hertz."""
    n = 1 << 19
    spectrum = np.abs(np.fft.rfft(x * np.hanning(len(x)), n))
    k = int(spectrum[1:-1].argmax()) + 1
    a, b, c = np.log(spectrum[k - 1 : k + 2])
    return (k + 0.5 * (a - c) / (a - 2 * b + c)) * SR / n


def retune(x, ratio):
    """Higher ratio: higher and shorter, as when playing faster."""
    return resample_poly(x, 10000, round(10000 * ratio))


def loudness(x):
    """Loudest 100 ms, with the lows an ear (and a phone) barely hears taken down."""
    y = sosfiltfilt(butter(1, 300, 'high', fs=SR, output='sos'), x)
    win = min(len(y), SR // 10)
    power = np.convolve(y**2, np.ones(win) / (SR // 10), 'valid')
    return np.sqrt(power.max())


def syllables(x, keep):
    env, hop = envelope(x)
    on = env > env.max() * 0.06
    edges = np.flatnonzero(np.diff(np.concatenate([[0], on.astype(int), [0]])))
    runs = [(a * hop, b * hop + 441) for a, b in zip(edges[::2], edges[1::2])]
    joined = []
    for a, b in runs:
        if joined and a - joined[-1][1] < SR * 0.04:
            joined[-1] = (joined[-1][0], b)
        else:
            joined.append((a, b))
    # Short ones: a syllable plays for every chunk of a reply.
    good = sorted((r for r in joined if SR * 0.06 < r[1] - r[0]), key=lambda r: r[1] - r[0])[:keep]
    return [x[max(0, a - 220) : b + 220] for a, b in sorted(good)]


def master(x, c):
    if 'cut' in c:
        x = x[int(c['cut'][0] * SR) : int(c['cut'][1] * SR)]
    pad = np.zeros(SR // 10)
    x = np.concatenate([pad, x, pad])
    if 'hp' in c:
        x = sosfiltfilt(butter(2, c['hp'], 'high', fs=SR, output='sos'), x)
    if 'lp' in c:
        x = sosfiltfilt(butter(1, c['lp'], 'low', fs=SR, output='sos'), x)
    if 'note' in c:
        x = retune(x, c['note'] / pitch(x))
    if 'speed' in c:
        x = retune(x, c['speed'])
    env, hop = envelope(x)
    live = np.flatnonzero(env > env.max() * c.get('gate', 0.015))
    x = x[max(0, live[0] * hop) : live[-1] * hop + 441].copy()
    # Start on the sound: a tap has to be heard at once.
    x = x[max(0, int(np.argmax(np.abs(x) > np.abs(x).max() * 0.02)) - 44) :]
    if 'drive' in c:
        x = np.tanh(x / np.abs(x).max() * c['drive'])
    fade_in, fade_out = 66, min(len(x) // 3, int(SR * 0.06))
    x[:fade_in] *= np.linspace(0, 1, fade_in)
    x[-fade_out:] *= np.cos(np.linspace(0, np.pi / 2, fade_out)) ** 2
    return x * min(LOUD / loudness(x), PEAK / np.abs(x).max())


def main(raw, out):
    out.mkdir(parents=True, exist_ok=True)
    for cue, c in CUES.items():
        takes = []
        for take in c['takes']:
            x, sr = sf.read(raw / f'{take}.mp3', always_2d=True)
            assert sr == SR, f'{take}: {sr} Hz'
            x = x.mean(1)
            takes += syllables(x, c['keep']) if c.get('split') else [x]
        for i, x in enumerate(takes, 1):
            y = master(x, c)
            pcm = y.astype('<f4').tobytes()
            path = out / f'{cue}-{i}.mp3'
            subprocess.run(
                ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-b:a', '128k', str(path)],
                input=pcm,
                check=True,
            )
            level = 20 * np.log10(np.abs(y).max()), 20 * np.log10(loudness(y))
            print(f'{path.name:15s} {len(y) / SR:5.2f} s  peak {level[0]:6.1f} dB  loud {level[1]:6.1f} dB  {pitch(y):7.1f} Hz  {path.stat().st_size / 1024:5.1f} kB')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
