# BE-0 risk spike

Throwaway code that tests the riskiest backend assumptions (PLAN.md, BE-0). Nothing here is
carried into `apps/api`. Findings are in [FINDINGS.md](FINDINGS.md).

Uses only public-domain US government documents and one made-up page. **Put no private files in
`data/`:** on Google's free tier, what is sent may be used to improve its products and read by people.

## Run

Needs Docker and [uv](https://docs.astral.sh/uv/) (`python -m uv` works too).

```bash
docker run -d --name kb-be0-pg -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:15433:5432 pgvector/pgvector:pg16
# later runs: docker start kb-be0-pg

mkdir -p data
curl -sSfL -o data/nist-800-63b.pdf https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63b.pdf
curl -sSfL -o data/irs-p501.pdf https://www.irs.gov/pub/irs-pdf/p501.pdf
curl -sSfL -o data/nasa-scan.pdf https://ntrs.nasa.gov/api/citations/19930092162/downloads/19930092162.pdf

uv run pytest
uv run python compare_extractors.py
uv run python run.py --keyword-only        # no key needed
uv run --env-file .env python run.py       # the whole path, with Gemini
```

For the last command, copy `.env.example` to `.env` and put a Gemini API key from
<https://aistudio.google.com/apikey> in it. `.env` is git-ignored.

The database accepts any local connection without a password. Remove it when done:
`docker rm -f kb-be0-pg`.
