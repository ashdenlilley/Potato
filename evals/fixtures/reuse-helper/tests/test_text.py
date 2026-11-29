from blog.text import excerpt, slugify


def test_slugify_folds_accents():
    assert slugify("Crème Brûlée!") == "creme-brulee"


def test_excerpt_short_text_is_unchanged():
    assert excerpt("hello") == "hello"
