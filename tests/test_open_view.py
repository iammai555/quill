"""Stage 1 test: open and view. Run from the repo root: python tests/test_open_view.py"""
import hashlib, sys, tempfile, threading, functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright
from reportlab.lib.pdfencrypt import StandardEncryption
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent
SHOTS = Path(sys.argv[1]) if len(sys.argv) > 1 else None

class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.wasm': 'application/wasm'}
    def log_message(self, *a): pass

def make(path, pages, password=None):
    c = canvas.Canvas(str(path), pagesize=(595, 842),
                      encrypt=StandardEncryption(password) if password else None)
    for i in range(1, pages + 1):
        c.setFont('Times-Bold', 36); c.drawString(72, 750, f'Page {i}')
        c.setFont('Times-Roman', 14)
        for line in range(30):
            c.drawString(72, 700 - line * 20, 'The quick brown fox jumps over the lazy dog.')
        c.showPage()
    c.save()

def ink(page):  # how many dark pixels the canvas has: proves something was drawn
    return page.evaluate("""() => { const c = document.querySelector('#page canvas');
      const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128 && d[i+3] > 0) n++; return n; }""")

def until(page, js):  # poll from Python: the app's security policy blocks wait_for_function
    for _ in range(100):
        if page.evaluate(js): return
        page.wait_for_timeout(50)
    raise AssertionError('timed out: ' + js)

def run(browser, url, tmp, name, opts):
    ctx = browser.new_context(accept_downloads=True, **opts)
    p = ctx.new_page()
    errors, outside = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    p.on('request', lambda r: not r.url.startswith((url, 'data:', 'blob:')) and outside.append(r.url))
    p.goto(url + '/next/')
    wait = lambda n: p.wait_for_selector(f'#page[data-page="{n}"] canvas')
    before = hashlib.sha256((tmp / 'three.pdf').read_bytes()).hexdigest()

    p.set_input_files('#file', str(tmp / 'three.pdf')); wait(1)
    assert p.inner_text('#num') == '1 / 3' and p.is_disabled('#prev') and ink(p) > 500
    if SHOTS: p.screenshot(path=str(SHOTS / f'{name}-view.png'))
    p.click('#next'); wait(2)
    p.keyboard.press('ArrowRight'); wait(3)
    assert p.is_disabled('#next')
    p.click('#num'); p.fill('#pop input', '1'); p.keyboard.press('Enter'); wait(1)

    width = lambda: p.evaluate("document.querySelector('#page').offsetWidth")
    w = width(); p.click('#zin'); until(p, f"document.querySelector('#page').offsetWidth > {w}")
    p.click('#zout'); until(p, f"document.querySelector('#page').offsetWidth <= {w + 1}")

    # the page and its controls fit on screen
    h = p.viewport_size['height']
    assert p.locator('.dock').bounding_box()['y'] + p.locator('.dock').bounding_box()['height'] <= h

    if opts.get('has_touch'):  # swipe left turns the page
        cdp = ctx.new_cdp_session(p)
        def touch(kind, x): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if x is None else [{'x': x, 'y': 300}]})
        touch('touchStart', 320); touch('touchMove', 200); touch('touchMove', 80); touch('touchEnd', None); wait(2)

    with p.expect_download() as d:
        p.evaluate("Object.defineProperty(navigator, 'canShare', {value: undefined})")
        p.click('#share')
    assert hashlib.sha256(Path(d.value.path()).read_bytes()).hexdigest() == before, 'saved copy differs'

    p.click('#back'); p.wait_for_selector('#open', state='visible')

    # locked file: wrong password, then the right one
    p.set_input_files('#file', str(tmp / 'locked.pdf'))
    p.fill('#pop input', 'nope'); p.keyboard.press('Enter')
    p.wait_for_selector('#pop .popnote.bad')
    p.fill('#pop input', 'secret'); p.keyboard.press('Enter'); wait(1)
    assert p.inner_text('#num') == '1 / 2'
    p.go_back(); p.wait_for_selector('#open', state='visible')

    # cancelling the password leaves the app usable
    p.set_input_files('#file', str(tmp / 'locked.pdf'))
    p.click('#pop [data-x]'); p.wait_for_selector('#app:not(.busy)')
    assert p.is_visible('#open')

    for bad, msg in (('broken.pdf', 'Could not open'), ('empty.pdf', 'empty')):
        p.set_input_files('#file', str(tmp / bad))
        until(p, f"document.querySelector('#toast').textContent.includes('{msg}')")
        assert p.is_visible('#open')

    p.set_input_files('#file', str(tmp / 'three.pdf')); wait(1)  # still works afterwards

    assert not errors, errors
    assert not outside, f'requests left the app: {outside}'
    ctx.close()
    print('PASS', name)

def main():
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        make(tmp / 'three.pdf', 3); make(tmp / 'locked.pdf', 2, 'secret')
        (tmp / 'broken.pdf').write_bytes(b'this is not a pdf'); (tmp / 'empty.pdf').write_bytes(b'')
        srv = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{srv.server_port}'
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            run(b, url, tmp, 'mac-size', {'viewport': {'width': 1280, 'height': 800}})
            run(b, url, tmp, 'android-size', {'viewport': {'width': 390, 'height': 780}, 'has_touch': True,
                                              'is_mobile': True, 'device_scale_factor': 2})
            b.close()
        srv.shutdown()

main()
