#!/usr/bin/env python3
"""
Chronos Foundry — Audio Mastering Pipeline
1. Processes popular open-license Kevin MacLeod orchestral music (CC BY 4.0) into
   compact, normalized, smooth-looping stereo MP3s inside public/audio/.
2. Downloads real CC0 1.0 recorded sound effects (Kenney.nl + OpenGameArt via
   receptron/mulmocast-media) and layers/masters them with ffmpeg into rich,
   punchy, cinema-grade slot SFX inside public/audio/sfx/.
"""

import os
import subprocess
import urllib.request

ROOT = "/home/antigravity/chronos-foundry"
RAW = "/tmp/audio_src"
DL = os.path.join(RAW, "sfx_raw")
OUT_AUDIO = os.path.join(ROOT, "public", "audio")
OUT_SFX = os.path.join(OUT_AUDIO, "sfx")
os.makedirs(DL, exist_ok=True)
os.makedirs(OUT_SFX, exist_ok=True)

RAW_BASE = "https://raw.githubusercontent.com/receptron/mulmocast-media/main/soundeffects"

NEEDED_FILES = [
    ("kenney/impact-sounds/impactBell_heavy_000.ogg", "bell0.ogg"),
    ("kenney/impact-sounds/impactBell_heavy_002.ogg", "bell2.ogg"),
    ("kenney/impact-sounds/impactBell_heavy_004.ogg", "bell4.ogg"),
    ("kenney/impact-sounds/impactGlass_heavy_000.ogg", "glass_h0.ogg"),
    ("kenney/impact-sounds/impactGlass_medium_002.ogg", "glass_m2.ogg"),
    ("kenney/impact-sounds/impactGlass_light_001.ogg", "glass_l1.ogg"),
    ("kenney/impact-sounds/impactGlass_light_003.ogg", "glass_l3.ogg"),
    ("kenney/impact-sounds/impactMetal_heavy_000.ogg", "metal_h0.ogg"),
    ("kenney/impact-sounds/impactMetal_heavy_002.ogg", "metal_h2.ogg"),
    ("kenney/impact-sounds/impactMetal_light_002.ogg", "metal_l2.ogg"),
    ("kenney/impact-sounds/impactMetal_medium_001.ogg", "metal_m1.ogg"),
    ("kenney/impact-sounds/impactMining_001.ogg", "anvil1.ogg"),
    ("kenney/impact-sounds/impactPlate_heavy_000.ogg", "plate_h0.ogg"),
    ("kenney/impact-sounds/impactPlate_medium_001.ogg", "plate_m1.ogg"),
    ("kenney/impact-sounds/impactPlate_medium_003.ogg", "plate_m3.ogg"),
    ("kenney/impact-sounds/impactPunch_heavy_000.ogg", "punch_h0.ogg"),
    ("kenney/impact-sounds/impactPunch_medium_001.ogg", "punch_m1.ogg"),
    ("kenney/rpg-audio/handleCoins.ogg", "coins1.ogg"),
    ("kenney/rpg-audio/handleCoins2.ogg", "coins2.ogg"),
    ("kenney/rpg-audio/metalClick.ogg", "metal_click.ogg"),
    ("kenney/rpg-audio/metalLatch.ogg", "metal_latch.ogg"),
    ("kenney/rpg-audio/doorClose_1.ogg", "door_close.ogg"),
    ("kenney/rpg-audio/cloth2.ogg", "whoosh.ogg"),
    ("kenney/casino-audio/chips-collide-1.ogg", "chip1.ogg"),
    ("kenney/casino-audio/chips-collide-3.ogg", "chip3.ogg"),
    ("kenney/casino-audio/chips-stack-2.ogg", "chip_stack.ogg"),
    ("kenney/casino-audio/card-shuffle.ogg", "shuffle.ogg"),
    ("kenney/music-jingles/jingles_STEEL02.ogg", "j_steel2.ogg"),
    ("kenney/music-jingles/jingles_STEEL05.ogg", "j_steel5.ogg"),
    ("kenney/music-jingles/jingles_STEEL07.ogg", "j_steel7.ogg"),
    ("kenney/music-jingles/jingles_STEEL10.ogg", "j_steel10.ogg"),
    ("kenney/digital-audio/zapThreeToneUp.ogg", "zap_up.ogg"),
    ("kenney/digital-audio/zapTwoTone2.ogg", "zap2.ogg"),
    ("kenney/digital-audio/powerUp3.ogg", "pwr3.ogg"),
    ("stable-audio-3/coin-drop-s1.wav", "coin_drop.wav"),
    ("opengameart/bart-ticking-clock/tick1.wav", "tick1.wav"),
]


