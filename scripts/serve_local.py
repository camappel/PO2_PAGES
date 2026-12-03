"""Serve the working dashboard and redirect bookmarks from the retired prototype."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
HOST = '127.0.0.1'
PORT = 8765
SITE = '/github-pages/'


class PreviewHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        url = urlsplit(self.path)
        if url.path in ('/', '/index.html', '/PO2-prototype.html'):
            self.send_response(302)
            self.send_header('Location', SITE + ('?' + url.query if url.query else ''))
            self.send_header('Content-Length', '0')
            self.end_headers()
            return None
        return super().send_head()


def main():
    with TemporaryDirectory(prefix='po2-preview-') as temp:
        public = Path(temp) / 'github-pages'
        public.mkdir()
        for asset in ROOT.iterdir():
            if asset.name in ('data', 'vendor') or (
                asset.is_file() and asset.suffix in ('.html', '.css', '.js', '.svg', '.gif', '.json')
            ):
                (public / asset.name).symlink_to(asset)
        handler = partial(PreviewHandler, directory=temp)
        with ThreadingHTTPServer((HOST, PORT), handler) as server:
            print(f'PO₂ dashboard at http://{HOST}:{PORT}{SITE}', flush=True)
            server.serve_forever()


if __name__ == '__main__':
    main()
