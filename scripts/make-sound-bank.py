"""Author the mono comfort bank and its TypeScript cue sheet. See DESIGN.md §5.

Run `python3 scripts/make-sound-bank.py` with NumPy, SciPy and ffmpeg/libmp3lame.
All excitations are generated here. No input recordings or network access.
"""

from pathlib import Path
import subprocess
from zlib import crc32

import numpy as np
from scipy.signal import butter, sosfilt

ROOT = Path(__file__).resolve().parents[1]
RATE = 24000
PAD = 0.1  # live sound either side of the cut for MP3 priming and the loop splice
VOICE = 11
RUB = 3
TAU = 2 * np.pi


def unit(x):
    return x / np.sqrt(np.mean(x * x))


def air(n, low, high):
    band = butter(3, [low, high], 'bandpass', fs=RATE, output='sos')
    return unit(sosfilt(band, rng.normal(size=n)))


def drift(n, hz):
    # Random, smoothly joined control points. Never lock onto a modulation rate.
    x = np.arange(n) * hz / RATE
    return np.interp(x, np.arange(int(x[-1]) + 2), rng.uniform(-1, 1, int(x[-1]) + 2))


def swell(x, peak=0.5):
    return np.sin(np.pi / 2 * np.minimum(x / peak, (1 - x) / (1 - peak))) ** 2


def event(track, at, length):
    start = round((at + PAD) * RATE)
    out = track[start:start + round(length * RATE)]
    return out, np.linspace(0, 1, out.size)


def breath(n, chest, nose):
    body = air(n, *chest) * (1 + 0.23 * drift(n, 24))
    return body + air(n, *nose) * (0.42 + 0.18 * drift(n, 7))


def folds(hz, tension):
    # Rounded pressure pulses. More closure brings out the upper partials.
    n = hz.size
    phase = TAU / RATE * np.cumsum(hz * (1 + 0.028 * drift(n, 31) + 0.018 * drift(n, 210)))
    pulse = np.exp((np.cos(phase) - 1) * tension)
    return unit(pulse - pulse.mean()) * (1 + 0.22 * drift(n, 38))


def pika(n):
    fur = breath(n, (170, 520), (680, 1650))
    y = 0.26 * fur
    for at, length, root, gap in [(0, 2.5, 405, .32), (2.8, 1.8, 458, .23),
                                  (5.3, 2.7, 363, .47), (8.7, 2.1, 390, .29)]:
        out, x = event(y, at, length)
        out += event(fur, at, length)[0] * swell(x, .44)
        for offset, duration, pitch in [(.35, .16, root), (.35 + gap, gap * .59, root * 1.08)]:
            chirp, t = event(y, at + offset, duration)
            up = pitch * (1 + .45 * t + .055 * np.sin(TAU * 1.6 * t) - .15 * t ** 6)
            chirp += swell(t, .46) * (1.77 * folds(up, 1.6) + .67 * air(t.size, 620, 1310))
    return y


def puppy(n):
    y = .23 * breath(n, (115, 390), (440, 860))
    for at, duration, pitch in [(.12, 1.98, 216), (3.18, 1.55, 188), (7.08, 2.4, 195)]:
        for offset, length in [(0, .225), (rng.uniform(.26, .37), .32)]:
            sniff, t = event(y, at + offset, length * rng.uniform(.85, 1.2))
            nostril = air(t.size, 315, 720) + .61 * air(t.size, 900, 1900)
            sniff += 1.17 * swell(t, .68) * nostril * (1 + .45 * drift(t.size, 55))
        sigh, t = event(y, at + .77, duration)
        hz = pitch * (1.04 - .48 * t ** .78 + .025 * drift(t.size, 6))
        nose = folds(hz, 3.1) * swell(t, .29) * (1.07 - .51 * t)
        sigh += nose + swell(t, .22) * breath(t.size, (100, 380), (570, 970))
    return y


