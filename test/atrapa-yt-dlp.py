#!/usr/bin/env python3
# Atrapa yt-dlp do testów: nie łączy się z internetem.
import sys, json, os, subprocess, time
a = sys.argv[1:]
if '--version' in a: print('2026.12.01'); sys.exit(0)
url = a[a.index('--') + 1] if '--' in a else ''
if 'blad' in url:
    print('ERROR: [Instagram] abc: Requested content is not available, rate-limit reached or login required. Use --cookies', file=sys.stderr); sys.exit(1)
if 'nieznany' in url:
    print('ERROR: Unsupported URL: ' + url, file=sys.stderr); sys.exit(1)
info = {'title': 'Kot gra na pianinie #śmieszne #fyp', 'uploader': 'kotek', 'extractor_key': 'TikTok', 'duration': 3, 'width': 320, 'height': 240}
if '-J' in a:
    info.update({'thumbnail': 'https://example.com/t.jpg', 'formats': [{'height': 720}, {'height': 1080}, {'height': None}]})
    print(json.dumps(info)); sys.exit(0)
outs = [a[i + 1] for i, x in enumerate(a) if x == '-o']
kat = os.path.dirname(outs[0])
audio = '-x' in a
print('WIRINFO ' + json.dumps(info), flush=True)
for czesc in range(1 if audio else 2):
    for i in range(0, 101, 25):
        print(f'WIRPOSTEP {i*1000} 100000 NA 5000000 {4 - i//25}', flush=True); time.sleep(0.05)
if 'wolno' in url: time.sleep(10)
if audio:
    out = os.path.join(kat, 'plik.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', '-c:a', 'libmp3lame', out], check=True)
else:
    out = os.path.join(kat, 'plik.mp4')
    codec = ['-c:v', 'mpeg4'] if 'vp9' in url else ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=d=3:s=320x240', '-f', 'lavfi', '-i', 'sine=d=3', *codec, '-c:a', 'aac', '-shortest', out], check=True)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', os.path.join(kat, 'mini.jpg')], check=True)
print('WIRPLIK ' + out, flush=True)