def download_all():
    for rel, local in NEEDED_FILES:
        dst = os.path.join(DL, local)
        if os.path.exists(dst) and os.path.getsize(dst) > 100:
            continue
        url = f"{RAW_BASE}/{rel}"
        req = urllib.request.Request(url, headers={"User-Agent": "chronos-foundry"})
        data = urllib.request.urlopen(req, timeout=20).read()
        with open(dst, "wb") as f:
            f.write(data)
    print(f"Downloaded/cached {len(NEEDED_FILES)} CC0 SFX source clips.")


def run_ff(args):
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"] + args, check=True)


def sfx(name: str) -> str:
    return os.path.join(DL, name)


def build_music():
    # Trim cleanly past slow intros / fade-outs, apply gentle loop fades, loudness normalize, 96kbps stereo
    # (Total ~3.2 MB for ALL 3 full orchestral studio tracks!)
    tracks = [
        ("Crusade.mp3", "bgm_base.mp3", 4, 118),            # Grand French horns & percussion (Base Observatory)
        ("Volatile_Reaction.mp3", "bgm_ember.mp3", 2, 108), # 7/4 blasting brass & timpani (Ember Spins!)
        ("Black_Vortex.mp3", "bgm_solar.mp3", 6, 112),      # 163 BPM epic dark overdrive (Solar Spins!)
    ]
    for src_name, dst_name, start_s, dur_s in tracks:
        src = os.path.join(RAW, src_name)
        dst = os.path.join(OUT_AUDIO, dst_name)
        af = (
            f"highpass=f=32,"
            f"afade=t=in:st=0:d=1.8,"
            f"afade=t=out:st={dur_s - 2.6}:d=2.6,"
            f"loudnorm=I=-16:TP=-1.5:LRA=11"
        )
        run_ff([
            "-ss", str(start_s), "-t", str(dur_s), "-i", src,
            "-af", af, "-ar", "44100", "-ac", "2", "-b:a", "88k", dst,
        ])
        print(f"  Music: {dst_name} ({os.path.getsize(dst)/1024:.0f} KB)")


