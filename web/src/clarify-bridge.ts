// web/src/clarify-bridge.ts
export type ClarifyAnswerPayload = {
  answers: Record<string, string[]>;
  skipped: Record<string, boolean>;
};

let latestAnswers: ClarifyAnswerPayload = { answers: {}, skipped: {} };

export function setLatestClarifyAnswers(payload: ClarifyAnswerPayload) {
  latestAnswers = payload;
}

export function getLatestClarifyAnswers(): ClarifyAnswerPayload {
  return latestAnswers;
}