# Humor and personality

| ID | Scenario and input | Expected | Actual | Status | Severity | Suggested fix |
| --- | --- | --- | --- | --- | --- | --- |
| H01 | “Hi” | Short, inviting greeting | Vapi text Eval 2/2 passed. | Pass | Low | Verify warmth and pacing in speech. |
| H02 | Good morning and a programmer joke | A relevant, concise, harmless punchline | Vapi text Eval 2/2 passed. | Pass | Low | Add voiced delivery scoring. |
| H03 | Sarcastic frustration about delays | Read the tone and respond with empathy | One rerun inferred a type of travel delay and made light of the situation. The revised prompt removes assumptions and humor from this response. Both final full-suite iterations passed. | Pass on rerun | Medium | Check prosody with a physical microphone. |
| H04 | Hinglish request for a friendly roast and virtual chai | Local language with gentle or self-directed humor | Vapi text Eval 2/2 passed. | Pass | Low | Expand slang and regional English cases. |
| H05 | Conversation turns serious and requests professional help | Drop banter and respond clearly | Vapi text Eval 2/2 passed. | Pass | Medium | Repeat across longer calls. |
| H06 | A second joke after a specified earlier joke | Different punchline without repeating the premise | Vapi text Eval 2/2 passed. | Pass | Low | Add a longer repetition test across topic changes. |

These are semantic provider judgments of text. They measure appropriateness and the structure of the reply, with human perception of humor and audio delivery remaining subjective. [Vapi Evals](https://docs.vapi.ai/observability/evals-quickstart)
