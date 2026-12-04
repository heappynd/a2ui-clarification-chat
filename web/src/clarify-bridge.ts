// web/src/clarify-bridge.ts
export type ClarifyAnswerPayload = {
  answers: Record<string, string[]>;
  skipped: Record<string, boolean>;
};

let latestAnswers: ClarifyAnswerPayload = { answers: {}, skipped: {} };
let latestPrompt = '';

export function setLatestClarifyAnswers(payload: ClarifyAnswerPayload) {
  latestAnswers = payload;
}

export function getLatestClarifyAnswers(): ClarifyAnswerPayload {
  return latestAnswers;
}

export function setLatestPrompt(prompt: string) {
  latestPrompt = prompt;
}

export function getLatestPrompt(): string {
  return latestPrompt;
}
