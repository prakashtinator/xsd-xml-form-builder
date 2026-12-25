# Merge index.html + css/ + js/ into one self-contained HTML file.
import re, sys, pathlib
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2])
html = (src/'index.html').read_text(encoding='utf-8')
html = html.replace("script-src 'self' file: 'unsafe-inline'; style-src 'self' file: 'unsafe-inline'",
                    "script-src 'unsafe-inline'; style-src 'unsafe-inline'")
html = html.replace("<!-- No network at all. Dev version loads local css/ and js/ files (file: and 'self'). -->",
                    "<!-- No network at all. Single-file build: everything is inline. -->")
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">',
              lambda m: '<style>\n' + (src/m.group(1)).read_text(encoding='utf-8') + '</style>', html)
html = re.sub(r'<script src="([^"]+)"></script>',
              lambda m: '<script>\n/* ---- ' + m.group(1) + ' ---- */\n' + (src/m.group(1)).read_text(encoding='utf-8') + '</script>', html)
assert 'src=' not in html and 'href="css' not in html
out.write_text(html, encoding='utf-8'); print('wrote', out, len(html), 'bytes')
