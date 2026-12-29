from src.app import app


def test_app_is_configured():
    assert app.title == "Elevate Realty API"
    assert app.docs_url == "/api/docs"