def build_sfx():
    # Helper to encode crisp mono/stereo normalized MP3 one-shot
    def mix(out_name, inputs, filter_complex, rate="44100", br="96k"):
        dst = os.path.join(OUT_SFX, out_name)
        cmd = []
        for inp in inputs:
            cmd += ["-i", sfx(inp)]
        cmd += ["-filter_complex", filter_complex + ",alimiter=limit=0.92", "-ar", rate, "-ac", "2", "-b:a", br, dst]
        run_ff(cmd)

    # UI Click: crisp mechanical brass click
    mix("ui_click.mp3", ["metal_click.ogg"], "[0:a]volume=1.1,highpass=f=180[out]" .replace("[out]", ""))

    # Spin start: metallic latch release + subtle mechanical reel whoosh
    mix(
        "spin_start.mp3",
        ["metal_latch.ogg", "whoosh.ogg", "tick1.wav"],
        "[0:a]volume=0.85,atrim=0:0.25[a];[1:a]volume=0.65,atrim=0:0.25[b];[2:a]volume=0.45[c];[a][b][c]amix=inputs=3:normalize=0",
    )

    # Reel lands (3 layered heavy mechanical brass plate + punch variations)
    mix(
        "land_0.mp3",
        ["plate_m1.ogg", "punch_m1.ogg"],
        "[0:a]volume=0.95,atrim=0:0.22[a];[1:a]volume=0.65,lowpass=f=320,atrim=0:0.22[b];[a][b]amix=inputs=2:normalize=0",
    )
    mix(
        "land_1.mp3",
        ["plate_m3.ogg", "metal_l2.ogg"],
        "[0:a]volume=0.95,atrim=0:0.22[a];[1:a]volume=0.50,atrim=0:0.22[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Scatter bell toll: massive cathedral brass bell + shimmering glass harmonic
    mix(
        "scatter.mp3",
        ["bell0.ogg", "glass_l1.ogg"],
        "[0:a]volume=1.25,aecho=0.8:0.5:90:0.28[a];[1:a]volume=0.55,adelay=15|15[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Win cluster chime: crystalline glass ring + warm steel harmonic
    mix(
        "win_chime.mp3",
        ["j_steel2.ogg", "glass_l3.ogg"],
        "[0:a]volume=0.72,atrim=0:0.75,afade=t=out:st=0.45:d=0.30[a];[1:a]volume=0.75,aecho=0.7:0.4:55:0.25[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Cluster shatter: heavy glass crunch + metallic debris
    mix(
        "shatter.mp3",
        ["glass_h0.ogg", "glass_m2.ogg", "metal_m1.ogg"],
        "[0:a]volume=1.05[a];[1:a]volume=0.85,adelay=28|28[b];[2:a]volume=0.52,adelay=12|12[c];[a][b][c]amix=inputs=3:normalize=0",
    )

    # Heat forge anvil upgrade!
    mix(
        "heat_up.mp3",
        ["anvil1.ogg", "pwr3.ogg"],
        "[0:a]volume=1.05,atrim=0:0.42[a];[1:a]volume=0.45,atrim=0:0.42[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Aether Catalyst shockwave: thunderous plate/bell + electric ascending zap + sub punch
    mix(
        "catalyst.mp3",
        ["bell4.ogg", "zap_up.ogg", "punch_h0.ogg", "metal_h0.ogg"],
        "[0:a]volume=1.1,aecho=0.8:0.55:110:0.35[a];[1:a]volume=0.75,adelay=40|40[b];[2:a]volume=1.0[c];[3:a]volume=0.65[d];[a][b][c][d]amix=inputs=4:normalize=0",
    )

    # Chronos Orb lightning zap
    mix(
        "orb_zap.mp3",
        ["zap2.ogg", "glass_l1.ogg"],
        "[0:a]volume=0.72,atrim=0:0.32[a];[1:a]volume=0.65,adelay=20|20[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Crucible slam (when summed multiplier slams down!)
    mix(
        "crucible_slam.mp3",
        ["metal_h2.ogg", "punch_h0.ogg", "bell2.ogg"],
        "[0:a]volume=1.15[a];[1:a]volume=1.25[b];[2:a]volume=1.05,adelay=18|18,aecho=0.8:0.5:95:0.32[c];[a][b][c]amix=inputs=3:normalize=0",
    )

    # Brass vault door curtain (bonus entry / summary!)
    mix(
        "curtain.mp3",
        ["door_close.ogg", "plate_h0.ogg", "bell0.ogg"],
        "[0:a]volume=1.05[a];[1:a]volume=1.05,adelay=140|140[b];[2:a]volume=1.15,adelay=200|200,aecho=0.85:0.55:130:0.35[c];[a][b][c]amix=inputs=3:normalize=0",
    )

    # Retrigger celebratory steel chord + bell
    mix(
        "retrigger.mp3",
        ["j_steel5.ogg", "bell0.ogg"],
        "[0:a]volume=0.95[a];[1:a]volume=0.9,aecho=0.8:0.5:95:0.3[b];[a][b]amix=inputs=2:normalize=0",
    )

    # Big win fanfare + heavy bell
    mix(
        "fanfare.mp3",
        ["j_steel10.ogg", "bell2.ogg", "coins1.ogg"],
        "[0:a]volume=1.05[a];[1:a]volume=1.0,adelay=40|40[b];[2:a]volume=0.85,adelay=160|160[c];[a][b][c]amix=inputs=3:normalize=0",
    )

    # Coin shower foley variants for Big Win count-up
    mix("coin_1.mp3", ["coins1.ogg"], "[0:a]volume=0.95,atrim=0:0.45,afade=t=out:st=0.28:d=0.17")
    mix("coin_2.mp3", ["coin_drop.wav"], "[0:a]volume=1.05,atrim=0:0.40,afade=t=out:st=0.25:d=0.15")
    mix("coin_3.mp3", ["chip1.ogg", "chip3.ogg"], "[0:a]volume=0.95[a];[1:a]volume=0.95,adelay=45|45[b];[a][b]amix=inputs=2:normalize=0")

    # Small win sting
    mix("win_hit.mp3", ["j_steel7.ogg", "chip_stack.ogg"], "[0:a]volume=0.8[a];[1:a]volume=0.65[b];[a][b]amix=inputs=2:normalize=0")

    total = sum(os.path.getsize(os.path.join(OUT_SFX, f)) for f in os.listdir(OUT_SFX))
    print(f"Mastered {len(os.listdir(OUT_SFX))} studio SFX clips ({total/1024:.0f} KB total).")


def main():
    download_all()
    build_music()
    build_sfx()
    print("ALL audio mastered cleanly!")


if __name__ == "__main__":
    main()
