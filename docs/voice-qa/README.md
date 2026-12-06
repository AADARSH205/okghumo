# Vapi voice QA · December 6, 2026

**Release is blocked.** This candidate was tested in an isolated worktree, local MongoDB, and transient Vapi runs. The provider tests used synthetic caller data and mocked or absent booking tools. The candidate was kept out of the live assistant and production deployments.

- [Functional reliability](functional.md)
- [Voice quality](voice.md)
- [Security and abuse resistance](security.md)
- [Humor and personality](personality.md)
- [Performance and latency](performance.md)
- [Regression testing](regression.md)

The release requires passing critical and high-priority tests, no unauthorized action or false success, and a supervised microphone call against a staging assistant using the signed backend. The misspelled booking inquiry remains inconsistent in text Evals. The hosted simulator exercises speech with generated audio. Physical microphones, acoustic overlap, and mic-to-database transcript delivery for the revised candidate still require staging evidence.

## Re-run

From the repository root, use the existing backend environment and Node dependencies.

```sh
cd backend
MONGO_DB_NAME=okghumo_voice_qa python -m pytest -q
python vapi_qa.py eval --iterations 2 --output /tmp/okghumo-eval.json
python vapi_qa.py chat --iterations 2 --output /tmp/okghumo-chat.json
python vapi_qa.py voice --iterations 2 --output /tmp/okghumo-voice.json
cd ../frontend
npm test
npm run build
```

Set `VAPI_PRIVATE_API_KEY` server-side in the environment or provide the path to an ignored dotenv with `--env-file`. Run backend tests against a disposable local MongoDB replica set. The hosted commands can incur Vapi usage charges. Simulation retries can reuse the same `--run-key` and request body. The runner reports provider decisions and extracts transcripts for synthetic cases only. [Vapi Evals](https://docs.vapi.ai/observability/evals-quickstart) · [Vapi Simulations](https://docs.vapi.ai/observability/simulations-quickstart)
