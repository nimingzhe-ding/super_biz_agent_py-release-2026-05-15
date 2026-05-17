"""Web page content extraction service.

Fetches HTML from a URL and extracts readable text using only the standard
library (urllib + html.parser).
"""

import re
import urllib.request
import urllib.error
from html.parser import HTMLParser
from typing import Optional

from loguru import logger


class _TextExtractor(HTMLParser):
    """HTML parser that extracts visible text, ignoring scripts and styles."""

    SKIP_TAGS = {"script", "style", "noscript", "iframe", "svg", "head"}

    def __init__(self):
        super().__init__()
        self.text_parts: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs):
        if tag.lower() in self.SKIP_TAGS:
            self._skip_depth += 1
        # Insert whitespace before block-level elements
        if tag.lower() in {"br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}:
            if self.text_parts and not self.text_parts[-1].endswith("\n"):
                self.text_parts.append("\n")

    def handle_endtag(self, tag: str):
        if tag.lower() in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        if tag.lower() in {"p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}:
            if self.text_parts and not self.text_parts[-1].endswith("\n"):
                self.text_parts.append("\n")

    def handle_data(self, data: str):
        if self._skip_depth > 0:
            return
        stripped = data.strip()
        if stripped:
            self.text_parts.append(stripped)

    def get_text(self) -> str:
        # Collapse multiple blank lines
        text = " ".join(self.text_parts)
        text = re.sub(r" {2,}", " ", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()


def _extract_title(html_bytes: bytes, charset: str) -> Optional[str]:
    """Extract <title> from HTML without full parsing."""
    try:
        text = html_bytes.decode(charset, errors="replace")
    except (LookupError, UnicodeDecodeError):
        text = html_bytes.decode("utf-8", errors="replace")
    m = re.search(r"<title[^>]*>(.*?)</title>", text, re.IGNORECASE | re.DOTALL)
    if m:
        return m.group(1).strip()
    return None


def _detect_charset(content_type: str, html_head: str) -> str:
    """Detect charset from Content-Type header or <meta> tag."""
    # From HTTP header
    m = re.search(r"charset=([^\s;]+)", content_type, re.IGNORECASE)
    if m:
        return m.group(1)

    # From <meta charset="..."> or <meta ... content="...charset=...">
    m = re.search(r'<meta[^>]+charset=["\']?([^"\';>\s]+)', html_head, re.IGNORECASE)
    if m:
        return m.group(1)
    m = re.search(
        r'<meta[^>]+content=["\'][^"\']*charset=([^"\';>\s]+)',
        html_head,
        re.IGNORECASE,
    )
    if m:
        return m.group(1)

    return "utf-8"


def extract_text_from_url(url: str, timeout: int = 30) -> tuple[str, Optional[str]]:
    """Fetch a web page and extract its visible text.

    Args:
        url: The URL to fetch (must start with http:// or https://).
        timeout: Request timeout in seconds (default 30).

    Returns:
        tuple[str, Optional[str]]: (extracted_text, page_title_or_None)

    Raises:
        ValueError: If URL scheme is not http/https.
        urllib.error.URLError: On connection / DNS failures.
        Exception: On other unexpected errors.
    """
    if not url.startswith(("http://", "https://")):
        raise ValueError(f"Unsupported URL scheme: {url}")

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
    )

    logger.info(f"Fetching URL: {url}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            content_type = response.headers.get("Content-Type", "text/html")
            html_bytes = response.read()
            # Read a portion for charset detection
            head_sample = html_bytes[:4096].decode("latin-1", errors="replace")
            charset = _detect_charset(content_type, head_sample)

    except urllib.error.HTTPError as e:
        logger.error(f"HTTP {e.code} fetching {url}: {e.reason}")
        raise
    except urllib.error.URLError as e:
        logger.error(f"Connection error fetching {url}: {e.reason}")
        raise

    # Extract title
    title = _extract_title(html_bytes, charset)

    # Decode and extract text
    try:
        html_text = html_bytes.decode(charset, errors="replace")
    except (LookupError, UnicodeDecodeError):
        html_text = html_bytes.decode("utf-8", errors="replace")

    # Remove HTML comments
    html_text = re.sub(r"<!--.*?-->", "", html_text, flags=re.DOTALL)

    parser = _TextExtractor()
    parser.feed(html_text)
    parser.close()
    extracted = parser.get_text()

    if not extracted:
        logger.warning(f"No visible text extracted from {url}")
        return "", title

    logger.info(
        f"Extracted {len(extracted)} chars from {url}"
        f"{' (title: ' + title + ')' if title else ''}"
    )
    return extracted, title