def frog(n):
    y = .34 * breath(n, (95, 310), (350, 625)) * (1 + .66 * drift(n, 1.5))
    for at, duration, pulses in [(.28, .65, 12), (1.25, .39, 6), (3.96, .76, 11),
                                 (5.13, .48, 9), (7.9, .47, 8), (8.6, .72, 12)]:
        sac, t = event(y, at, duration)
        hz = rng.uniform(125, 165) * (1.24 - .33 * np.sin(np.pi * t) + .29 * t ** 3)
        throat = folds(hz, 5.5)
        # Open the vowel midway through a cluster, then close it sharply on the upturn.
        open_vowel = swell(t, .65)
        vowel = throat + .75 * open_vowel * sosfilt(butter(2, [365, 730], 'bandpass', fs=RATE, output='sos'), throat)
        flutter = TAU * pulses / t.size * np.cumsum(1.3 - .55 * t + .23 * drift(t.size, 27))
        sac += swell(t, .52) * (.68 - .49 * np.cos(flutter)) * (vowel + .38 * air(t.size, 150, 630))
    return y


def lizard(n):
    y = .2 * breath(n, (130, 470), (680, 1320))
    for at, duration in [(.14, 2.06), (3.42, 1.72), (6.28, 1.23), (8.1, 2.57)]:
        chuff, t = event(y, at, duration)
        flow = breath(t.size, (105, 415), (530, 1580))
        chuff += flow * swell(t, .19) * (1 + .38 * drift(t.size, 11))
        if duration > 2:
            flutter = .5 + .5 * np.sin(TAU * duration * (14 * t - 5 * t * t))
            rasp = folds(165 - 54 * t + 9 * drift(t.size, 19), 2.2)
            chuff += .84 * flutter * swell(t, .28) * rasp
        for _ in range(19):
            puff, x = event(y, at + rng.uniform(.24, .8) * duration, rng.uniform(.02, .075))
            puff += rng.uniform(.25, .77) * swell(x, .23) * air(x.size, 570, 1400)
    return y


def bubble(t, pitch, rise):
    # Two damped cavity modes as a pocket of air pinches off.
    phase = TAU / RATE * np.cumsum(pitch * (1 + rise * t ** .75))
    return swell(t, .14) * (np.sin(phase) + .36 * np.sin(1.93 * phase))


def turtle(n):
    y = .17 * breath(n, (95, 275), (400, 790))
    for at, duration in [(.02, 3.4), (3.9, 2.7), (7.26, 3.62)]:
        nose, t = event(y, at, duration)
        nose += swell(t, .35) * breath(t.size, (100, 285), (510, 750))
        for fraction, pitch, length in [(.46, 217, .15), (.55, 266, .114), (.77, 352, .08)]:
            when = at + duration * (fraction + rng.uniform(-.02, .02))
            glug, x = event(y, when, length * rng.uniform(.86, 1.14))
            glug += 1.76 * bubble(x, pitch * rng.uniform(.9, 1.09), rng.uniform(.49, .95))
    return y


def coo(n):
    y = .28 * breath(n, (215, 595), (790, 1500))
    for at, duration, base, lift in [(.12, 2.33, 272, .25), (2.94, 1.82, 322, .15), (6.08, 3.54, 254, .32)]:
        hum, t = event(y, at, duration)
        contour = np.interp(t, [0, .24, .39, .61, 1], [.92, 1.08, 1, 1 + lift, .81])
        hz = base * (contour + .018 * np.sin(TAU * 4.7 * duration * t) + .025 * drift(t.size, 6))
        tone = folds(hz, 1.15) * (1 - .83 * np.exp(-((t - .42) / .085) ** 2))
        hum += swell(t, .46) * (tone + .48 * air(t.size, 275, 700) + .22 * air(t.size, 990, 1600))
    return y


def damp(n):
    y = .53 * air(n, 235, 860) * (1 + .47 * drift(n, 18)) + .28 * air(n, 870, 1360)
    for at in rng.uniform(-PAD, RUB + .08, 64):
        slip, t = event(y, at, rng.uniform(.024, .069))
        slip += rng.uniform(.47, 1.46) * bubble(t, rng.uniform(316, 705), .86)
    return y


