from src.app import app, public_user


def test_app_is_configured():
    assert app.title == "Elevate Realty API"
    assert app.docs_url == "/api/docs"


def test_public_user_does_not_include_password_hash():
    user = {"_id": "user-id", "email": "advisor@example.com", "passwordHash": "secret-hash"}

    assert public_user(user) == {"_id": "user-id", "email": "advisor@example.com"}
