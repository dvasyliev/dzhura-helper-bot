"""Web pages of lyrics sites that refuse plain HTTP clients: fetched over a connection that looks like Chrome's."""

from curl_cffi import requests

from dzhura_helper_bot.shared.retry import retry_transient

TIMEOUT = 15  # seconds per request
BROWSER = "chrome"  # the browser whose connection the request copies


@retry_transient
def get_page(url: str, **params: str) -> str:
    """The page's text; raises curl_cffi's RequestException when it cannot be had."""
    r = requests.get(url, params=params or None, impersonate=BROWSER, timeout=TIMEOUT)
    r.raise_for_status()
    return r.text
