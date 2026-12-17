"""Words that say nothing about a topic, left out when matching a question to a passage."""

import re

WORDS = re.compile(r"[a-z0-9]+")

_STOP = """
the a an of to in on at for and or is are was were be do does did what how why when which who whom
this that these those it its with by from as about can could should would i my me you your we our
they their there then than so if not no yes into over under
"""
STOP = frozenset(_STOP.split())