def leaves(n):
    y = .37 * air(n, 490, 1930)
    for at in rng.uniform(-PAD, RUB + .08, 43):
        leaf, t = event(y, at, rng.uniform(.115, .39))
        fibres = air(t.size, rng.uniform(740, 2250), rng.uniform(2820, 4580))
        leaf += .65 * fibres * swell(t, rng.uniform(.29, .73)) * (1 + .49 * drift(t.size, 75))
    return y


def scales(n):
    y = .3 * air(n, 550, 1850)
    for at in rng.uniform(-PAD, RUB + .08, 275):
        tick, t = event(y, at, rng.uniform(.009, .027))
        grain = air(t.size, rng.uniform(840, 1800), rng.uniform(2120, 3800))
        tick += rng.uniform(.38, 1.16) * grain * swell(t, .23)
    return y


def embers(n):
    y = .63 * scales(n) + .42 * air(n, 330, 960) * (1 + .53 * drift(n, 8))
    for at in rng.uniform(-PAD, RUB + .08, 62):
        fizz, t = event(y, at, rng.uniform(.019, .083))
        fizz += .64 * swell(t, .18) * air(t.size, 1000, 2990)
    return y


def slick(n):
    shift = .35 * drift(n, 3)
    glide = (.72 - shift) * air(n, 440, 1010) + (.58 + shift) * air(n, 990, 1790)
    return glide * (1 + .12 * drift(n, 7))


def shell(n):
    grit = air(n, 650, 3480) * (1 + .37 * drift(n, 160))
    # The continuous scrape excites two short woody resonances, even within one plate.
    for hz, strength in [(525, .77), (1170, .57)]:
        mode = butter(2, [hz * .91, hz * 1.09], 'bandpass', fs=RATE, output='sos')
        grit += strength * unit(sosfilt(mode, grit))
    return grit


def plush(n):
    nap = air(n, 550, 1270) + .52 * air(n, 1310, 2290)
    y = nap * (.81 + .31 * drift(n, 51)) + .44 * air(n, 165, 535)
    for at in [-.08, .32, .76, 1.05, 1.52, 2.05, 2.44, 2.83]:
        puff, t = event(y, at, rng.uniform(.24, .45))
        puff += 1.46 * swell(t, .34) * air(t.size, 125, 445)
    return y


def render(name, synth, duration):
    global rng
    rng = np.random.default_rng(crc32(name.encode()))
    x = synth(round((duration + 2 * PAD) * RATE))
    x = sosfilt(butter(2, 79, 'highpass', fs=RATE, output='sos'), x)
    x = np.tanh(unit(x) / 3.8)
    return unit(x - x.mean()) * (.051 if duration == VOICE else .042)


def main():
    voices = dict(pikachu=pika, eevee=puppy, bulbasaur=frog, charmander=lizard, squirtle=turtle, jigglypuff=coo)
    rubs = {'damp-skin': damp, 'bulb-leaf': leaves, 'scales': scales, 'flame-tail': embers,
            'slick-skin': slick, 'shell': shell, 'bouncy-plush': plush}
    cues = ['// Generated by scripts/make-sound-bank.py. Times are in seconds.',
            "import type { PokemonId } from '../core/types';",
            "import type { RubZone } from './surfaceZone';", '',
            'export const bank = {']
    pcm = []
    start = PAD
    for group, duration in [(voices, VOICE), (rubs, RUB)]:
        for name, synth in group.items():
            pcm.append(render(name, synth, duration))
            cues.append(f"  '{name}': [{start:.1f}, {start + duration:.1f}],")
            start += duration + 2 * PAD
    cues += ['} as const satisfies Record<PokemonId | RubZone, readonly [number, number]>;',
             f'export const bankSeconds = {start - PAD:.1f};', '']
    target = ROOT / 'public/assets/comfort.mp3'
    tmp = target.with_suffix('.tmp.mp3')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1',
                    '-i', '-', '-c:a', 'libmp3lame', '-b:a', '56k', '-bitexact', str(tmp)],
                   input=np.concatenate(pcm).astype('<f4').tobytes(), check=True)
    tmp.replace(target)
    (ROOT / 'src/audio/bank.ts').write_text('\n'.join(cues))


if __name__ == '__main__':
    main()
