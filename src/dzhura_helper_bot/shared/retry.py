"""Retries of an HTTP call that can pass on its own: a timeout, a dropped connection, 429, 502, 503, 504."""

import requests
from curl_cffi.requests import exceptions as curl
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_random_exponential

TRANSIENT = {429, 502, 503, 504}


def transient(error: BaseException) -> bool:
    if isinstance(error, (requests.HTTPError, curl.HTTPError)):
        return error.response is not None and error.response.status_code in TRANSIENT
    return isinstance(error, (requests.Timeout, requests.ConnectionError, curl.Timeout, curl.ConnectionError))


# Three tries, a random wait growing up to 5 s between them; the last error is raised.
retry_transient = retry(
    retry=retry_if_exception(transient),
    stop=stop_after_attempt(3),
    wait=wait_random_exponential(multiplier=0.5, max=5),
    reraise=True,
)
