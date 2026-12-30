export const disclosure = {
  version: 'habit-analysis-openai-v4',
  provider: 'OpenAI',
  purpose: 'Analyze the recent logging pattern for one habit.',
  sends: [
    'The question you enter, as text. Leave out personal details you do not want to share.',
    'For the two preceding seven-day windows: the number of dates since habit creation in each window, the number of logged dates, and the number of dates at each level (A, B and C).',
    'Pravah’s analysis instructions, read-only tool definitions and expected response format. Follow-up calls may repeat the question and include earlier tool requests and results for this same habit. Pravah makes at most four model attempts per analysis.',
  ],
  excludes:
    'Pravah does not attach your account or habit identifiers, name, description, goal details, creation timestamp, calendar dates, individual log entries or other habits.',
  processing:
    'Pravah requests that OpenAI not store the completion (store: false). OpenAI may retain API data under its data controls: https://platform.openai.com/docs/guides/your-data',
  optIn:
    'Only submit consent: true with the current disclosureVersion after reading this disclosure and choosing to send the data. Ask for consent for each new analysis.',
  recovery:
    'If you send an Idempotency-Key, Pravah keeps an input fingerprint, tool progress, redacted execution events and the final response for up to 24 hours of retry access. The response includes dates and daily log levels for the two weeks shown. Pravah does not save the question. To retry, sign in and submit the same key, input and consent. A retry can replay the saved result or resume the analysis and send the question to OpenAI again. Expired data is deleted by periodic cleanup.',
  maxBodyBytes: 2048,
  maxQuestionBytes: 800,
};
