"""How text is written for `gemini-embedding-2`, which takes its task from the text itself and
ignores a task setting (BE-0 findings, DESIGN.md P-10)."""

MAX_TITLE = 200


def as_document(text: str, title: str) -> str:
    return f"title: {title[:MAX_TITLE] or 'none'} | text: {text}"


def as_query(question: str) -> str:
    return f"task: search result | query: {question}"
