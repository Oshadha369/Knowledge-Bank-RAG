"""Questions for measuring the whole pipeline with real models on real, public-domain books.

The books are US government publications (NIST SP 800-63B, IRS Publication 501, and a 1953 NACA
report that is a poor scan with a noisy text layer). They are not in the repository: download them
as `spikes/be-0/README.md` describes and point `KB_REAL_EVAL_DATA` at the folder. Put no private
file there: on Google's free tier what is sent may be used to improve its products.

Each answerable question names a phrase (`needle`) that must be on the page that answers it. The
test finds the pages holding the phrase in the text the pipeline itself reads, so the expected page
is checked against the real text, not remembered.
"""

import re
from dataclasses import dataclass

BOOK_FILES = {
    "nist-800-63b": "nist-800-63b.pdf",
    "irs-p501": "irs-p501.pdf",
    "nasa-scan": "nasa-scan.pdf",
}


@dataclass(frozen=True)
class Item:
    question: str
    book: str | None
    needle: str | None = None


ITEMS = [
    # NIST SP 800-63B
    Item(
        "What is the minimum length of a password that the user chooses?",
        "nist-800-63b",
        "at least 8 characters",
    ),
    Item(
        "How many failed sign-in attempts in a row may one account have?",
        "nist-800-63b",
        "no more than 100",
    ),
    Item(
        "At assurance level 2, how long can a session last before the person has to prove who they are again?",
        "nist-800-63b",
        "At AAL2, authentication",
    ),
    Item(
        "Why is sending codes over the telephone network treated with caution?",
        "nist-800-63b",
        "RESTRICTED as described",
    ),
    Item("How should a website keep stored passwords safe?", "nist-800-63b", "salted and hashed"),
    Item(
        "What is digital identity?",
        "nist-800-63b",
        "Digital identity is the unique representation of a subject",
    ),
    # IRS Publication 501
    Item(
        "I am single and under 65. How much must I earn before I have to file?",
        "irs-p501",
        "single under 65 $15,750",
    ),
    Item(
        "My brother and I share the cost of supporting our mother. How big must my share be for me to claim her?",
        "irs-p501",
        "more than 10%",
    ),
    Item(
        "What is the starting income for filing when married and filing jointly, both under 65?",
        "irs-p501",
        "(both spouses) $31,500",
    ),
    Item(
        "Which worksheet helps me work out whether I paid more than half of someone's support?",
        "irs-p501",
        "Worksheet for Determining Support",
    ),
    Item(
        "What worksheet do I use for the standard deduction if someone else can claim me as a dependent?",
        "irs-p501",
        "Standard Deduction Worksheet for Dependents",
    ),
    Item(
        "When might a married couple prefer to file separately?",
        "irs-p501",
        "reporting all of their income",
    ),
    Item(
        "Which relatives count for the relationship test for a qualifying child?",
        "irs-p501",
        "Your brother, sister, half brother",
    ),
    # The scan: the text layer is full of mistakes
    Item(
        "What did the analysis find to be the controlling factors for choked-flow turbines?",
        "nasa-scan",
        "controlling factors",
    ),
    Item(
        "Are flow conditions in choked turbines very sensitive to manufacturing errors?",
        "nasa-scan",
        "not unusually sensitive",
    ),
    # Nothing in these books
    Item("How do I make sourdough bread rise?", None),
    Item("What is the capital city of Australia?", None),
    Item("How many calories are in a banana?", None),
    Item("Who won the football World Cup in 2018?", None),
]


def squash(text: str) -> str:
    """Text with every kind of space, and the marks a scan leaves for an apostrophe, made plain."""
    return re.sub(r"\s+", " ", text.replace("\ufffd", "'").replace("\u2019", "'")).strip().lower()


def pages_with(pages: list[str], needle: str) -> list[int]:
    wanted = squash(needle)
    return [number for number, text in enumerate(pages, start=1) if wanted in squash(text)]
