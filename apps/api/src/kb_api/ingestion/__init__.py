"""Reading a book: from the stored file to pages, text and passages (chunks).

Runs in a separate worker process (`python -m kb_api.ingestion.worker`), never in the web server,
because the files are untrusted and the readers are C libraries and office programs.
"""
