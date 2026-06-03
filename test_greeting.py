from greeting import greeting


def test_greeting_returns_hello_name():
    assert greeting("World") == "Hello, World!"


def test_greeting_with_different_name():
    assert greeting("Alice") == "Hello, Alice!"
