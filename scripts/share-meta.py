#!/usr/bin/env python3
"""Share tags check (Danny 12/19). Reads the HTML a link preview bot sees (no JS) and prints the head tags as JSON.
  python3 scripts/share-meta.py <url or saved .html file>  -> {"og:image": [...], "canonical": [...], "title": [...], "_in_head": true, "_status": 200}
  python3 scripts/share-meta.py <url> <checks>   -> runs the checks, prints "ok ..." / "FAIL ..." lines, exit 1 on any FAIL
Checks (one argument each): key=value (first value equals), key^=prefix, key~=text (contains), key! (missing), key#=N (count).
Values are compared after HTML unescaping, so they are what Facebook/X/iMessage will show."""
import json, os, re, sys, urllib.request, urllib.error
from html.parser import HTMLParser


class Head(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags, self.in_head, self.done, self.outside, self._title = {}, False, False, 0, None

    def add(self, k, v):
        self.tags.setdefault(k, []).append(v)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'head': self.in_head = True; return
        if tag == 'body': self.done = True
        key = None
        if tag == 'meta': key = a.get('property') or a.get('name')
        elif tag == 'link' and a.get('rel') == 'canonical': key = 'canonical'
        elif tag == 'title' and self.in_head and not self.done: self._title = ''
        if key and (key.startswith(('og:', 'twitter:')) or key in ('canonical', 'description', 'robots')):
            if not self.in_head or self.done: self.outside += 1
            self.add(key, a.get('href') if key == 'canonical' else a.get('content'))

    def handle_endtag(self, tag):
        if tag == 'head': self.in_head = False; self.done = True
        if tag == 'title' and self._title is not None: self.add('title', self._title); self._title = None

    def handle_data(self, d):
        if self._title is not None: self._title += d


def read(url):
    if os.path.isfile(url):   # a page saved by curl (the deploy script pins DNS with --resolve)
        p = Head(); p.feed(open(url, encoding='utf-8', errors='replace').read())
        out = dict(p.tags); out['_status'] = 200; out['_in_head'] = p.outside == 0
        return out
    req = urllib.request.Request(url, headers={'user-agent': 'facebookexternalhit/1.1 (DJ AppShare share check)'})
    try:
        r = urllib.request.urlopen(req, timeout=20); status = r.status; body = r.read()
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read()
    p = Head(); p.feed(body.decode('utf-8', 'replace'))
    out = dict(p.tags); out['_status'] = status; out['_in_head'] = p.outside == 0
    return out


def check(d, c):
    m = re.match(r'^([A-Za-z_:]+)(#=|\^=|~=|=|!$)(.*)$', c, re.S)
    if not m: raise SystemExit(f'bad check: {c}')
    k, op, v = m.groups(); got = d.get(k)
    if op == '!': return k not in d, f'{k} present'
    got = got if isinstance(got, list) else ([] if got is None else [str(got)])
    if op == '#=': return len(got) == int(v), f'{k} count {len(got)}'
    if not got: return False, f'{k} missing'
    g = got[0] or ''
    return ({'=': g == v, '^=': g.startswith(v), '~=': v in g}[op]), f'{k} = {g!r}'


if __name__ == '__main__':
    try: d = read(sys.argv[1])
    except Exception as e: print(f'FAIL {sys.argv[1]}: could not load ({e})'); sys.exit(1)
    if len(sys.argv) == 2: print(json.dumps(d)); sys.exit(0)
    bad = 0
    if not d['_in_head']: print(f'FAIL {sys.argv[1]}: share tags outside <head>'); bad += 1
    for c in sys.argv[2:]:
        good, why = check(d, c)
        print(f"{'ok  ' if good else 'FAIL'} {c}" + ('' if good else f'  ({why})')); bad += not good
    sys.exit(1 if bad else 0)
