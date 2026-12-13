"""Turn failures in a node --test log into GitHub annotations, so the reason shows on the run page."""
import re
import sys

text = open(sys.argv[1], encoding='utf-8', errors='replace').read()
label = sys.argv[2] if len(sys.argv) > 2 else 'Test failed'
esc = lambda v: v.replace('%', '%25').replace('\r', '').replace('\n', '%0A')
prop = lambda v: esc(v).replace(',', '%2C').replace(':', '%3A')

# The spec reporter prints a "failing tests:" summary; TAP prints "not ok" blocks.
if 'failing tests:' in text:
    blocks = re.split(r'\n(?=test at )', text.split('failing tests:', 1)[1])
else:
    blocks = re.findall(r'^not ok .*?(?=^(?:ok|not ok|# Subtest) |\Z)', text, re.S | re.M)
shown = 0
for b in blocks:
    b = b.strip()
    if not b or shown >= 8:
        continue
    lines = b.splitlines()
    title = next((l.strip('\u2716 ').strip() for l in lines if l.startswith('\u2716')), None) \
        or re.sub(r'^not ok \d+ - ', '', lines[0]) or label
    print(f'::error title={prop(title[:120])}::{esc(chr(10).join(lines[:30]))}')
    shown += 1
if not shown:
    print(f'::error title={prop(label)}::{esc(text[-3000:])}')
