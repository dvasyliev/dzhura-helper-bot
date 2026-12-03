import requests
from curl_cffi.requests import Response
from curl_cffi.requests import exceptions as curl

from dzhura_helper_bot.shared.retry import transient


def curl_status(code: int) -> curl.HTTPError:
    response = Response()
    response.status_code = code
    return curl.HTTPError(str(code), response=response)


def test_transient_errors_of_both_clients() -> None:
    assert transient(requests.Timeout())
    assert transient(curl.Timeout("slow"))
    assert transient(curl.ConnectionError("down"))
    assert transient(curl_status(503))
    assert not transient(curl_status(403)), "a refusal does not pass on its own"
